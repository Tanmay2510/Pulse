import type { Model } from "mongoose";
import type { BaseCheckpointSaver } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import type { Logger } from "@earth-pulse/common";
import { buildBriefingGraph, progressLabels, rankAlerts, startInput, type BriefingTask } from "./agent/graph";
import { finalizeReport, sourcesFor } from "./agent/rubric";
import type { ToolDeps } from "./agent/tools";
import { summaryLine, type BriefingDoc } from "./briefings";

/**
 * The worker: runs briefings ONE AT A TIME (a local model uses the whole laptop), oldest first.
 * The Kafka consumer only queues work and returns quickly; this loop does the slow part.
 */
export function createRunner(deps: {
  Briefing: Model<BriefingDoc>;
  model: BaseChatModel;
  modelName: string;
  checkpointer: BaseCheckpointSaver;
  toolDeps(userId: string): ToolDeps;
  /** The place's details (from places-service), or null if it was deleted. */
  loadPlace(userId: string, placeId: string): Promise<BriefingTask["place"] | null>;
  pushToUser(userId: string, event: string, data: unknown): Promise<void>;
  publishReady(doc: BriefingDoc): Promise<void>;
  logger: Logger;
  maxTokens: number;
  timeoutMs: number;
}) {
  const { Briefing, logger } = deps;
  let busy = false;
  let stopped = false;
  let current: AbortController | null = null;

  async function addProgress(doc: BriefingDoc, label: string) {
    const at = new Date();
    await Briefing.updateOne({ _id: doc._id }, { $push: { progress: { at, label } } });
    await deps.pushToUser(doc.userId, "briefing:progress", { briefingId: String(doc._id), status: "running", label, at: at.toISOString() });
  }

  async function finish(doc: BriefingDoc, update: Partial<BriefingDoc>) {
    const saved = await Briefing.findOneAndUpdate({ _id: doc._id }, { $set: { ...update, completedAt: new Date() } }, { returnDocument: "after", lean: true });
    if (!saved) return;
    await deps.pushToUser(doc.userId, "briefing:progress", {
      briefingId: String(doc._id),
      status: saved.status,
      label: saved.status === "done" ? "Briefing ready" : `Stopped: ${saved.error ?? saved.status}`,
      at: new Date().toISOString(),
    });
    await deps.publishReady(saved as BriefingDoc);
  }

  async function run(doc: BriefingDoc) {
    const place = await deps.loadPlace(doc.userId, doc.placeId);
    if (!place) return finish(doc, { status: "skipped", error: "The place was deleted" });

    const task: BriefingTask = { briefingId: String(doc._id), place, alerts: doc.alerts, alertCount: doc.alertIds.length };
    const graph = buildBriefingGraph({ model: deps.model, deps: deps.toolDeps(doc.userId), checkpointer: deps.checkpointer });
    const config = { configurable: { thread_id: doc.threadId } };

    // Resume a briefing that was interrupted (crash, restart), or start a new one.
    const saved = await graph.getState(config);
    const resuming = saved.next.length > 0;
    await Briefing.updateOne({ _id: doc._id }, { $set: { status: "running", model: deps.modelName } });
    await addProgress(doc, resuming ? "Resuming where it stopped…" : "Reading the alerts…");

    // Limits: a time limit, and a token budget checked after every step.
    current = new AbortController();
    const signal = AbortSignal.any([current.signal, AbortSignal.timeout(deps.timeoutMs)]);
    let usage = { input: saved.values?.usage?.input ?? 0, output: saved.values?.usage?.output ?? 0 };
    try {
      const stream = await graph.stream(resuming ? null : startInput(task), { ...config, streamMode: "updates", signal, recursionLimit: 40 });
      for await (const update of stream) {
        for (const node of Object.values(update as Record<string, { usage?: { input: number; output: number } }>)) {
          if (node?.usage) usage = { input: usage.input + node.usage.input, output: usage.output + node.usage.output };
        }
        for (const label of progressLabels(update as Record<string, unknown>)) await addProgress(doc, label);
        await Briefing.updateOne({ _id: doc._id }, { $set: { usage: { inputTokens: usage.input, outputTokens: usage.output } } });
        if (usage.input + usage.output > deps.maxTokens) {
          current.abort(new Error(`Token budget of ${deps.maxTokens} reached`));
        }
      }
      const final = (await graph.getState(config)).values;
      const report = finalizeReport(final.draft ?? "", final.verdict ?? null, sourcesFor(rankAlerts(doc.alerts), final.fetched ?? []));
      await finish(doc, { status: "done", report, error: null });
      logger.info({ briefingId: String(doc._id), usage, pass: final.verdict?.pass }, "briefing done");
    } catch (error) {
      const reason = signal.aborted ? String((signal.reason as Error)?.message ?? signal.reason) : (error as Error).message;
      const message = /timeout|TimeoutError/i.test(reason) ? `Took longer than ${Math.round(deps.timeoutMs / 60000)} minutes` : reason;
      logger.warn({ briefingId: String(doc._id), err: message }, "briefing failed");
      if (!stopped) await finish(doc, { status: "failed", error: message.slice(0, 300) });
    } finally {
      current = null;
    }
  }

  /** Take the next job: an interrupted one first, then the oldest queued one that's ready. */
  async function next(): Promise<BriefingDoc | null> {
    return (
      (await Briefing.findOne({ status: "running" }).sort({ createdAt: 1 }).lean()) ??
      (await Briefing.findOne({ status: "queued", runAfter: { $lte: new Date() } }).sort({ createdAt: 1 }).lean())
    );
  }

  /** Work through everything that's ready, one at a time. Safe to call often. */
  async function wake() {
    if (busy || stopped) return;
    busy = true;
    try {
      for (let doc = await next(); doc && !stopped; doc = await next()) await run(doc);
    } catch (error) {
      logger.error({ err: (error as Error).message }, "briefing worker error");
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => void wake(), 5_000);
  return {
    wake,
    async stop() {
      stopped = true;
      clearInterval(timer);
      current?.abort(new Error("shutting down")); // the checkpoint lets it resume after restart
    },
  };
}

export { summaryLine };
