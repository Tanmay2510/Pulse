import { useCallback, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { ApiError } from "../lib/api";
import { api } from "../lib/session";
import { useLiveEvent } from "../live/LiveProvider";
import type { Approval } from "../briefings/api";

/** Ask Earth Pulse (F11): chats with the AI analyst. Shapes match docs/API_CONTRACTS.md. */
export interface ChatMessage {
  id: string;
  role: "user" | "assistant";
  text: string;
  at: string;
  error?: boolean;
}

export interface ChatSummary {
  id: string;
  title: string;
  status: "idle" | "running" | "waiting";
  lastMessage: string;
  messageCount: number;
  createdAt: string;
  updatedAt: string;
}

export interface Chat extends ChatSummary {
  messages: ChatMessage[];
  approvals: Approval[];
}

export const CHAT_KEYS = {
  list: ["chats", "list"] as const,
  one: (id: string) => ["chats", "one", id] as const,
};

export function useChats() {
  return useQuery({
    queryKey: CHAT_KEYS.list,
    queryFn: () => api.request<{ chats: ChatSummary[]; aiEnabled: boolean }>("/api/chats"),
  });
}

export function useChat(id: string | undefined) {
  return useQuery({
    queryKey: CHAT_KEYS.one(id ?? ""),
    queryFn: async () => api.request<{ chat: Chat; aiEnabled: boolean }>(`/api/chats/${encodeURIComponent(id!)}`),
    enabled: Boolean(id),
  });
}

export function useCreateChat() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: () => api.request<{ chat: Chat }>("/api/chats", { method: "POST", body: {} }),
    onSuccess: ({ chat }) => {
      queryClient.setQueryData(CHAT_KEYS.one(chat.id), { chat, aiEnabled: true });
      void queryClient.invalidateQueries({ queryKey: CHAT_KEYS.list });
    },
  });
}

/** Pure: a finished (or a user's) message goes into the chat, replacing one with the same id. */
export function withMessage(chat: Chat, message: ChatMessage, status: Chat["status"]): Chat {
  const others = chat.messages.filter((m) => m.id !== message.id);
  return { ...chat, status, messages: [...others, message], messageCount: others.length + 1, lastMessage: message.text.slice(0, 120) };
}

/** Sends a question. It shows at once (optimistic); the answer arrives over the live socket. */
export function useSendMessage(chatId: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: (text: string) =>
      api.request<{ accepted: true; message: ChatMessage }>(`/api/chats/${encodeURIComponent(chatId)}/messages`, { method: "POST", body: { text } }),
    onMutate: (text) => {
      const temp: ChatMessage = { id: `temp-${Date.now()}`, role: "user", text, at: new Date().toISOString() };
      queryClient.setQueryData<{ chat: Chat; aiEnabled: boolean }>(CHAT_KEYS.one(chatId), (old) =>
        old ? { ...old, chat: { ...withMessage(old.chat, temp, "running"), title: old.chat.messageCount === 0 ? text.slice(0, 60) : old.chat.title } } : old,
      );
      return { tempId: temp.id };
    },
    onSuccess: ({ message }, _text, context) => {
      queryClient.setQueryData<{ chat: Chat; aiEnabled: boolean }>(CHAT_KEYS.one(chatId), (old) =>
        old ? { ...old, chat: withMessage({ ...old.chat, messages: old.chat.messages.filter((m) => m.id !== context?.tempId) }, message, "running") } : old,
      );
      void queryClient.invalidateQueries({ queryKey: CHAT_KEYS.list });
    },
    onError: (error: Error) => {
      const tooFast = error instanceof ApiError && error.status === 429;
      toast.error(tooFast ? "That's a lot of questions. Please wait a minute." : `Couldn't send: ${error.message}`);
      void queryClient.invalidateQueries({ queryKey: CHAT_KEYS.one(chatId) }); // roll back to what the server has
    },
  });
}

/** Live answers: the text so far (per chat) and the current step ("Checking the weather…"). */
export function useChatLive() {
  const queryClient = useQueryClient();
  const [streaming, setStreaming] = useState<Record<string, { messageId: string; text: string }>>({});
  const [progress, setProgress] = useState<Record<string, string>>({});

  const onMessage = useCallback(
    (msg: { chatId: string; messageId: string; text: string; done: boolean; error?: boolean }) => {
      if (!msg?.chatId) return;
      if (!msg.done) {
        setStreaming((s) => ({ ...s, [msg.chatId]: { messageId: msg.messageId, text: msg.text } }));
        return;
      }
      const finished: ChatMessage = { id: msg.messageId, role: "assistant", text: msg.text, at: new Date().toISOString(), ...(msg.error ? { error: true } : {}) };
      queryClient.setQueryData<{ chat: Chat; aiEnabled: boolean }>(CHAT_KEYS.one(msg.chatId), (old) => (old ? { ...old, chat: withMessage(old.chat, finished, "idle") } : old));
      setStreaming(({ [msg.chatId]: _gone, ...rest }) => rest);
      setProgress(({ [msg.chatId]: _gone, ...rest }) => rest);
      void queryClient.invalidateQueries({ queryKey: CHAT_KEYS.list });
    },
    [queryClient],
  );
  const onProgress = useCallback((msg: { chatId: string; label: string }) => {
    if (msg?.chatId) setProgress((p) => ({ ...p, [msg.chatId]: msg.label }));
  }, []);
  const onApproval = useCallback(
    (msg: { chatId?: string }) => {
      if (msg?.chatId) void queryClient.invalidateQueries({ queryKey: CHAT_KEYS.one(msg.chatId) });
    },
    [queryClient],
  );
  useLiveEvent("chat:message", onMessage);
  useLiveEvent("chat:progress", onProgress);
  useLiveEvent("approval:requested", onApproval);
  useLiveEvent("approval:resolved", onApproval);
  return { streaming, progress };
}

export const SUGGESTED_QUESTIONS = [
  "What's happening near my places?",
  "Biggest quakes today?",
  "Why so many quakes near Japan today?",
  "Have we seen anything like this before?",
];
