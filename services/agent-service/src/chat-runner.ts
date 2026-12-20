import { Types, type Model } from "mongoose";
import { Command, type BaseCheckpointSaver } from "@langchain/langgraph";
import type { AIMessage, BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { conflict, notFound, type Logger } from "@earth-pulse/common";
import { buildChatGraph, chatProgressLabels, currentTurn, textOf, turnInput } from "./agent/chat-graph";
import { mapFooter } from "./agent/links";
import type { ApprovalOutcome, ApprovalRequest, Decision } from "./agent/approvals";
import type { ChatToolDeps } from "./agent/tools";
import { approvalToApi, type ApprovalDoc } from "./briefings";
import { chatTitle, type ChatDoc, type ChatMessage } from "./chats";

/**
 * Runs chat messages (F11). Each message is one "turn" of the chat graph on the chat's thread.
 * The HTTP request only stores the question and returns 202; the answer streams to the browser
 * over the live socket (`chat:message` with the text so far, `chat:progress` for steps).
 */
export function createChatRunner(deps: {
  Chat: Model<ChatDoc>;
  model: BaseChatModel;
  checkpointer: BaseCheckpointSaver;
  toolDeps(userId: string): ChatToolDeps;
  pushToUser(userId: string, event: string, data: unknown): Promise<void>;
  notify(userId: string, notification: { kind: "approval"; title: string; body: string; link: string }): Promise<void>;
  logger: Logger;
  timeoutMs: number;
}) {
  const { Chat, logger } = deps;
  let running = 0;
  const graphFor = (userId: string) => buildChatGraph({ model: deps.model, deps: deps.toolDeps(userId), checkpointer: deps.checkpointer, userId });
  const threadOf = (chat: ChatDoc) => ({ configurable: { thread_id: chat.threadId } });
  /** One id per question's answer, so the streamed pieces and the saved answer match up. */
  const replyId = (chat: ChatDoc) => `${String(chat._id)}:${chat.messages.filter((m) => m.role === "user").length}`;
  const push = (chat: ChatDoc, event: string, data: Record<string, unknown>) =>
    deps.pushToUser(chat.userId, event, { chatId: String(chat._id), ...data }).catch(() => undefined);

  async function saveAnswer(chat: ChatDoc, text: string, extra: Partial<ChatMessage> = {}, usage?: { input: number; output: number }) {
    const message: ChatMessage = { id: replyId(chat), role: "assistant", text, at: new Date(), ...extra };
    await Chat.updateOne(
      { _id: chat._id },
      {
        $push: { messages: message },
        $set: { status: "idle", updatedAt: new Date(), ...(usage ? { usage: { inputTokens: usage.input, outputTokens: usage.output } } : {}) },
      },
    );
    await push(chat, "chat:message", { messageId: message.id, role: "assistant", text, done: true, ...(extra.error ? { error: true } : {}) });
  }

  /** The graph paused at an approval question (F10): save it, tell the person, and wait. */
  async function waitForApproval(chat: ChatDoc, request: ApprovalRequest) {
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
    await Chat.updateOne({ _id: chat._id, "approvals.toolCallId": { $ne: request.toolCallId } }, { $push: { approvals: approval } });
    await Chat.updateOne({ _id: chat._id }, { $set: { status: "waiting", updatedAt: new Date() } });
    await push(chat, "chat:progress", { label: "Waiting for your approval…" });
    await push(chat, "approval:requested", { approvalId: request.toolCallId, toolCallId: request.toolCallId, name: request.name, input: request.input, description: request.description });
    await deps
      .notify(chat.userId, { kind: "approval", title: "The AI analyst asks for your OK", body: request.description, link: `/ask/${String(chat._id)}` })
      .catch((error: unknown) => logger.warn({ err: (error as Error).message }, "could not create the approval notification"));
  }

  /**
   * One turn: stream the graph, pushing the answer as it's written, then save it.
   * `input` is a new question, or null to carry on (after an approval or a restart).
   */
  async function runTurn(chat: ChatDoc, input: ReturnType<typeof turnInput> | null) {
    running++;
    const graph = graphFor(chat.userId);
    const config = threadOf(chat);
    const messageId = replyId(chat);
    let usage = { input: chat.usage?.inputTokens ?? 0, output: chat.usage?.outputTokens ?? 0 };
    try {
      const stream = await graph.stream(input, { ...config, streamMode: ["messages", "updates"], signal: AbortSignal.timeout(deps.timeoutMs), recursionLimit: 30 });
      let text = "";
      let currentId: string | undefined;
      let lastPush = 0;
      for await (const [mode, chunk] of stream as AsyncIterable<[string, unknown]>) {
        if (mode === "messages") {
          // Streaming TOKENS: the model's words as it writes them (only the `agent` node talks to the user).
          const [piece, meta] = chunk as [BaseMessage, { langgraph_node?: string }];
          if (meta?.langgraph_node !== "agent") continue;
          if (piece.id !== currentId) {
            currentId = piece.id; // a new model call (e.g. after tools): start the text again
            text = "";
          }
          text += textOf(piece);
          if (text.trim() && Date.now() - lastPush > 150) {
            lastPush = Date.now();
            await push(chat, "chat:message", { messageId, role: "assistant", text, done: false });
          }
        } else {
          const update = chunk as Record<string, { usage?: { input: number; output: number } }>;
          for (const node of Object.values(update)) {
            if (node?.usage) usage = { input: usage.input + node.usage.input, output: usage.output + node.usage.output };
          }
          for (const label of chatProgressLabels(update)) await push(chat, "chat:progress", { label });
        }
      }

      const state = await graph.getState(config);
      const question = state.tasks.flatMap((t) => t.interrupts ?? []).map((i) => i.value as ApprovalRequest)[0];
      if (question) return await waitForApproval(chat, question);

      const turn = currentTurn(state.values.messages as BaseMessage[]);
      const last = turn.at(-1) as AIMessage | undefined;
      const answer = (last?.getType() === "ai" ? textOf(last) : "").trim() || "Sorry, I couldn't come up with an answer. Please try asking differently.";
      // "On the map:" links come from what the tools REALLY returned this turn (and from memory).
      const toolTexts = [...turn.filter((m) => m.getType() === "tool").map(textOf), String(state.values.recalled ?? "")];
      const footer = mapFooter(answer, toolTexts);
      await saveAnswer(chat, footer ? `${answer}\n\n${footer}` : answer, {}, usage);
      logger.info({ chatId: String(chat._id), usage, tools: turn.filter((m) => m.getType() === "tool").map((m) => (m as { name?: string }).name) }, "chat answered");
    } catch (error) {
      const reason = /timeout|TimeoutError|aborted/i.test((error as Error).message) ? `it took longer than ${Math.round(deps.timeoutMs / 60000)} minutes` : (error as Error).message;
      logger.warn({ chatId: String(chat._id), err: reason }, "chat answer failed");
      await saveAnswer(chat, `Sorry, I couldn't finish this answer (${reason.slice(0, 200)}). Please try again.`, { error: true }, usage);
    } finally {
      running--;
    }
  }

  /** A new question. Only one at a time per chat (the agent answers in order). */
  async function send(userId: string, chatId: string, text: string) {
    const message: ChatMessage = { id: new Types.ObjectId().toHexString(), role: "user", text, at: new Date() };
    const chat = await Chat.findOneAndUpdate(
      { _id: chatId, userId, status: "idle" },
      { $push: { messages: message }, $set: { status: "running", updatedAt: new Date() } },
      { returnDocument: "after", lean: true },
    );
    if (!chat) {
      const exists = await Chat.exists({ _id: chatId, userId });
      if (!exists) throw notFound("No chat with that id");
      throw conflict("Still working on the last message. Please wait for the answer.");
    }
    if (chat.messages.length === 1) await Chat.updateOne({ _id: chat._id }, { $set: { title: chatTitle(text) } });
    const turn = chat.messages.filter((m) => m.role === "user").length;
    void runTurn(chat as ChatDoc, turnInput(text, turn));
    return { id: message.id, role: message.role, text: message.text, at: message.at.toISOString() };
  }

  /** Feed an answered approval into the paused chat, then let the agent finish its reply. */
  async function resolve(chat: ChatDoc, approval: ApprovalDoc) {
    const graph = graphFor(chat.userId);
    const config = threadOf(chat);
    const decision: Decision = approval.status === "allowed" ? "allow" : "deny";
    const before = await graph.getState(config);
    if (before.tasks.some((t) => (t.interrupts ?? []).length > 0)) {
      // Quick: just the approval step (the place appears at once); the model continues afterwards.
      const stream = await graph.stream(new Command({ resume: { decision } }), { ...config, interruptAfter: ["approval"] });
      for await (const _ of stream) void _;
    }
    const outcome = ((await graph.getState(config)).values.approvals as ApprovalOutcome[] | undefined)?.find((o) => o.toolCallId === approval.toolCallId);
    const result = decision === "deny" ? "Nothing was changed." : outcome?.error ? `Adding it failed: ${outcome.error}` : "Added to My Places.";
    const fresh = await Chat.findOneAndUpdate(
      { _id: chat._id, "approvals.toolCallId": approval.toolCallId },
      { $set: { "approvals.$.result": result, "approvals.$.placeId": outcome?.placeId ?? null, "approvals.$.resolvedAt": new Date(), status: "running" } },
      { returnDocument: "after", lean: true },
    );
    await push(chat, "approval:resolved", { toolCallId: approval.toolCallId, decision, result, ...(outcome?.placeId ? { placeId: outcome.placeId } : {}) });
    if (fresh) void runTurn(fresh as ChatDoc, null); // the agent carries on with your answer
    return { result, placeId: outcome?.placeId ?? null };
  }

  /** The person's answer to an approval asked in a chat. */
  async function decide(userId: string, toolCallId: string, decision: Decision) {
    const chat = await Chat.findOneAndUpdate(
      { userId, status: "waiting", approvals: { $elemMatch: { toolCallId, status: "pending" } } },
      { $set: { "approvals.$.status": decision === "allow" ? "allowed" : "denied", "approvals.$.decidedAt": new Date() } },
      { returnDocument: "after", lean: true },
    );
    if (!chat) {
      if (!(await Chat.exists({ userId, "approvals.toolCallId": toolCallId }))) throw notFound("No approval with that id");
      throw conflict("This was already answered");
    }
    const approval = (chat.approvals as ApprovalDoc[]).find((a) => a.toolCallId === toolCallId)!;
    const outcome = await resolve(chat as ChatDoc, approval);
    return approvalToApi({ ...approval, ...outcome });
  }

  /**
   * After a restart: finish answers that were cut off (the checkpoint knows where), and apply
   * approval answers that were saved but not yet fed back.
   */
  async function recover() {
    for (const chat of await Chat.find({ status: "running" }).lean()) {
      logger.info({ chatId: String(chat._id) }, "resuming a chat answer after a restart");
      void runTurn(chat as ChatDoc, null);
    }
    for (const chat of await Chat.find({ status: "waiting", approvals: { $elemMatch: { status: { $ne: "pending" }, resolvedAt: null } } }).lean()) {
      const approval = (chat.approvals as ApprovalDoc[]).find((a) => a.status !== "pending" && !a.resolvedAt)!;
      await resolve(chat as ChatDoc, approval).catch((error: unknown) => logger.error({ err: (error as Error).message }, "could not resume a chat approval"));
    }
  }

  return {
    send,
    decide,
    recover,
    /** True while an answer is being written (the briefing worker waits, so chat stays responsive). */
    busy: () => running > 0,
  };
}
