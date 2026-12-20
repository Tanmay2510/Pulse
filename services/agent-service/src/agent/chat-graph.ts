import { Annotation, END, MessagesAnnotation, START, StateGraph, type BaseCheckpointSaver } from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { AIMessage, HumanMessage, SystemMessage, type BaseMessage } from "@langchain/core/messages";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { clip } from "./summaries";
import { createChatTools, type ChatToolDeps } from "./tools";
import { ADD_PLACE, addWatchedPlaceTool, makeApprovalNode, pendingApprovalCalls, type ApprovalOutcome } from "./approvals";

/**
 * THE CHAT AGENT (F11), a "ReAct" loop: the model Reasons, Acts (calls tools), looks at the
 * results, and repeats until it can answer.
 *
 *   START → recall → agent ⇄ tools → END
 *                      ▲ │
 *                      │ ▼
 *                   approval   (F10: add_watched_place waits for Approve / Deny)
 *
 *   recall   RAG: search the knowledge base by MEANING with the question, before the model thinks
 *   agent    the model reads the conversation (+ what recall found) and answers or asks for tools
 *   tools    we run the read-only tools it asked for (including search_knowledge)
 *   approval the shared human-in-the-loop step
 *
 * MEMORY: each chat is one LangGraph thread. The checkpointer keeps every message, so the next
 * question ("and near Tokyo?") is understood in context, even after a refresh or a restart.
 */

/** Tool rounds per message; after that the model must answer with what it has. */
export const MAX_CHAT_TOOL_ROUNDS = 5;
/** How many earlier questions (with their answers) the model sees. A small model has a short memory. */
export const HISTORY_TURNS = 4;

const replace = <T>(_old: T, next: T) => next;

export const ChatState = Annotation.Root({
  ...MessagesAnnotation.spec,
  /** Which message of the chat this is (1, 2, 3…): approvals are limited per message. */
  turn: Annotation<number>({ reducer: replace, default: () => 0 }),
  toolRounds: Annotation<number>({ reducer: replace, default: () => 0 }),
  /** What `recall` found for this question (shown to the model as background). */
  recalled: Annotation<string>({ reducer: replace, default: () => "" }),
  approvals: Annotation<ApprovalOutcome[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  usage: Annotation<{ input: number; output: number }>({
    reducer: (a, b) => ({ input: a.input + b.input, output: a.output + b.output }),
    default: () => ({ input: 0, output: 0 }),
  }),
});
export type ChatStateType = typeof ChatState.State;

export function chatSystemPrompt(now: Date, recalled: string): string {
  return `You are the Earth Pulse analyst. Now: ${now.toISOString().slice(0, 16).replace("T", " ")} UTC.
You answer questions about earthquakes, natural events (fires, storms, volcanoes…), weather, air quality and the user's watched places.
Rules:
- Use tools to get facts. Never invent numbers, dates or events. If the tools found nothing, say so.
- search_events needs a latitude and longitude (for example Japan is about lat 36, lon 138).
- For "seen this before?" or "anything similar?" questions, use search_knowledge.
- Keep answers short: at most about 150 words, plain language, a short list is fine.
- Link things by COPYING the links from tool results exactly, like [title](event://ID), [name](place://ID), [label](geo://LAT,LON) or [title](briefing://ID).
- Only call add_watched_place if the user asks to watch an area; it asks them first.
- You are not an official warning service: for safety, point to official local agencies.${
    recalled ? `\n\nFrom memory, found by meaning (may or may not be relevant):\n${recalled}` : ""
  }`;
}

const usageOf = (m: AIMessage) => ({ input: m.usage_metadata?.input_tokens ?? 0, output: m.usage_metadata?.output_tokens ?? 0 });
export const textOf = (m: BaseMessage) => (typeof m.content === "string" ? m.content : m.content.map((c) => ("text" in c ? c.text : "")).join(""));
const isHuman = (m: BaseMessage) => m.getType() === "human";

/**
 * The last few questions and everything after them. Always cut at a question, never between a
 * tool call and its answer (the model needs both halves).
 */
export function recentHistory(messages: BaseMessage[], turns = HISTORY_TURNS): BaseMessage[] {
  let seen = 0;
  for (let i = messages.length - 1; i >= 0; i--) {
    if (isHuman(messages[i]!) && ++seen === turns) return messages.slice(i);
  }
  return messages;
}

/** Everything since the user's latest question (this turn's tool calls and answers). */
export function currentTurn(messages: BaseMessage[]): BaseMessage[] {
  let i = messages.length - 1;
  while (i >= 0 && !isHuman(messages[i]!)) i--;
  return messages.slice(i + 1);
}

export function buildChatGraph(options: { model: BaseChatModel; deps: ChatToolDeps; checkpointer?: BaseCheckpointSaver; userId: string; now?: () => Date }) {
  const { model, deps } = options;
  const tools = createChatTools(deps);
  const toolNode = new ToolNode(tools);
  const modelWithTools = model.bindTools!([...tools, addWatchedPlaceTool]);
  const now = options.now ?? (() => new Date());

  /** RAG step 1, "retrieve": look up related knowledge with the user's own words. */
  async function recall(state: ChatStateType) {
    const question = textOf([...state.messages].reverse().find(isHuman) ?? new HumanMessage(""));
    try {
      const found = await deps.searchKnowledge(question, 4);
      return { recalled: found.startsWith("Nothing") ? "" : clip(found, 1200) };
    } catch {
      return { recalled: "" }; // the chat still works without memory
    }
  }

  /** RAG step 2, "augment + generate": the model answers with the question, the history and what was found. */
  async function agent(state: ChatStateType) {
    const brain = state.toolRounds >= MAX_CHAT_TOOL_ROUNDS ? model : modelWithTools; // cap reached: answer now
    const reply = (await brain.invoke([new SystemMessage(chatSystemPrompt(now(), state.recalled)), ...recentHistory(state.messages)])) as AIMessage;
    return { messages: [reply], usage: usageOf(reply) };
  }

  async function runTools(state: ChatStateType) {
    const asked = (state.messages.at(-1) as AIMessage).tool_calls ?? [];
    const readOnly = asked.filter((c) => c.name !== ADD_PLACE);
    const { messages } = (await toolNode.invoke({ messages: [new AIMessage({ content: "", tool_calls: readOnly })] })) as { messages: BaseMessage[] };
    return { messages: messages.map((m) => ((m.content as string).length > 1500 ? Object.assign(m, { content: clip(m.content as string) }) : m)), toolRounds: state.toolRounds + 1 };
  }

  const graph = new StateGraph(ChatState)
    .addNode("recall", recall)
    .addNode("agent", agent)
    .addNode("tools", runTools)
    .addNode("approval", makeApprovalNode(deps))
    .addEdge(START, "recall")
    .addEdge("recall", "agent")
    .addConditionalEdges("agent", (state) => routeAfterAgent(state), ["tools", "approval", END])
    .addConditionalEdges("tools", (state) => routeAfterChatTools(state), ["approval", "agent"])
    .addConditionalEdges("approval", (state) => routeAfterChatTools(state), ["approval", "agent"]);
  return graph.compile({ checkpointer: options.checkpointer });
}

/** Tools asked for → run them (read-only ones first); none → the answer is final. */
export function routeAfterAgent(state: Pick<ChatStateType, "messages">): "tools" | "approval" | typeof END {
  const calls = (state.messages.at(-1) as AIMessage | undefined)?.tool_calls ?? [];
  if (calls.length === 0) return END;
  return calls.some((c) => c.name !== ADD_PLACE) ? "tools" : "approval";
}

export function routeAfterChatTools(state: Pick<ChatStateType, "messages">): "approval" | "agent" {
  return pendingApprovalCalls(state.messages).length > 0 ? "approval" : "agent";
}

/** The input for one new message: the question, a fresh tool budget, and the next turn number. */
export function turnInput(text: string, turn: number) {
  return { messages: [new HumanMessage(text)], toolRounds: 0, turn, recalled: "" };
}

/** Friendly progress for the chat ("Searching memory…"), from one streamed update. */
export function chatProgressLabels(update: Record<string, unknown>): string[] {
  const LABELS: Record<string, string> = {
    search_events: "Looking at recent events…",
    get_event: "Reading the event details…",
    historical_quakes: "Checking quake history…",
    get_weather: "Checking the weather…",
    get_air_quality: "Checking air quality…",
    get_user_places: "Looking up your places…",
    search_knowledge: "Searching earlier briefings and events…",
    [ADD_PLACE]: "Asking you before adding a place…",
  };
  const labels: string[] = [];
  for (const [node, value] of Object.entries(update)) {
    const v = (value ?? {}) as { messages?: AIMessage[] };
    if (node === "recall") labels.push("Thinking…");
    if (node === "agent") labels.push(...(v.messages?.at(-1)?.tool_calls ?? []).map((c) => LABELS[c.name] ?? `Using ${c.name}…`));
    if (node === "tools") labels.push("Reading the results…");
  }
  return [...new Set(labels)];
}
