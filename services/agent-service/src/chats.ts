import { Schema, type Connection, type Model, type Types } from "mongoose";
import { approvalToApi, type ApprovalDoc } from "./briefings";

/**
 * Chats (collection `chats` in `ep_agent`), F11. The messages are kept here for the page to show
 * quickly; the AGENT's memory is the LangGraph thread (checkpoints), with the same threadId.
 */

export type ChatStatus = "idle" | "running" | "waiting";

export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: Date;
  /** The answer couldn't be finished (error, or the AI was stopped). */
  error?: boolean;
}

export interface ChatDoc {
  _id: Types.ObjectId;
  userId: string;
  threadId: string;
  title: string;
  messages: ChatMessage[];
  /** F10 questions asked in this chat. */
  approvals: ApprovalDoc[];
  /** running = the agent is answering; waiting = paused for an approval. */
  status: ChatStatus;
  usage: { inputTokens: number; outputTokens: number };
  createdAt: Date;
  updatedAt: Date;
}

const chatSchema = new Schema<ChatDoc>(
  {
    userId: { type: String, required: true },
    threadId: { type: String, required: true },
    title: { type: String, required: true },
    messages: [{ _id: false, id: String, role: { type: String, enum: ["user", "assistant"] }, text: String, at: Date, error: Boolean }],
    approvals: { type: Schema.Types.Mixed, default: () => [] },
    status: { type: String, enum: ["idle", "running", "waiting"], default: "idle" },
    usage: { inputTokens: { type: Number, default: 0 }, outputTokens: { type: Number, default: 0 } },
    createdAt: { type: Date, required: true },
    updatedAt: { type: Date, required: true },
  },
  { versionKey: false },
);
chatSchema.index({ userId: 1, updatedAt: -1 }); // "my chats, latest first"
chatSchema.index({ "approvals.toolCallId": 1 });

export async function chatModel(connection: Connection): Promise<Model<ChatDoc>> {
  const Chat = connection.model<ChatDoc>("Chat", chatSchema, "chats");
  await Chat.createIndexes();
  return Chat;
}

/** A short title from the first question: "Why so many quakes near Japan today?" */
export function chatTitle(text: string): string {
  const one = text.replace(/\s+/g, " ").trim();
  return one.length <= 60 ? one : `${one.slice(0, 57).replace(/\s+\S*$/, "")}…`;
}

export function chatSummaryToApi(doc: ChatDoc) {
  const last = doc.messages.at(-1);
  return {
    id: String(doc._id),
    title: doc.title,
    status: doc.status,
    lastMessage: last ? last.text.replace(/\s+/g, " ").slice(0, 120) : "",
    messageCount: doc.messages.length,
    createdAt: doc.createdAt.toISOString(),
    updatedAt: doc.updatedAt.toISOString(),
  };
}

export function chatToApi(doc: ChatDoc) {
  return {
    ...chatSummaryToApi(doc),
    messages: doc.messages.map((m) => ({ id: m.id, role: m.role, text: m.text, at: new Date(m.at).toISOString(), ...(m.error ? { error: true } : {}) })),
    approvals: (doc.approvals ?? []).map(approvalToApi),
  };
}
export type ApiChat = ReturnType<typeof chatToApi>;
