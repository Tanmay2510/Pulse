import { useEffect, useLayoutEffect, useRef, useState, type FormEvent, type KeyboardEvent } from "react";
import { Link, useLocation, useNavigate, useParams } from "react-router";
import Markdown from "react-markdown";
import { ArrowLeft, ArrowUp, Bot, Globe2, LoaderCircle, MessageCirclePlus, MessagesSquare, RefreshCw, Sparkles } from "lucide-react";
import { cn } from "../lib/cn";
import { relativeTime } from "../earth/format";
import { ApprovalCard } from "../briefings/ApprovalCard";
import type { Approval } from "../briefings/api";
import { SUGGESTED_QUESTIONS, useChat, useChatLive, useChats, useCreateChat, useSendMessage, type Chat, type ChatMessage } from "../chat/api";
import { appLinkPath, chatUrlTransform, parseAppLink } from "../chat/links";

const MAX_LENGTH = 2000;

/**
 * Ask Earth Pulse (F11): chat with the AI analyst. Answers stream in as they're written; links in
 * them (event://, geo://, place://) open Live Earth and fly the globe there.
 * Desktop: chat list + thread side by side. Phone: the list (/ask) or one chat (/ask/:chatId).
 */
export function AskPage() {
  const { chatId } = useParams();
  const live = useChatLive();
  return (
    <div className="flex h-full min-h-0">
      <aside aria-label="Your chats" className={cn("min-h-0 w-full flex-col border-border md:flex md:w-72 md:shrink-0 md:border-r", chatId ? "hidden" : "flex")}>
        <ChatList activeId={chatId} />
      </aside>
      <section aria-label="Conversation" className={cn("min-h-0 min-w-0 flex-1 flex-col", chatId ? "flex" : "hidden md:flex")}>
        {chatId ? <Thread key={chatId} chatId={chatId} streaming={live.streaming[chatId]} progress={live.progress[chatId]} /> : <Welcome />}
      </section>
    </div>
  );
}

/** Starts a chat and (optionally) asks the first question straight away. */
function useStartChat() {
  const create = useCreateChat();
  const navigate = useNavigate();
  return {
    pending: create.isPending,
    start: (question?: string) =>
      create.mutate(undefined, {
        onSuccess: ({ chat }) => navigate(`/ask/${chat.id}`, { state: question ? { ask: question } : undefined }),
      }),
  };
}

function ChatList({ activeId }: { activeId?: string }) {
  const chats = useChats();
  const { start, pending } = useStartChat();
  const list = chats.data?.chats ?? [];
  return (
    <>
      <div className="flex items-center justify-between gap-2 p-4 pb-2">
        <h1 className="text-xl font-semibold">Ask Earth Pulse</h1>
        <button
          type="button"
          onClick={() => start()}
          disabled={pending}
          className="inline-flex h-10 items-center gap-1.5 rounded-lg bg-accent px-3 text-sm font-semibold text-accent-fg hover:brightness-110 disabled:opacity-60"
        >
          {pending ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <MessageCirclePlus size={16} aria-hidden />}
          New chat
        </button>
      </div>
      {chats.data && !chats.data.aiEnabled && <AiOffNote className="mx-4 mb-2" />}
      <div className="min-h-0 flex-1 overflow-y-auto px-2 pb-4">
        {chats.isPending ? (
          <ul aria-busy="true" aria-label="Loading chats" className="space-y-2 p-2">
            {[0, 1, 2].map((i) => (
              <li key={i} className="h-14 animate-pulse rounded-lg bg-surface-2/60 motion-reduce:animate-none" />
            ))}
          </ul>
        ) : chats.isError ? (
          <div role="alert" className="p-4 text-center text-sm">
            <p>Couldn't load your chats.</p>
            <button type="button" onClick={() => chats.refetch()} className="mt-2 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-3 font-medium hover:bg-surface-2">
              <RefreshCw size={16} aria-hidden /> Try again
            </button>
          </div>
        ) : list.length === 0 ? (
          <div className="p-4 text-sm text-muted">
            <p>No chats yet. Start one, or tap a question:</p>
            <ul className="mt-3 flex flex-col gap-2 md:hidden">
              {SUGGESTED_QUESTIONS.map((q) => (
                <li key={q}>
                  <button type="button" onClick={() => start(q)} className="min-h-10 w-full rounded-lg border border-border px-3 py-2 text-left text-fg hover:bg-surface-2">
                    {q}
                  </button>
                </li>
              ))}
            </ul>
          </div>
        ) : (
          <ul className="space-y-1">
            {list.map((c) => (
              <li key={c.id}>
                <Link
                  to={`/ask/${c.id}`}
                  aria-current={c.id === activeId ? "page" : undefined}
                  className={cn("block rounded-lg px-3 py-2.5 hover:bg-surface-2", c.id === activeId && "bg-accent/15")}
                >
                  <span className="flex items-center gap-2">
                    <span className="min-w-0 flex-1 truncate text-sm font-medium">{c.title}</span>
                    {c.status === "running" && <LoaderCircle size={14} className="shrink-0 animate-spin text-accent motion-reduce:animate-none" aria-label="Answering" />}
                    {c.status === "waiting" && <span className="shrink-0 rounded-full bg-amber-500/20 px-1.5 text-[11px] font-semibold text-amber-800 dark:text-amber-300">Needs your OK</span>}
                  </span>
                  <span className="mt-0.5 block truncate text-xs text-muted">
                    {c.lastMessage || "Empty"} · {relativeTime(c.updatedAt)}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </div>
    </>
  );
}

function Welcome() {
  const { start, pending } = useStartChat();
  return (
    <div className="m-auto max-w-md p-6 text-center">
      <span className="mx-auto flex size-12 items-center justify-center rounded-full bg-accent/15 text-accent" aria-hidden>
        <Sparkles size={24} />
      </span>
      <h2 className="mt-3 text-lg font-semibold">Ask about any place or event</h2>
      <p className="mt-1 text-sm text-muted">
        The analyst looks things up with live data and remembers earlier briefings. It runs on your own computer, so answers take a minute or two.
      </p>
      <Chips onPick={start} disabled={pending} />
    </div>
  );
}

function Chips({ onPick, disabled }: { onPick(q: string): void; disabled?: boolean }) {
  return (
    <ul className="mt-4 flex flex-wrap justify-center gap-2" aria-label="Suggested questions">
      {SUGGESTED_QUESTIONS.map((q) => (
        <li key={q}>
          <button
            type="button"
            disabled={disabled}
            onClick={() => onPick(q)}
            className="min-h-10 rounded-full border border-border bg-surface px-3 py-1.5 text-sm hover:border-accent hover:bg-accent/10 disabled:opacity-60"
          >
            {q}
          </button>
        </li>
      ))}
    </ul>
  );
}

type Row = { kind: "message"; at: string; message: ChatMessage } | { kind: "approval"; at: string; approval: Approval };

/** Messages and approval questions in time order. */
function rowsOf(chat: Chat): Row[] {
  return [
    ...chat.messages.map((m) => ({ kind: "message" as const, at: m.at, message: m })),
    ...chat.approvals.map((a) => ({ kind: "approval" as const, at: a.createdAt, approval: a })),
  ].sort((a, b) => a.at.localeCompare(b.at));
}

function Thread({ chatId, streaming, progress }: { chatId: string; streaming?: { messageId: string; text: string }; progress?: string }) {
  const query = useChat(chatId);
  const send = useSendMessage(chatId);
  const navigate = useNavigate();
  const location = useLocation();
  const [draft, setDraft] = useState("");
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);
  const chat = query.data?.chat;
  const aiEnabled = query.data?.aiEnabled ?? true;
  const busy = chat?.status === "running" || send.isPending;
  const waiting = chat?.status === "waiting";
  // The streamed text belongs to the answer being written (not to an older, saved one).
  const live = streaming && busy && !chat?.messages.some((m) => m.id === streaming.messageId) ? streaming : undefined;

  // A suggested question picked before the chat existed: ask it now (once).
  const asked = useRef(false);
  useEffect(() => {
    const ask = (location.state as { ask?: string } | null)?.ask;
    if (ask && chat && chat.messageCount === 0 && !asked.current) {
      asked.current = true;
      send.mutate(ask);
      navigate(".", { replace: true, state: null });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat?.id]);

  // Keep the newest words in view while the answer streams in.
  useLayoutEffect(() => {
    const el = scroller.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chat?.messages.length, chat?.approvals.length, live?.text, progress]);

  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    const text = draft.trim();
    if (!text || busy || waiting || !aiEnabled) return;
    send.mutate(text);
    setDraft("");
    input.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };

  if (query.isPending) {
    return (
      <div className="m-auto flex items-center gap-2 text-sm text-muted" role="status">
        <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" aria-hidden /> Loading the chat…
      </div>
    );
  }
  if (query.isError || !chat) {
    return (
      <div role="alert" className="m-auto p-6 text-center text-sm">
        <p className="font-medium">Couldn't open this chat.</p>
        <p className="mt-1 text-muted">It may have been deleted.</p>
        <Link to="/ask" className="mt-3 inline-flex h-10 items-center rounded-lg border border-border px-4 font-medium hover:bg-surface-2">
          Back to your chats
        </Link>
      </div>
    );
  }

  return (
    <>
      <header className="flex items-center gap-2 border-b border-border px-2 py-2 md:px-4">
        <Link to="/ask" className="inline-flex size-10 items-center justify-center rounded-lg hover:bg-surface-2 md:hidden" aria-label="Back to your chats">
          <ArrowLeft size={18} aria-hidden />
        </Link>
        <h2 className="min-w-0 flex-1 truncate text-base font-semibold">{chat.title}</h2>
      </header>

      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto px-3 py-4 md:px-6" aria-live="polite" aria-busy={busy}>
        <div className="mx-auto flex max-w-3xl flex-col gap-3">
          {chat.messages.length === 0 && !busy && (
            <div className="py-6 text-center">
              <MessagesSquare size={28} className="mx-auto text-muted" aria-hidden />
              <p className="mt-2 text-sm text-muted">Ask anything about earthquakes, natural events, weather or your places.</p>
              <Chips onPick={(q) => send.mutate(q)} disabled={!aiEnabled} />
            </div>
          )}
          {rowsOf(chat).map((row) =>
            row.kind === "message" ? (
              <Bubble key={row.message.id} message={row.message} />
            ) : (
              <div key={row.approval.toolCallId} className="max-w-[90%]">
                <ApprovalCard approval={row.approval} />
              </div>
            ),
          )}
          {busy && (
            <div className="flex items-start gap-2">
              <Avatar />
              <div className="min-w-0 max-w-[85%] rounded-2xl rounded-tl-sm border border-border bg-surface px-4 py-2.5">
                {live?.text ? <AnswerMarkdown text={live.text} /> : null}
                <p className="flex items-center gap-2 text-xs text-muted" role="status">
                  <span className="inline-flex gap-0.5" aria-hidden>
                    {[0, 1, 2].map((i) => (
                      <span key={i} className="size-1.5 animate-bounce rounded-full bg-accent motion-reduce:animate-none" style={{ animationDelay: `${i * 150}ms` }} />
                    ))}
                  </span>
                  {progress ?? "Thinking…"}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      <form onSubmit={submit} className="border-t border-border bg-bg/95 p-2 md:p-3">
        {!aiEnabled && <AiOffNote className="mx-auto mb-2 max-w-3xl" />}
        <div className="mx-auto flex max-w-3xl items-end gap-2">
          <label htmlFor="chat-input" className="sr-only">
            Your question
          </label>
          <textarea
            id="chat-input"
            ref={input}
            value={draft}
            onChange={(e) => setDraft(e.target.value.slice(0, MAX_LENGTH))}
            onKeyDown={onKeyDown}
            rows={1}
            placeholder={waiting ? "Answer the question above first…" : busy ? "The analyst is answering…" : "Ask about a place or event…"}
            disabled={!aiEnabled}
            aria-describedby="chat-hint"
            className="field-sizing-content max-h-40 min-h-11 flex-1 resize-none rounded-xl border border-border bg-surface px-3 py-2.5 text-base outline-none focus:border-accent md:text-sm"
          />
          <button
            type="submit"
            disabled={!draft.trim() || busy || waiting || !aiEnabled}
            aria-label="Send"
            className="inline-flex size-11 shrink-0 items-center justify-center rounded-xl bg-accent text-accent-fg hover:brightness-110 disabled:opacity-50"
          >
            {send.isPending ? <LoaderCircle size={18} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <ArrowUp size={18} aria-hidden />}
          </button>
        </div>
        <p id="chat-hint" className="mx-auto mt-1 max-w-3xl px-1 text-[11px] text-muted">
          Enter to send · Shift+Enter for a new line{draft.length > MAX_LENGTH - 200 ? ` · ${MAX_LENGTH - draft.length} characters left` : ""} · AI answers can be wrong; follow official agencies.
        </p>
      </form>
    </>
  );
}

function Avatar() {
  return (
    <span className="flex size-8 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent" aria-hidden>
      <Bot size={16} />
    </span>
  );
}

function Bubble({ message: m }: { message: ChatMessage }) {
  if (m.role === "user") {
    return (
      <div className="ml-auto max-w-[85%] whitespace-pre-wrap break-words rounded-2xl rounded-tr-sm bg-accent px-4 py-2.5 text-sm text-accent-fg">
        <span className="sr-only">You: </span>
        {m.text}
      </div>
    );
  }
  return (
    <div className="flex items-start gap-2">
      <Avatar />
      <div className={cn("min-w-0 max-w-[85%] rounded-2xl rounded-tl-sm border bg-surface px-4 py-2.5", m.error ? "border-danger/50" : "border-border")}>
        <span className="sr-only">Analyst: </span>
        <AnswerMarkdown text={m.text} />
      </div>
    </div>
  );
}

/** Markdown, where app links become buttons that open Live Earth (and fly the globe there). */
function AnswerMarkdown({ text }: { text: string }) {
  const navigate = useNavigate();
  return (
    <div className="ep-report text-sm leading-relaxed [&_ol]:list-decimal [&_ol]:pl-5 [&_p+p]:mt-2 [&_ul]:list-disc [&_ul]:pl-5">
      <Markdown
        urlTransform={chatUrlTransform}
        components={{
          a: ({ href, children }) => {
            const link = parseAppLink(href);
            if (link) {
              return (
                <button
                  type="button"
                  onClick={() => navigate(appLinkPath(link))}
                  className="inline-flex items-center gap-1 rounded-md bg-accent/15 px-1.5 py-0.5 text-left font-medium text-accent hover:bg-accent/25"
                  title={link.kind === "briefing" ? "Open this briefing" : "Show on Live Earth"}
                >
                  {link.kind !== "briefing" && <Globe2 size={13} className="shrink-0" aria-hidden />}
                  {children}
                </button>
              );
            }
            return (
              <a href={href} target="_blank" rel="noreferrer" className="break-words text-accent underline underline-offset-2">
                {children}
              </a>
            );
          },
        }}
      >
        {text}
      </Markdown>
    </div>
  );
}

function AiOffNote({ className }: { className?: string }) {
  return (
    <p role="status" className={cn("rounded-lg border border-border bg-surface p-3 text-sm", className)}>
      <strong>The AI analyst is switched off.</strong> Set <code>AGENT_ENABLED=true</code> in <code>.env</code> and start Ollama to chat.
    </p>
  );
}
