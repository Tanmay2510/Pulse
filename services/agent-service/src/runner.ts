import type { Model } from "mongoose";
import { Command, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { AppError, conflict, notFound, type Logger } from "@earth-pulse/common";
import { buildBriefingGraph, progressLabels, rankAlerts, startInput, type BriefingTask } from "./agent/graph";
import { finalizeReport, sourcesFor } from "./agent/rubric";
import { approvalsSection, type ApprovalOutcome, type ApprovalRequest, type Decision } from "./agent/approvals";
import type { ToolDeps } from "./agent/tools";
import { approvalToApi, summaryLine, type ApprovalDoc, type BriefingDoc } from "./briefings";

/**
 * The worker: runs briefings ONE AT A TIME (a local model uses the whole laptop), oldest first.
 * The Kafka consumer only queues work and returns quickly; this loop does the slow part.
 *
 * F10: when the agent asks for approval, the graph pauses (interrupt). The briefing becomes
 * "waiting" and the worker moves on: a paused briefing costs nothing while the person thinks.
 * Their answer (`decide`) resumes it.
 */
export function createRunner(deps: {
  Briefing: Model<BriefingDoc>;
  model: BaseChatModel;
  modelName: string;
  checkpointer: BaseCheckpointSaver;
  toolDeps(userId: string): ToolDeps;
  /** The place's details (from places-service), or null if it was deleted. */
  loadPlace(userId: string, placeId: string): Promise<(BriefingTask["place"] & { watched?: BriefingTask["watched"] }) | null>;
  pushToUser(userId: string, event: string, data: unknown): Promise<void>;
  publishReady(doc: BriefingDoc): Promise<void>;
  /** F10: put "the AI asks for your approval" in the person's bell menu. */
  notify(userId: string, notification: { kind: "approval"; title: string; body: string; link: string }): Promise<void>;
  logger: Logger;
  maxTokens: number;
  timeoutMs: number;
  /** F11: true while a chat answer is being written; no NEW briefing starts then (one model, one job). */
  paused?: () => boolean;
}) {
  const { Briefing, logger } = deps;
  let busy = false;
  let stopped = false;
  let current: AbortController | null = null;
  /** Briefings whose approval answer is being fed back right now (so it never happens twice at once). */
  const resolving = new Set<string>();

  const graphFor = (doc: BriefingDoc) => buildBriefingGraph({ model: deps.model, deps: deps.toolDeps(doc.userId), checkpointer: deps.checkpointer });
  const threadOf = (doc: BriefingDoc) => ({ configurable: { thread_id: doc.threadId } });

  async function addProgress(doc: BriefingDoc, label: string, status: BriefingDoc["status"] = "running") {
    const at = new Date();
    await Briefing.updateOne({ _id: doc._id }, { $push: { progress: { at, label } } });
    await deps.pushToUser(doc.userId, "briefing:progress", { briefingId: String(doc._id), status, label, at: at.toISOString() });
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

  /** F10: the graph paused at an approval question. Save it, tell the person, and free the worker. */
  async function waitForApproval(doc: BriefingDoc, request: ApprovalRequest) {
    const approval: ApprovalDoc = {
      toolCallId: request.toolCallId,
      name: request.name,
      input: request.input,
      description: request.description,
      status: "pending",
      result: null,
      placeId: null,
      createdAt: new Date(),
      decidedAt: null,
      resolvedAt: null,
    };
    // $push only once per tool call (a resumed run may reach the same question again).
    await Briefing.updateOne({ _id: doc._id, "approvals.toolCallId": { $ne: request.toolCallId } }, { $push: { approvals: approval } });
    await Briefing.updateOne({ _id: doc._id }, { $set: { status: "waiting" } });
    await addProgress(doc, "Waiting for your approval…", "waiting");
    await deps.pushToUser(doc.userId, "approval:requested", {
      approvalId: request.toolCallId,
      toolCallId: request.toolCallId,
      briefingId: String(doc._id),
      name: request.name,
      input: request.input,
      description: request.description,
    });
    await deps
      .notify(doc.userId, {
        kind: "approval",
        title: "The AI analyst asks for your OK",
        body: request.description,
        link: `/briefings?id=${encodeURIComponent(String(doc._id))}`,
      })
      .catch((error: unknown) => logger.warn({ err: (error as Error).message }, "could not create the approval notification"));
    const suggestedBy = request.toolCallId.startsWith("safety-net-") ? "safety net" : "model";
    logger.info({ briefingId: String(doc._id), toolCallId: request.toolCallId, suggestedBy }, "briefing waiting for approval");
  }

  async function run(doc: BriefingDoc) {
    const place = await deps.loadPlace(doc.userId, doc.placeId);
    if (!place) return finish(doc, { status: "skipped", error: "The place was deleted" });

    const { watched, ...where } = place;
    const task: BriefingTask = { briefingId: String(doc._id), place: where, alerts: doc.alerts, alertCount: doc.alertIds.length, watched };
    const graph = graphFor(doc);
    const config = threadOf(doc);

    // Resume a briefing that was interrupted (crash, restart, an answered approval), or start a new one.
    const saved = await graph.getState(config);
    const resuming = saved.next.length > 0;
    const answered = (doc.approvals ?? []).some((a) => a.resolvedAt);
    await Briefing.updateOne({ _id: doc._id }, { $set: { status: "running", model: deps.modelName } });
    await addProgress(doc, !resuming ? "Reading the alerts…" : answered ? "Carrying on after your answer…" : "Resuming where it stopped…");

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
      const after = await graph.getState(config);
      // F10: did it stop at an interrupt() (a question for the person) rather than finish?
      const question = after.tasks.flatMap((t) => t.interrupts ?? []).map((i) => i.value as ApprovalRequest)[0];
      if (question) return await waitForApproval(doc, question);

      const final = after.values;
      const report = finalizeReport(
        final.draft ?? "",
        final.verdict ?? null,
        sourcesFor(rankAlerts(doc.alerts), final.fetched ?? []),
        approvalsSection((final.approvals ?? []) as ApprovalOutcome[]),
      );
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

  /**
   * F10: feed a recorded answer back into the paused graph.
   * `Command({ resume })` re-runs the approval node, where interrupt() now returns the answer.
   * `interruptAfter: ["approval"]` stops right after that node, so this takes about a second
   * (no AI model involved): the place appears straight away, and the slow writing is left for the
   * worker, which picks the briefing up again as "queued".
   */
  async function resolve(doc: BriefingDoc, approval: ApprovalDoc) {
    const key = String(doc._id);
    if (resolving.has(key)) return;
    resolving.add(key);
    try {
      const graph = graphFor(doc);
      const config = threadOf(doc);
      const decision: Decision = approval.status === "allowed" ? "allow" : "deny";
      const before = await graph.getState(config);
      const paused = before.tasks.some((t) => (t.interrupts ?? []).length > 0);
      if (paused) {
        const stream = await graph.stream(new Command({ resume: { decision } }), { ...config, streamMode: "updates", interruptAfter: ["approval"] });
        for await (const update of stream) {
          for (const label of progressLabels(update as Record<string, unknown>)) await addProgress(doc, label, "waiting");
        }
      }
      const outcome = ((await graph.getState(config)).values.approvals as ApprovalOutcome[] | undefined)?.find((o) => o.toolCallId === approval.toolCallId);
      const result =
        decision === "deny"
          ? "Nothing was changed."
          : outcome?.error
            ? `Adding it failed: ${outcome.error}`
            : "Added to My Places.";
      const now = new Date();
      await Briefing.updateOne(
        { _id: doc._id, "approvals.toolCallId": approval.toolCallId },
        {
          $set: {
            "approvals.$.result": result,
            "approvals.$.placeId": outcome?.placeId ?? null,
            "approvals.$.resolvedAt": now,
            status: "queued", // the worker carries on writing the briefing
            runAfter: now,
          },
        },
      );
      await deps.pushToUser(doc.userId, "approval:resolved", {
        toolCallId: approval.toolCallId,
        briefingId: key,
        decision,
        result,
        ...(outcome?.placeId ? { placeId: outcome.placeId } : {}),
      });
      logger.info({ briefingId: key, toolCallId: approval.toolCallId, decision, placeId: outcome?.placeId }, "approval resolved");
      return { result, placeId: outcome?.placeId ?? null };
    } finally {
      resolving.delete(key);
    }
  }

  /** The person's answer, from POST /approvals/:toolCallId. */
  async function decide(userId: string, toolCallId: string, decision: Decision) {
    // Atomic: only a PENDING approval of THIS user's WAITING briefing can be answered, and only once.
    const doc = await Briefing.findOneAndUpdate(
      { userId, status: "waiting", approvals: { $elemMatch: { toolCallId, status: "pending" } } },
      { $set: { "approvals.$.status": decision === "allow" ? "allowed" : "denied", "approvals.$.decidedAt": new Date() } },
      { returnDocument: "after", lean: true },
    );
    if (!doc) {
      const other = await Briefing.findOne({ userId, "approvals.toolCallId": toolCallId }, { approvals: 1 }).lean();
      if (!other) throw notFound("No approval with that id");
      throw conflict("This was already answered");
    }
    const approval = doc.approvals.find((a) => a.toolCallId === toolCallId)!;
    await addProgress(doc, decision === "allow" ? "You approved; adding the place…" : "You declined; carrying on without it…", "waiting");
    const outcome = await resolve(doc, approval);
    void wake();
    return approvalToApi({ ...approval, result: outcome?.result ?? null, placeId: outcome?.placeId ?? null });
  }

  /** Crash safety: an answer saved before a restart, but never fed back into the graph. */
  async function resolveLeftovers() {
    // Only answers older than 30 s: a fresh one is still being handled by `decide` itself.
    const stale = new Date(Date.now() - 30_000);
    const docs = await Briefing.find({
      status: "waiting",
      approvals: { $elemMatch: { status: { $ne: "pending" }, resolvedAt: null, decidedAt: { $lt: stale } } },
    }).lean();
    for (const doc of docs) {
      const approval = doc.approvals.find((a) => a.status !== "pending" && !a.resolvedAt)!;
      await resolve(doc, approval).catch((error: unknown) => logger.error({ err: (error as Error).message }, "could not resume an answered approval"));
    }
  }

  /** Take the next job: an interrupted one first, then the oldest queued one that's ready. "waiting" ones are skipped. */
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
      await resolveLeftovers();
      while (!stopped && !deps.paused?.()) {
        const doc = await next();
        if (!doc) break;
        await run(doc);
      }
    } catch (error) {
      logger.error({ err: (error as Error).message }, "briefing worker error");
    } finally {
      busy = false;
    }
  }

  const timer = setInterval(() => void wake(), 5_000);
  return {
    wake,
    decide,
    async stop() {
      stopped = true;
      clearInterval(timer);
      current?.abort(new Error("shutting down")); // the checkpoint lets it resume after restart
    },
  };
}

/** The AI is off, so a paused question can't be resumed. */
export const aiOff = () => new AppError(503, "AI_OFF", "The AI analyst is switched off (AGENT_ENABLED is not true), so it can't carry on.");

export { summaryLine };
