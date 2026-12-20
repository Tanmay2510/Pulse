import { tool } from "@langchain/core/tools";
import { interrupt } from "@langchain/langgraph";
import { ToolMessage, type AIMessage, type BaseMessage } from "@langchain/core/messages";
import type { ToolCall } from "@langchain/core/messages/tool";
import { z } from "zod";
import { haversineKm } from "@earth-pulse/common";

/**
 * HUMAN-IN-THE-LOOP APPROVALS (F10).
 *
 * Most tools only READ things, so the agent may run them freely. `add_watched_place` CHANGES
 * something (it adds a place to the user's list), so it never runs straight away:
 *
 *   research ──asks for add_watched_place──► approval ──interrupt()──► (paused, saved, waiting)
 *                                                                          │
 *        the person clicks Approve or Deny ── Command({ resume }) ─────────┘
 *                                                 │
 *                       allow: add the place  ◄───┴───►  deny: tell the agent "declined"
 *
 * This file holds the plain rules (no LangGraph details), so they're easy to test.
 */

export const ADD_PLACE = "add_watched_place";

/**
 * At most this many questions per run (a briefing, or one chat message): the agent mustn't nag.
 * Extra requests are answered "not asked".
 */
export const MAX_APPROVALS_PER_RUN = 1;

export const addPlaceSchema = z.object({
  name: z.string().trim().min(1).max(60).describe('a short name, e.g. "Aftershocks: Noto"'),
  lat: z.number().min(-90).max(90).describe("latitude of the centre"),
  lon: z.number().min(-180).max(180).describe("longitude of the centre"),
  radius_km: z.number().min(10).max(1000).default(100).describe("circle radius in km"),
});
export type AddPlaceInput = z.infer<typeof addPlaceSchema>;

/**
 * The tool the MODEL sees (name, description, input shape). Its code is never run directly:
 * the graph sends every call to the `approval` node, which asks the human first.
 */
export const addWatchedPlaceTool = tool(
  async () => {
    throw new Error(`${ADD_PLACE} needs a human's approval and is run by the approval step`);
  },
  {
    name: ADD_PLACE,
    description:
      "SUGGEST adding a new watched place (a circle the user gets alerts for). Nothing changes unless the user approves; you will be told their answer.",
    schema: addPlaceSchema,
  },
);

/** What the graph pauses with (the interrupt's value), and what the person is shown. */
export interface ApprovalRequest {
  toolCallId: string;
  name: typeof ADD_PLACE;
  input: AddPlaceInput;
  description: string;
}

export type Decision = "allow" | "deny";

/** What the person's answer resumes the graph with: `new Command({ resume: { decision } })`. */
export interface ApprovalAnswer {
  decision: Decision;
}

/** What happened, kept in the graph state (and used for the report). */
export interface ApprovalOutcome {
  toolCallId: string;
  input: AddPlaceInput;
  decision: Decision;
  /** On allow: the new place. */
  placeId?: string;
  /** On allow, if adding failed. */
  error?: string;
  /** F11: which chat message (turn) it belongs to. Briefings have one run, so no turn. */
  turn?: number;
}

const coord = (value: number, pos: string, neg: string) => `${Math.abs(value).toFixed(2)}° ${value >= 0 ? pos : neg}`;

/** The aftershock circle we suggest around a big quake's centre. */
export const AFTERSHOCK_RADIUS_KM = 100;
/** The aftershock circle must reach at least this far outside the place's circle to be worth asking. */
export const SUGGEST_MARGIN_KM = 25;

/** "[Replay] M 7.5 - 2024 Noto Peninsula, Japan Earthquake" → "Noto Peninsula". */
export function areaName(title: string): string {
  const area = title
    .replace(/^\[[^\]]*\]\s*/, "") // [Replay]
    .replace(/^M\s*[\d.]+\s*-\s*/i, "") // M 7.5 -
    .replace(/^\d+\s*km\s+[NSEW]{1,3}\s+of\s+/i, "") // 42 km NE of
    .replace(/^(19|20)\d{2}\s+/, "") // 2024
    .replace(/\s+earthquake$/i, "")
    .split(",")[0]!
    .trim();
  return area || "the epicentre";
}

/**
 * WHEN is a suggestion useful? Worked out in CODE (a small model can't judge distances well):
 * the biggest event is a quake of M6+, and a 100 km circle around its centre would reach clearly
 * OUTSIDE the place's own circle (otherwise the place already covers the aftershocks, and asking is
 * noise; e.g. a place that IS the aftershock zone must not be asked to add itself again).
 */
export function suggestionFor(task: {
  place: { radiusKm: number };
  alerts: Array<{ title: string; category: string; magnitude?: number; distanceKm: number; lat?: number; lon?: number }>;
  /** All the person's places: no suggestion if one of them already covers the zone. */
  watched?: Array<{ lat: number; lon: number; radiusKm: number }>;
}): AddPlaceInput | null {
  const biggest = [...task.alerts].sort((a, b) => (b.magnitude ?? -1) - (a.magnitude ?? -1))[0];
  if (!biggest || biggest.category !== "earthquakes" || (biggest.magnitude ?? 0) < 6) return null;
  if (biggest.lat === undefined || biggest.lon === undefined) return null;
  if (biggest.distanceKm + AFTERSHOCK_RADIUS_KM < task.place.radiusKm + SUGGEST_MARGIN_KM) return null; // (nearly) covered
  const centre = { lat: biggest.lat, lon: biggest.lon };
  const coveredByAnother = (task.watched ?? []).some(
    (w) => haversineKm(centre, { lat: w.lat, lon: w.lon }) + AFTERSHOCK_RADIUS_KM < w.radiusKm + SUGGEST_MARGIN_KM,
  );
  if (coveredByAnother) return null; // e.g. they approved this zone earlier, for another place
  return {
    name: `Aftershocks: ${areaName(biggest.title)}`.slice(0, 60),
    lat: Math.round(biggest.lat * 100) / 100,
    lon: Math.round(biggest.lon * 100) / 100,
    radius_km: AFTERSHOCK_RADIUS_KM,
  };
}

/** Did the agent already suggest a place in this run (answered or not)? */
export function alreadySuggested(messages: BaseMessage[]): boolean {
  return messages.some((m) => isAi(m) && (m.tool_calls ?? []).some((c) => c.name === ADD_PLACE));
}

/** One clear sentence: exactly what will happen if the person clicks Approve. */
export function describeAddPlace(input: AddPlaceInput): string {
  return `Add "${input.name}" to My Places: a ${Math.round(input.radius_km)} km circle around ${coord(input.lat, "N", "S")}, ${coord(input.lon, "E", "W")}. You'd get alerts for events inside it, like any place you add yourself. You can remove it any time.`;
}

const isAi = (m: BaseMessage): m is AIMessage => m.getType() === "ai";
const isTool = (m: BaseMessage): m is ToolMessage => m.getType() === "tool";

/** What the approval step needs from a graph's state (briefing or chat). */
interface ApprovalState {
  messages: BaseMessage[];
  approvals: ApprovalOutcome[];
  toolRounds: number;
  /** F11: the chat's current message number (the limit is per message). */
  turn?: number;
}

/**
 * F10: the human-in-the-loop step, shared by the briefing graph and the chat graph (F11).
 * Handles ONE add_watched_place call per visit.
 *
 * `interrupt()` stops the graph right here. LangGraph has already saved the state, so the run can
 * wait for minutes or days (and survive restarts) using no computer power at all. When the person
 * answers, the graph is resumed with `new Command({ resume: { decision } })`: this node runs again
 * from the top, and this time `interrupt()` RETURNS their answer instead of stopping.
 *
 * Because the node re-runs on resume, nothing before `interrupt()` may change anything. And only one
 * question per visit: with two, the first one's action would run again when the second is answered.
 */
export function makeApprovalNode(deps: { addWatchedPlace(input: AddPlaceInput, requestId: string): Promise<{ id: string; name: string }> }) {
  return async function approval(state: ApprovalState) {
    const call = pendingApprovalCalls(state.messages)[0];
    if (!call?.id) return {};
    const turn = state.turn;
    const answerAgent = (content: string, outcome?: ApprovalOutcome) => ({
      messages: [new ToolMessage({ content, tool_call_id: call.id!, name: ADD_PLACE })],
      ...(outcome ? { approvals: [{ ...outcome, ...(turn === undefined ? {} : { turn }) }] } : {}),
      toolRounds: state.toolRounds + 1, // counts toward the cap, so a model can't loop on it
    });

    const parsed = addPlaceSchema.safeParse(call.args);
    if (!parsed.success) return answerAgent(`Error: invalid input for ${ADD_PLACE}: ${z.prettifyError(parsed.error)}`);
    if (state.approvals.filter((a) => a.turn === turn).length >= MAX_APPROVALS_PER_RUN) {
      return answerAgent("Not asked: only one suggestion at a time, and it was already answered. Carry on without it.");
    }

    const input = parsed.data;
    const request: ApprovalRequest = { toolCallId: call.id, name: ADD_PLACE, input, description: describeAddPlace(input) };
    const answer = interrupt<ApprovalRequest, ApprovalAnswer>(request); // ⏸ pauses here until a human answers

    if (answer?.decision !== "allow") {
      const outcome: ApprovalOutcome = { toolCallId: call.id, input, decision: "deny" };
      return answerAgent(outcomeText(outcome, input.name), outcome);
    }
    let outcome: ApprovalOutcome;
    try {
      const place = await deps.addWatchedPlace(input, call.id); // idempotent: safe if this node re-runs
      outcome = { toolCallId: call.id, input, decision: "allow", placeId: place.id };
    } catch (error) {
      outcome = { toolCallId: call.id, input, decision: "allow", error: (error as Error).message.slice(0, 200) };
    }
    return answerAgent(outcomeText(outcome, input.name), outcome);
  };
}

/**
 * The add_watched_place calls in the model's LATEST turn that have no answer yet.
 * (Every tool call needs an answer before the model speaks again: a ToolMessage with its id.)
 */
export function pendingApprovalCalls(messages: BaseMessage[]): ToolCall[] {
  let i = messages.length - 1;
  while (i >= 0 && !isAi(messages[i]!)) i--;
  if (i < 0) return [];
  const answered = new Set(messages.slice(i + 1).filter(isTool).map((m) => m.tool_call_id));
  return ((messages[i] as AIMessage).tool_calls ?? []).filter((c) => c.name === ADD_PLACE && c.id && !answered.has(c.id));
}

/** What the agent is told after the person answered (a small model needs it spelled out). */
export function outcomeText(outcome: ApprovalOutcome, placeName: string): string {
  if (outcome.decision === "deny") return "The user declined. Nothing was added. Do not suggest it again; carry on with the briefing.";
  if (outcome.error) return `The user approved, but adding the place failed (${outcome.error}). Carry on with the briefing.`;
  return `The user approved. "${placeName}" (${Math.round(outcome.input.radius_km)} km) is now one of their watched places. Carry on with the briefing.`;
}

/** The "Suggested action" section of the report, written by code (always true to what happened). */
export function approvalsSection(outcomes: ApprovalOutcome[]): string {
  if (!outcomes.length) return "";
  const lines = outcomes.map((o) => {
    const what = `watching **${o.input.name}** (${Math.round(o.input.radius_km)} km around ${coord(o.input.lat, "N", "S")}, ${coord(o.input.lon, "E", "W")})`;
    if (o.decision === "deny") return `- The analyst suggested ${what}. You declined, so nothing was changed.`;
    if (o.error) return `- The analyst suggested ${what}. You approved, but adding it failed: ${o.error}. You can add it yourself in My Places.`;
    return `- The analyst suggested ${what}. You approved, and it's now in [My Places](/places).`;
  });
  return `## Suggested action\n${lines.join("\n")}`;
}
