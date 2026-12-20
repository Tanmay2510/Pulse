import { History, Pause, Play, X } from "lucide-react";
import { cn } from "../lib/cn";
import { STEP_MS, offsetLabel, type TimelineRange } from "./playback";

/**
 * The timeline control (F12). Collapsed: a "Replay the last 24 h" button. Open: play/pause, a
 * slider over the day (a native range input, so mouse, touch and keyboard all work: arrows = 5 min,
 * Page Up/Down = 1 hour, Home/End = start/end), the time, and a button back to live.
 */
export function Timeline({
  range,
  playhead,
  playing,
  shown,
  onOpen,
  onSeek,
  onTogglePlay,
  onClose,
  className,
}: {
  range: TimelineRange | null;
  playhead: number | null;
  playing: boolean;
  /** How many quakes are on the globe at the playhead. */
  shown: number;
  onOpen(): void;
  onSeek(at: number): void;
  onTogglePlay(): void;
  onClose(): void;
  className?: string;
}) {
  if (!range || playhead === null) {
    return (
      <button
        type="button"
        onClick={onOpen}
        className={cn("inline-flex h-9 items-center gap-2 rounded-full bg-surface/90 px-3 text-sm font-medium shadow backdrop-blur hover:bg-surface", className)}
      >
        <History size={16} aria-hidden /> Replay the last 24 h
      </button>
    );
  }
  const time = new Date(playhead);
  const label = time.toLocaleString([], { weekday: "short", hour: "2-digit", minute: "2-digit" });
  return (
    <div role="group" aria-label="Timeline of the last 24 hours" className={cn("flex items-center gap-2 rounded-2xl bg-surface/95 p-2 shadow-lg backdrop-blur", className)}>
      <button
        type="button"
        onClick={onTogglePlay}
        aria-label={playing ? "Pause" : "Play the day"}
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full bg-accent text-accent-fg hover:brightness-110"
      >
        {playing ? <Pause size={18} aria-hidden /> : <Play size={18} aria-hidden />}
      </button>
      <div className="min-w-0 flex-1">
        <input
          type="range"
          min={range.start}
          max={range.end}
          step={STEP_MS}
          value={playhead}
          onChange={(e) => onSeek(Number(e.target.value))}
          onKeyDown={(e) => {
            if (e.key === "PageUp" || e.key === "PageDown") {
              e.preventDefault();
              onSeek(Math.min(range.end, Math.max(range.start, playhead + (e.key === "PageUp" ? 1 : -1) * 3600_000)));
            }
          }}
          aria-label="Time of day to show"
          aria-valuetext={`${label}, ${offsetLabel(playhead, range.end)}`}
          className="h-6 w-full cursor-pointer accent-[var(--color-accent)]"
        />
        <p className="flex justify-between gap-2 text-[11px] text-muted" aria-live="off">
          <span className="font-medium text-fg tabular-nums">{label}</span>
          <span className="tabular-nums">
            {offsetLabel(playhead, range.end)} · {shown.toLocaleString()} quakes
          </span>
        </p>
      </div>
      <button
        type="button"
        onClick={onClose}
        aria-label="Back to live"
        className="inline-flex size-10 shrink-0 items-center justify-center rounded-full hover:bg-surface-2"
      >
        <X size={18} aria-hidden />
      </button>
    </div>
  );
}
