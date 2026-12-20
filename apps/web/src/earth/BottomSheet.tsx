import { useEffect, useRef, useState, type ReactNode } from "react";
import { animate, motion, useDragControls, useMotionValue, useReducedMotion } from "motion/react";

export type Snap = "peek" | "half" | "full";
const ORDER: Snap[] = ["peek", "half", "full"];
const PEEK_PX = 92;

/**
 * A panel that slides up from the bottom on phones. Drag the handle (or tap / use ↑ ↓)
 * to move between three heights: peek (a summary), half, and full.
 * Only the handle area starts a drag, so the list inside can still scroll normally.
 */
export function BottomSheet({
  snap,
  onSnapChange,
  peek,
  children,
  label,
}: {
  snap: Snap;
  onSnapChange(next: Snap): void;
  /** Always-visible summary row next to the handle. */
  peek: ReactNode;
  children: ReactNode;
  label: string;
}) {
  const containerRef = useRef<HTMLDivElement>(null);
  const [containerHeight, setContainerHeight] = useState(0);
  const y = useMotionValue(0);
  const dragControls = useDragControls();
  const reducedMotion = useReducedMotion();

  // The sheet is as tall as its container ("full"); smaller heights just slide it down.
  useEffect(() => {
    const element = containerRef.current?.parentElement;
    if (!element) return;
    const observer = new ResizeObserver(([entry]) => entry && setContainerHeight(entry.contentRect.height));
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const fullHeight = Math.max(containerHeight - 12, PEEK_PX);
  const visibleHeight: Record<Snap, number> = {
    peek: PEEK_PX,
    half: Math.max(PEEK_PX, Math.round(containerHeight * 0.5)),
    full: fullHeight,
  };
  const offsetFor = (s: Snap) => fullHeight - visibleHeight[s];

  useEffect(() => {
    if (!containerHeight) return;
    const controls = animate(y, offsetFor(snap), reducedMotion ? { duration: 0 } : { type: "spring", stiffness: 420, damping: 42 });
    return () => controls.stop();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [snap, containerHeight, reducedMotion]);

  const step = (direction: 1 | -1) => {
    const index = ORDER.indexOf(snap);
    onSnapChange(ORDER[Math.min(Math.max(index + direction, 0), ORDER.length - 1)]!);
  };

  return (
    // z-20 keeps the sheet above the globe's floating markers (they're HTML elements on their own layer).
    <div ref={containerRef} className="pointer-events-none absolute inset-0 z-20">
      <motion.section
        aria-label={label}
        drag="y"
        dragListener={false}
        dragControls={dragControls}
        dragConstraints={{ top: 0, bottom: offsetFor("peek") }}
        dragElastic={0.04}
        dragMomentum={false}
        onDragEnd={(_, info) => {
          // Pick the nearest height, nudged by how fast the finger was moving.
          const projected = y.get() + info.velocity.y * 0.18;
          const nearest = ORDER.reduce((best, s) =>
            Math.abs(offsetFor(s) - projected) < Math.abs(offsetFor(best) - projected) ? s : best,
          );
          if (nearest === snap) animate(y, offsetFor(snap), { type: "spring", stiffness: 420, damping: 42 });
          else onSnapChange(nearest);
        }}
        style={{ y, height: fullHeight }}
        className="pointer-events-auto absolute inset-x-0 bottom-0 flex flex-col overflow-hidden rounded-t-2xl border-t border-border bg-surface shadow-[0_-8px_30px_rgb(0_0_0/0.35)]"
      >
        <div
          onPointerDown={(e) => dragControls.start(e)}
          className="shrink-0 cursor-grab touch-none select-none px-4 pb-2 pt-1.5 active:cursor-grabbing"
        >
          <button
            type="button"
            aria-label={snap === "full" ? "Collapse panel" : "Expand panel"}
            aria-expanded={snap !== "peek"}
            onClick={() => onSnapChange(snap === "full" ? "peek" : snap === "peek" ? "half" : "full")}
            onKeyDown={(e) => {
              if (e.key === "ArrowUp") {
                e.preventDefault();
                step(1);
              } else if (e.key === "ArrowDown") {
                e.preventDefault();
                step(-1);
              }
            }}
            className="mx-auto mb-1 flex h-6 w-16 items-center justify-center rounded-full"
          >
            <span className="h-1.5 w-10 rounded-full bg-muted/40" />
          </button>
          {peek}
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">{children}</div>
      </motion.section>
    </div>
  );
}
