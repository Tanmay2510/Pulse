import { useState } from "react";
import { useNavigate } from "react-router";
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { Activity, CircleAlert, CircleCheck, Clock, Flame, Gauge, LoaderCircle, RadioTower, RefreshCw } from "lucide-react";
import { cn } from "../lib/cn";
import { categoryStyle } from "../earth/categories";
import { quakeColor } from "../earth/style";
import { formatMagnitude, localTime, relativeTime } from "../earth/format";
import { SOURCE_INFO, categoryRows, hourLabel, useSources, useStats, type SourceHealth, type Stats } from "../stats/api";

const card = "rounded-xl border border-border bg-surface p-4";

/** Stats (F12): the big picture. Bars and top quakes open Live Earth; source health refreshes every 30 s. */
export function StatsPage() {
  const stats = useStats();
  const s = stats.data;
  return (
    <div className="mx-auto w-full max-w-6xl space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-end justify-between gap-2">
        <div>
          <h1 className="text-xl font-semibold">Stats</h1>
          <p className="text-sm text-muted">The last day and week on the planet, from live USGS and NASA data. Replays and private weather events aren't counted.</p>
        </div>
        {s && (
          <p className="text-xs text-muted" aria-live="polite">
            Updated {relativeTime(s.generatedAt)}
          </p>
        )}
      </header>

      {stats.isError ? (
        <div role="alert" className={cn(card, "text-center")}>
          <p className="font-medium">Couldn't load the stats.</p>
          <button type="button" onClick={() => stats.refetch()} className="mt-3 inline-flex h-10 items-center gap-2 rounded-lg border border-border px-4 text-sm font-medium hover:bg-surface-2">
            <RefreshCw size={16} aria-hidden /> Try again
          </button>
        </div>
      ) : (
        <>
          <StatCards stats={s} />
          <div className="grid gap-4 lg:grid-cols-2">
            <CategoryChart stats={s} />
            <PerHourChart stats={s} />
          </div>
          <TopQuakes stats={s} />
        </>
      )}
      <Sources />
    </div>
  );
}

function Skeleton({ className }: { className?: string }) {
  return <span className={cn("block animate-pulse rounded bg-surface-2 motion-reduce:animate-none", className)} aria-hidden />;
}

function StatCards({ stats: s }: { stats?: Stats }) {
  const sources = useSources().data?.sources;
  const healthy = sources?.filter((x) => x.healthy).length;
  const items = [
    { icon: Activity, label: "Quakes, last 24 h", value: s?.totals.quakes24h.toLocaleString(), sub: s && `${s.totals.quakes7d.toLocaleString()} in 7 days` },
    {
      icon: Gauge,
      label: "Biggest today",
      value: s ? (s.totals.biggest24h ? formatMagnitude(s.totals.biggest24h.magnitude) : "None") : undefined,
      sub: s?.totals.biggest24h?.title.replace(/^M\s*[\d.]+\s*-\s*/, ""),
    },
    { icon: Flame, label: "Open natural events", value: s?.totals.openNatural.toLocaleString(), sub: "Fires, storms, volcanoes, ice…" },
    {
      icon: RadioTower,
      label: "Data sources healthy",
      value: sources ? `${healthy} of ${sources.length}` : undefined,
      sub: s?.totals.busiestHour ? `Busiest hour: ${hourLabel(s.totals.busiestHour.hour)} (${s.totals.busiestHour.count} quakes)` : undefined,
    },
  ];
  return (
    <ul className="grid grid-cols-2 gap-3 lg:grid-cols-4" aria-label="Key numbers">
      {items.map(({ icon: Icon, label, value, sub }) => (
        <li key={label} className={card}>
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted">
            <Icon size={14} aria-hidden /> {label}
          </p>
          {value === undefined ? <Skeleton className="mt-2 h-7 w-16" /> : <p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p>}
          {sub ? <p className="mt-0.5 truncate text-xs text-muted">{sub}</p> : null}
        </li>
      ))}
    </ul>
  );
}

/**
 * Events by kind. Each bar is a real button (mouse, touch and keyboard): it opens Live Earth
 * showing only that kind of event.
 */
function CategoryChart({ stats: s }: { stats?: Stats }) {
  const [range, setRange] = useState<"24h" | "7d">("24h");
  const navigate = useNavigate();
  const rows = s ? categoryRows(s.countsByCategory[range], (c) => categoryStyle(c).label) : [];
  const max = Math.max(1, ...rows.map((r) => r.count));
  return (
    <section aria-labelledby="by-kind" className={card}>
      <div className="flex items-center justify-between gap-2">
        <h2 id="by-kind" className="font-semibold">
          Events by kind
        </h2>
        <div role="group" aria-label="Time range" className="inline-flex rounded-lg border border-border p-0.5">
          {(["24h", "7d"] as const).map((r) => (
            <button
              key={r}
              type="button"
              aria-pressed={range === r}
              onClick={() => setRange(r)}
              className={cn("h-10 rounded-md px-3 text-sm font-medium", range === r ? "bg-accent text-accent-fg" : "hover:bg-surface-2")}
            >
              {r === "24h" ? "24 h" : "7 days"}
            </button>
          ))}
        </div>
      </div>
      <p className="mt-1 text-xs text-muted">Natural events count when they were updated in the range. Tap a bar to see them on the globe.</p>
      {!s ? (
        <div className="mt-4 space-y-3">
          {[0, 1, 2, 3].map((i) => (
            <Skeleton key={i} className="h-7" />
          ))}
        </div>
      ) : rows.length === 0 ? (
        <p className="mt-6 text-center text-sm text-muted">Nothing in this range.</p>
      ) : (
        <ul className="mt-3 space-y-1.5">
          {rows.map((r) => {
            const { color, Icon } = categoryStyle(r.category);
            return (
              <li key={r.category}>
                <button
                  type="button"
                  onClick={() => navigate(`/?category=${encodeURIComponent(r.category)}&window=${range}`)}
                  aria-label={`${r.label}: ${r.count}. Show on Live Earth`}
                  className="group grid min-h-10 w-full grid-cols-[7.5rem_1fr_3rem] items-center gap-2 rounded-lg px-1 py-1 text-left text-sm hover:bg-surface-2 sm:grid-cols-[9rem_1fr_3.5rem]"
                >
                  <span className="flex min-w-0 items-center gap-1.5">
                    <Icon size={14} style={{ color }} className="shrink-0" aria-hidden />
                    <span className="truncate">{r.label}</span>
                  </span>
                  <span className="h-5 rounded bg-surface-2">
                    <span
                      className="block h-full rounded transition-[width] duration-500 group-hover:brightness-110 motion-reduce:transition-none"
                      style={{ width: `${Math.max(2, (r.count / max) * 100)}%`, background: color }}
                    />
                  </span>
                  <span className="text-right font-semibold tabular-nums">{r.count.toLocaleString()}</span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

function PerHourChart({ stats: s }: { stats?: Stats }) {
  const data = (s?.quakesPerHour24h ?? []).map((h) => ({ ...h, label: hourLabel(h.hour) }));
  return (
    <section aria-labelledby="per-hour" className={card}>
      <h2 id="per-hour" className="font-semibold">
        Quakes per hour
      </h2>
      <p className="mt-1 text-xs text-muted">The current hour and the 23 before it, in your time zone.</p>
      {!s ? (
        <Skeleton className="mt-4 h-52" />
      ) : (
        <>
          <div className="mt-3 h-52" aria-hidden>
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={data} margin={{ top: 4, right: 4, bottom: 0, left: -24 }} accessibilityLayer={false}>
                <CartesianGrid vertical={false} stroke="var(--color-border)" />
                <XAxis dataKey="label" tick={{ fontSize: 11, fill: "var(--color-muted)" }} interval={5} tickLine={false} axisLine={false} />
                <YAxis allowDecimals={false} tick={{ fontSize: 11, fill: "var(--color-muted)" }} tickLine={false} axisLine={false} />
                <Tooltip
                  separator=""
                  cursor={{ fill: "var(--color-surface-2)" }}
                  contentStyle={{ background: "var(--color-surface)", border: "1px solid var(--color-border)", borderRadius: 8, color: "var(--color-fg)", fontSize: 12 }}
                  labelFormatter={(label) => `${label} – one hour`}
                  formatter={(value, _name, item) => {
                    const max = (item?.payload as { maxMagnitude: number | null } | undefined)?.maxMagnitude;
                    return [`${value as number} quakes${max !== null && max !== undefined ? ` · biggest ${formatMagnitude(max)}` : ""}`, ""];
                  }}
                />
                <Bar dataKey="count" fill="#fb923c" radius={[3, 3, 0, 0]} isAnimationActive={!window.matchMedia("(prefers-reduced-motion: reduce)").matches} />
              </BarChart>
            </ResponsiveContainer>
          </div>
          {/* The same numbers for screen readers (a chart is just a picture to them). */}
          <table className="sr-only">
            <caption>Quakes per hour, last 24 hours</caption>
            <thead>
              <tr>
                <th>Hour</th>
                <th>Quakes</th>
                <th>Biggest</th>
              </tr>
            </thead>
            <tbody>
              {data.map((h) => (
                <tr key={h.hour}>
                  <td>{h.label}</td>
                  <td>{h.count}</td>
                  <td>{h.maxMagnitude === null ? "none" : formatMagnitude(h.maxMagnitude)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
    </section>
  );
}

function TopQuakes({ stats: s }: { stats?: Stats }) {
  const navigate = useNavigate();
  return (
    <section aria-labelledby="top-quakes" className={card}>
      <h2 id="top-quakes" className="font-semibold">
        Biggest quakes, last 24 hours
      </h2>
      {!s ? (
        <div className="mt-3 space-y-2">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-10" />
          ))}
        </div>
      ) : s.topQuakes24h.length === 0 ? (
        <p className="mt-4 text-sm text-muted">No quakes recorded in the last 24 hours.</p>
      ) : (
        <ol className="mt-2 divide-y divide-border">
          {s.topQuakes24h.map((q, i) => (
            <li key={q.id}>
              <button
                type="button"
                onClick={() => navigate(`/?event=${encodeURIComponent(q.id)}`)}
                className="flex w-full items-center gap-3 rounded-lg px-1 py-2 text-left hover:bg-surface-2"
                aria-label={`Number ${i + 1}: ${q.title}, ${relativeTime(q.time)}. Show on Live Earth`}
              >
                <span className="w-5 shrink-0 text-right text-xs text-muted tabular-nums">{i + 1}</span>
                <span className="w-12 shrink-0 rounded-md py-1 text-center text-sm font-bold text-slate-950" style={{ background: quakeColor(q.magnitude) }}>
                  {formatMagnitude(q.magnitude)}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-medium">{q.title.replace(/^M\s*[\d.]+\s*-\s*/, "")}</span>
                  <span className="block text-xs text-muted">
                    {relativeTime(q.time)} · {localTime(q.time)}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}

const STATUS: Record<SourceHealth["status"], { label: string; className: string; Icon: typeof CircleCheck }> = {
  ok: { label: "Healthy", className: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-300", Icon: CircleCheck },
  failing: { label: "Failing", className: "bg-red-500/15 text-red-700 dark:text-red-300", Icon: CircleAlert },
  stale: { label: "No recent data", className: "bg-amber-500/20 text-amber-800 dark:text-amber-300", Icon: Clock },
  waiting: { label: "Waiting", className: "bg-slate-500/15 text-muted", Icon: LoaderCircle },
};

/** Data-source health, refreshed every 30 s. A failed poll shows straight away as "Failing". */
function Sources() {
  const q = useSources();
  return (
    <section aria-labelledby="sources">
      <div className="mb-2 flex items-baseline justify-between gap-2">
        <h2 id="sources" className="font-semibold">
          Data sources
        </h2>
        <p className="text-xs text-muted">Checks every 30 s{q.isFetching ? " · checking…" : ""}</p>
      </div>
      {q.isError ? (
        <p role="alert" className={cn(card, "text-sm")}>
          Couldn't reach the ingest service, so source health is unknown.{" "}
          <button type="button" onClick={() => q.refetch()} className="font-medium text-accent underline-offset-2 hover:underline">
            Try again
          </button>
        </p>
      ) : (
        <ul className="grid gap-3 md:grid-cols-3" aria-live="polite">
          {(q.data?.sources ?? [null, null, null]).map((src, i) => (
            <li key={src?.name ?? i} className={card}>
              {!src ? (
                <Skeleton className="h-16" />
              ) : (
                <SourceCard source={src} />
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

function SourceCard({ source: src }: { source: SourceHealth }) {
  const info = SOURCE_INFO[src.name] ?? { label: src.name, what: "" };
  const status = STATUS[src.status];
  const error = src.lastError?.replace(/^\S+Z\s*/, "");
  return (
    <>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <h3 className="font-medium">{info.label}</h3>
          <p className="text-xs text-muted">{info.what}</p>
        </div>
        <span className={cn("inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-xs font-medium", status.className)}>
          <status.Icon size={12} aria-hidden /> {status.label}
        </span>
      </div>
      <dl className="mt-3 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-xs">
        <dt className="text-muted">Last good check</dt>
        <dd>{src.lastOkAt ? relativeTime(src.lastOkAt) : "never"}</dd>
        <dt className="text-muted">Checked every</dt>
        <dd>{src.cadenceSeconds >= 60 ? `${Math.round(src.cadenceSeconds / 60)} min` : `${src.cadenceSeconds} s`}</dd>
        <dt className="text-muted">Items last time</dt>
        <dd className="tabular-nums">{src.lastCount.toLocaleString()}</dd>
      </dl>
      {error && <p className="mt-2 break-words rounded-md bg-red-500/10 px-2 py-1 text-xs text-red-700 dark:text-red-300">{error}</p>}
    </>
  );
}
