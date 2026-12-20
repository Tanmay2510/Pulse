import { useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import Markdown from "react-markdown";
import { Bot, CheckCircle2, ChevronDown, CircleAlert, CircleSlash, FileText, Hand, LoaderCircle, RefreshCw } from "lucide-react";
import { cn } from "../lib/cn";
import { relativeTime } from "../earth/format";
import { SEVERITY_STYLE } from "../earth/style";
import { usePlaces } from "../places/api";
import { useBriefings, useBriefingsLive, useMarkBriefingRead, type Briefing, type BriefingFilters } from "../briefings/api";
import { ApprovalCard } from "../briefings/ApprovalCard";

const STATUS: Record<Briefing["status"], { label: string; className: string }> = {
  queued: { label: "Waiting", className: "bg-slate-500/15 text-muted" },
  running: { label: "Writing…", className: "bg-sky-500/15 text-sky-700 dark:text-sky-300" },
  waiting: { label: "Needs your OK", className: "bg-amber-500/20 text-amber-800 dark:text-amber-300" },
  done: { label: "Ready", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300" },
  failed: { label: "Failed", className: "bg-red-500/15 text-red-700 dark:text-red-300" },
  skipped: { label: "Skipped", className: "bg-slate-500/15 text-muted" },
};

/** Briefings: AI-written risk reports about alerts near your places (F9). */
export function BriefingsPage() {
  useBriefingsLive();
  const [params, setParams] = useSearchParams();
  const openId = params.get("id");
  const [filters, setFilters] = useState<BriefingFilters>({ placeId: "", severity: "", unread: false });
  const briefings = useBriefings(filters);
  const places = usePlaces();
  const list = briefings.data?.briefings ?? [];

  return (
    <div className="mx-auto w-full max-w-3xl space-y-4 p-4 sm:p-6">
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Briefings</h1>
        <p className="text-sm text-muted">
          When something serious happens near one of your places, an AI analyst running on your own computer looks up the facts and writes a short report.
        </p>
      </header>

      {briefings.data && !briefings.data.aiEnabled && (
        <p role="status" className="rounded-xl border border-border bg-surface p-4 text-sm">
          <strong>The AI analyst is switched off.</strong> Alerts still work. To turn briefings on, set <code>AGENT_ENABLED=true</code> in <code>.env</code> and make
          sure Ollama is running.
        </p>
      )}

      <div className="flex flex-wrap items-center gap-2" role="group" aria-label="Filter briefings">
        <select
          aria-label="Place"
          value={filters.placeId}
          onChange={(e) => setFilters({ ...filters, placeId: e.target.value })}
          className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
        >
          <option value="">All places</option>
          {(places.data ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        <select
          aria-label="Severity"
          value={filters.severity}
          onChange={(e) => setFilters({ ...filters, severity: e.target.value })}
          className="h-10 rounded-lg border border-border bg-surface px-3 text-sm"
        >
          <option value="">Any severity</option>
          {["moderate", "severe", "extreme"].map((s) => (
            <option key={s} value={s}>
              {SEVERITY_STYLE[s]!.label}
            </option>
          ))}
        </select>
        <button
          type="button"
          aria-pressed={filters.unread}
          onClick={() => setFilters({ ...filters, unread: !filters.unread })}
          className={cn("h-10 rounded-lg border px-3 text-sm font-medium", filters.unread ? "border-accent bg-accent/15 text-accent" : "border-border hover:bg-surface-2")}
        >
          Unread only
        </button>
      </div>

      {briefings.isPending ? (
        <ul aria-busy="true" aria-label="Loading briefings" className="space-y-3">
          {[0, 1].map((i) => (
            <li key={i} className="h-28 animate-pulse rounded-xl border border-border bg-surface-2/50 motion-reduce:animate-none" />
          ))}
        </ul>
      ) : briefings.isError ? (
        <div role="alert" className="rounded-xl border border-border p-6 text-center">
          <p className="font-medium">Couldn't load briefings.</p>
          <button type="button" onClick={() => briefings.refetch()} className="mt-3 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2">
            <RefreshCw size={16} aria-hidden /> Try again
          </button>
        </div>
      ) : list.length === 0 ? (
        <div className="rounded-xl border border-dashed border-border p-8 text-center">
          <FileText size={28} className="mx-auto text-muted" aria-hidden />
          <p className="mt-2 font-medium">No briefings yet</p>
          <p className="mt-1 text-sm text-muted">
            They appear when a moderate or worse event happens near{" "}
            <Link to="/places" className="font-medium text-accent underline-offset-2 hover:underline">
              your places
            </Link>
            .
          </p>
        </div>
      ) : (
        <ul className="space-y-3" aria-label="Your briefings, newest first">
          {list.map((b) => (
            <li key={b.id}>
              <BriefingCard
                briefing={b}
                startOpen={b.id === openId}
                onOpened={() => {
                  if (openId) setParams({}, { replace: true });
                }}
              />
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function BriefingCard({ briefing: b, startOpen, onOpened }: { briefing: Briefing; startOpen: boolean; onOpened(): void }) {
  const [open, setOpen] = useState(startOpen);
  const markRead = useMarkBriefingRead();
  const ref = useRef<HTMLElement>(null);
  const status = STATUS[b.status];
  const severity = SEVERITY_STYLE[b.severity] ?? SEVERITY_STYLE.moderate!;
  const working = b.status === "queued" || b.status === "running" || b.status === "waiting";
  const pending = (b.approvals ?? []).filter((a) => a.status === "pending");
  const answered = (b.approvals ?? []).filter((a) => a.status !== "pending");

  useEffect(() => {
    if (startOpen) {
      ref.current?.scrollIntoView({ block: "start" });
      onOpened();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [startOpen]);

  // Opening a finished briefing marks it read.
  useEffect(() => {
    if (open && b.status === "done" && !b.read) markRead.mutate(b.id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, b.status, b.read]);

  // Lead with the biggest alert (like the report does), not simply the first one.
  const first = [...b.alerts].sort((x, y) => ((y as { magnitude?: number }).magnitude ?? -1) - ((x as { magnitude?: number }).magnitude ?? -1))[0];
  return (
    <article ref={ref} aria-labelledby={`briefing-${b.id}`} className={cn("rounded-xl border bg-surface p-4", b.read || working ? "border-border" : "border-accent/50")}>
      <div className="flex items-start gap-3">
        <span className="flex size-10 shrink-0 items-center justify-center rounded-full bg-accent/15 text-accent" aria-hidden>
          <Bot size={20} />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <h2 id={`briefing-${b.id}`} className="text-base font-semibold">
              {b.placeName}
            </h2>
            <span className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", status.className)}>
              {b.status === "running" && <LoaderCircle size={12} className="animate-spin motion-reduce:animate-none" aria-hidden />}
              {b.status === "waiting" && <Hand size={12} aria-hidden />}
              {b.status === "done" && <CheckCircle2 size={12} aria-hidden />}
              {b.status === "failed" && <CircleAlert size={12} aria-hidden />}
              {b.status === "skipped" && <CircleSlash size={12} aria-hidden />}
              {status.label}
            </span>
            <span className={cn("rounded-full px-2 py-0.5 text-xs font-medium", severity.className)}>{severity.label}</span>
            {!b.read && b.status === "done" && <span className="text-xs font-semibold text-accent">New</span>}
          </div>
          <p className="mt-0.5 text-sm text-muted">
            {first ? first.title : "Alert"}
            {b.alerts.length > 1 && ` + ${b.alertIds.length - 1} more`} · {relativeTime(b.createdAt)}
          </p>
        </div>
      </div>

      {working && (
        <ol aria-label="Progress" aria-live="polite" className="mt-3 space-y-1 border-l-2 border-accent/40 pl-3 text-sm">
          {b.progress.slice(-6).map((p, i, arr) => (
            <li key={`${p.at}-${i}`} className={i === arr.length - 1 ? "font-medium" : "text-muted"}>
              {p.label}
            </li>
          ))}
        </ol>
      )}

      {/* F10: questions first (they need you), then answers already given. */}
      {pending.map((a) => (
        <ApprovalCard key={a.toolCallId} approval={a} />
      ))}
      {answered.map((a) => (
        <ApprovalCard key={a.toolCallId} approval={a} />
      ))}

      {b.status === "failed" && <p className="mt-3 text-sm text-danger">Couldn't finish: {b.error}</p>}
      {b.status === "skipped" && <p className="mt-3 text-sm text-muted">{b.error ?? "Skipped."}</p>}

      {b.status === "done" && b.report && (
        <div className="mt-3">
          <button
            type="button"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
            className="inline-flex h-10 items-center gap-1.5 text-sm font-medium text-accent hover:underline"
          >
            <ChevronDown size={16} className={cn("transition-transform motion-reduce:transition-none", !open && "-rotate-90")} aria-hidden />
            {open ? "Hide the briefing" : "Read the briefing"}
          </button>
          {open && (
            <div className="ep-report mt-2 rounded-lg border border-border bg-bg/40 p-4 text-sm leading-relaxed">
              <Markdown
                components={{
                  a: ({ href, children }) => (
                    <a href={href} target="_blank" rel="noreferrer" className="break-words text-accent underline underline-offset-2">
                      {children}
                    </a>
                  ),
                }}
              >
                {b.report}
              </Markdown>
              <p className="mt-4 border-t border-border pt-2 text-xs text-muted">
                Written by an AI ({b.model.replace(/^ollama:/, "")}, running on this computer) from public data. It can make mistakes.
              </p>
            </div>
          )}
        </div>
      )}
    </article>
  );
}
