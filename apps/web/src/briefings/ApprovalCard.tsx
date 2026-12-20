import { Link } from "react-router";
import { Check, CircleCheck, CircleX, LoaderCircle, MapPinPlus, X } from "lucide-react";
import { cn } from "../lib/cn";
import { useDecideApproval, type Approval } from "./api";

const coord = (value: number, pos: string, neg: string) => `${Math.abs(value).toFixed(2)}° ${value >= 0 ? pos : neg}`;

/**
 * F10: the AI analyst wants to CHANGE something, so it asks first.
 * Pending → Approve / Deny buttons (with a loading state); answered → what happened.
 */
export function ApprovalCard({ approval: a }: { approval: Approval }) {
  const decide = useDecideApproval();
  const sending = decide.isPending ? decide.variables?.decision : undefined;
  const titleId = `approval-${a.toolCallId}`;

  if (a.status !== "pending") {
    const allowed = a.status === "allowed";
    const failed = allowed && !a.placeId && Boolean(a.result);
    return (
      <div
        role="status"
        className={cn(
          "mt-3 flex items-start gap-2 rounded-lg border px-3 py-2 text-sm",
          allowed && !failed ? "border-emerald-500/40 bg-emerald-500/10" : "border-border bg-surface-2/50",
        )}
      >
        {allowed && !failed ? <CircleCheck size={18} className="mt-0.5 shrink-0 text-emerald-600 dark:text-emerald-400" aria-hidden /> : <CircleX size={18} className="mt-0.5 shrink-0 text-muted" aria-hidden />}
        <p className="min-w-0">
          <span className="font-medium">
            {allowed ? "You approved" : "You declined"} watching "{a.input.name}".
          </span>{" "}
          <span className="text-muted">{a.result ?? (allowed ? "Adding it…" : "Nothing was changed.")}</span>
          {allowed && a.placeId && (
            <>
              {" "}
              <Link to="/places" className="font-medium text-accent underline-offset-2 hover:underline">
                Open My Places
              </Link>
            </>
          )}
        </p>
      </div>
    );
  }

  return (
    <section aria-labelledby={titleId} aria-busy={decide.isPending} className="mt-3 rounded-xl border-2 border-amber-500/60 bg-amber-500/10 p-4">
      <div className="flex items-start gap-3">
        <span className="flex size-9 shrink-0 items-center justify-center rounded-full bg-amber-500/20 text-amber-700 dark:text-amber-300" aria-hidden>
          <MapPinPlus size={18} />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-xs font-semibold uppercase tracking-wide text-amber-800 dark:text-amber-300">The analyst asks before acting</p>
          <h3 id={titleId} className="mt-0.5 text-base font-semibold">
            Add a watched place?
          </h3>
          <p className="mt-1 text-sm">{a.description}</p>
          <dl className="mt-2 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-sm">
            <dt className="text-muted">Name</dt>
            <dd className="min-w-0 break-words font-medium">{a.input.name}</dd>
            <dt className="text-muted">Circle</dt>
            <dd>{Math.round(a.input.radius_km)} km around</dd>
            <dt className="text-muted">Centre</dt>
            <dd>
              {coord(a.input.lat, "N", "S")}, {coord(a.input.lon, "E", "W")}
            </dd>
          </dl>
          <p className="mt-2 text-xs text-muted">Nothing changes until you choose. The analyst carries on with the briefing either way.</p>
        </div>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 sm:flex sm:justify-end">
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ toolCallId: a.toolCallId, decision: "deny" })}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg border border-border bg-surface px-4 text-sm font-medium hover:bg-surface-2 disabled:opacity-60"
        >
          {sending === "deny" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <X size={16} aria-hidden />}
          {sending === "deny" ? "Declining…" : "Deny"}
        </button>
        <button
          type="button"
          disabled={decide.isPending}
          onClick={() => decide.mutate({ toolCallId: a.toolCallId, decision: "allow" })}
          className="inline-flex h-11 items-center justify-center gap-1.5 rounded-lg bg-accent px-4 text-sm font-semibold text-accent-fg hover:brightness-110 disabled:opacity-60"
        >
          {sending === "allow" ? <LoaderCircle size={16} className="animate-spin motion-reduce:animate-none" aria-hidden /> : <Check size={16} aria-hidden />}
          {sending === "allow" ? "Adding…" : "Approve"}
        </button>
      </div>
    </section>
  );
}
