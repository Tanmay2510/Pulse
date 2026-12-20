/**
 * Pure helpers for the DLQ tool (tested): reading the command line and describing a dead letter.
 * A dead letter is a message a consumer gave up on after 3 tries; it keeps the original message
 * and the reason, so a human can see what went wrong (and fix and re-send it).
 */

export interface DlqArgs {
  show: string | null;
  limit: number;
  help: boolean;
}

export function parseArgs(argv: string[]): DlqArgs {
  const args: DlqArgs = { show: null, limit: 5, help: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === "--help" || a === "-h") args.help = true;
    else if (a === "--show") args.show = argv[++i] ?? null;
    else if (a === "--limit") {
      const n = Number(argv[++i]);
      if (!Number.isInteger(n) || n < 1 || n > 100) throw new Error("--limit must be a whole number from 1 to 100");
      args.limit = n;
    } else throw new Error(`Unknown option: ${a}`);
  }
  if (args.show !== null && !args.show.endsWith(".dlq")) args.show = `${args.show}.dlq`; // "alerts.created" works too
  return args;
}

/** Messages waiting in a topic = sum over partitions of (newest offset − oldest offset). */
export function countMessages(offsets: Array<{ low: string; high: string }>): number {
  return offsets.reduce((sum, p) => sum + Math.max(0, Number(p.high) - Number(p.low)), 0);
}

export interface DeadLetter {
  reason: string;
  error: string;
  attempts: number;
  groupId: string;
  failedAt: string;
  original: { topic: string; partition: number; offset: string; key: string | null; value: string | null };
}

/** A few readable lines about one dead letter. Anything unreadable is shown as-is, never thrown. */
export function describeDeadLetter(raw: string | null, max = 300): string {
  if (!raw) return "(empty message)";
  let d: Partial<DeadLetter>;
  try {
    d = JSON.parse(raw) as Partial<DeadLetter>;
  } catch {
    return `(not JSON) ${raw.slice(0, max)}`;
  }
  let type = "";
  try {
    type = (JSON.parse(d.original?.value ?? "") as { type?: string }).type ?? "";
  } catch {
    /* the original wasn't JSON: that's often WHY it failed */
  }
  const value = d.original?.value ?? "";
  return [
    `${d.failedAt ?? "?"}  ${d.reason ?? "?"} after ${d.attempts ?? "?"} tries, in group "${d.groupId ?? "?"}"`,
    `  error:    ${d.error ?? "?"}`,
    `  original: ${d.original?.topic ?? "?"} partition ${d.original?.partition ?? "?"} offset ${d.original?.offset ?? "?"} key ${d.original?.key ?? "(none)"}${type ? ` type ${type}` : ""}`,
    `  value:    ${value.length > max ? `${value.slice(0, max)}…` : value}`,
  ].join("\n");
}
