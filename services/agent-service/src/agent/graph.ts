import { Annotation, END, MessagesAnnotation, START, StateGraph, interrupt, type BaseCheckpointSaver } from "@langchain/langgraph";
import { ToolNode } from "@langchain/langgraph/prebuilt";
import { AIMessage, HumanMessage, SystemMessage, ToolMessage, type BaseMessage } from "@langchain/core/messages";
import { z } from "zod";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { clip } from "./summaries";
import { combineVerdicts, parseGraderReply, ruleCheck, type Verdict } from "./rubric";
import { createTools, type ToolDeps } from "./tools";
import {
  ADD_PLACE,
  MAX_APPROVALS_PER_RUN,
  addPlaceSchema,
  addWatchedPlaceTool,
  alreadySuggested,
  describeAddPlace,
  outcomeText,
  pendingApprovalCalls,
  suggestionFor,
  type ApprovalAnswer,
  type ApprovalOutcome,
  type ApprovalRequest,
} from "./approvals";

/**
 * THE BRIEFING AGENT, as a LangGraph graph (a flowchart the agent walks through):
 *
 *   START → research ⇄ tools → gather → write → check ──pass──► END
 *              ▲  │              │  ▲   ▲         │
 *              │  ▼              ▼  │   └──fail───┘ (at most one rewrite)
 *            approval ◄──────────┘──┘  (F10: asks a human first, by pausing with interrupt())
 *
 *   research  the model reads the alerts and decides which tools to call (or that it's done)
 *   tools     we run the READ-ONLY tools it asked for, and keep their answers as facts
 *   approval  a tool that CHANGES something (add_watched_place) waits here for Approve / Deny
 *   gather    safety net for small models: fetch any essential fact it forgot (history, weather…)
 *   write     the model writes the briefing from the facts only
 *   check     rules + the model's own review against the rubric
 *
 * After every step, LangGraph saves the whole state (the "checkpoint"), so a crash resumes here.
 */

export const MAX_TOOL_ROUNDS = 8;
export const MAX_WRITES = 2;

export interface AlertSnapshot {
  title: string;
  category: string;
  severity: string;
  magnitude?: number;
  magnitudeUnit?: string;
  distanceKm: number;
  bearing: string;
  time: string;
  url?: string;
  eventId: string;
  /** Where the event is (F10: lets the agent suggest watching the epicentre). */
  lat?: number;
  lon?: number;
}

/** What one briefing is about. */
export interface BriefingTask {
  briefingId: string;
  place: { id: string; name: string; lat: number; lon: number; radiusKm: number };
  /** Short copies of the alerts (at most 25 are kept). */
  alerts: AlertSnapshot[];
  /** How many alerts there really were (can be more than the copies kept). */
  alertCount?: number;
  /** F10: all the person's places (so we never suggest a zone they already watch). */
  watched?: Array<{ lat: number; lon: number; radiusKm: number }>;
}

const replace = <T>(_old: T, next: T) => next;

export const BriefingState = Annotation.Root({
  ...MessagesAnnotation.spec,
  task: Annotation<BriefingTask>({ reducer: replace, default: () => undefined as unknown as BriefingTask }),
  /** Short texts from every tool answer, e.g. "historical_quakes: …". */
  facts: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  /** Which tools have been run (so "gather" only fetches what's missing). */
  fetched: Annotation<string[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  toolRounds: Annotation<number>({ reducer: replace, default: () => 0 }),
  draft: Annotation<string>({ reducer: replace, default: () => "" }),
  writes: Annotation<number>({ reducer: replace, default: () => 0 }),
  verdict: Annotation<Verdict | null>({ reducer: replace, default: () => null }),
  /** F10: every approval the person answered in this run (allow or deny, and what happened). */
  approvals: Annotation<ApprovalOutcome[]>({ reducer: (a, b) => [...a, ...b], default: () => [] }),
  /** Tokens read and written by the model, added up over every step. */
  usage: Annotation<{ input: number; output: number }>({
    reducer: (a, b) => ({ input: a.input + b.input, output: a.output + b.output }),
    default: () => ({ input: 0, output: 0 }),
  }),
});
export type BriefingStateType = typeof BriefingState.State;

/** Biggest first (magnitude, then severity), so a small model leads with what matters. */
export function rankAlerts(alerts: AlertSnapshot[]): AlertSnapshot[] {
  const sev = ["info", "minor", "moderate", "severe", "extreme"];
  return [...alerts].sort((a, b) => (b.magnitude ?? -1) - (a.magnitude ?? -1) || sev.indexOf(b.severity) - sev.indexOf(a.severity));
}

/** The task in plain words, for the model: the key facts worked out in code first, then the alerts. */
export function taskText(task: BriefingTask): string {
  const p = task.place;
  const ranked = rankAlerts(task.alerts);
  const describe = (a: AlertSnapshot) =>
    `${a.title}, ${Math.round(a.distanceKm)} km ${a.bearing} of ${p.name}, at ${a.time.slice(0, 16).replace("T", " ")} UTC`;
  const biggest = ranked[0];
  const nearest = [...task.alerts].sort((a, b) => a.distanceKm - b.distanceKm)[0];
  const latest = [...task.alerts].sort((a, b) => b.time.localeCompare(a.time))[0];
  const key = biggest
    ? [
        `KEY FACTS (use these exactly):`,
        `- ${task.alertCount ?? task.alerts.length} alert${(task.alertCount ?? task.alerts.length) === 1 ? "" : "s"} near ${p.name}.`,
        `- Biggest: ${describe(biggest)}.`,
        ...(nearest && nearest !== biggest ? [`- Nearest: ${describe(nearest)}.`] : []),
        ...(latest && latest !== biggest && latest !== nearest ? [`- Latest: ${describe(latest)}.`] : []),
      ].join("\n")
    : "";
  const lines = ranked.slice(0, 8).map((a, i) => {
    const size = a.magnitude === undefined ? "" : ` (${a.category === "earthquakes" ? "M" : ""}${a.magnitude}${a.magnitudeUnit && a.category !== "earthquakes" ? ` ${a.magnitudeUnit}` : ""})`;
    return `${i + 1}. ${a.title}${size}, ${Math.round(a.distanceKm)} km ${a.bearing} of ${p.name}, ${a.time.slice(0, 16).replace("T", " ")} UTC, severity ${a.severity}${a.url ? `, ${a.url}` : ""}`;
  });
  const more = task.alerts.length > 8 ? `\n…and ${task.alerts.length - 8} smaller alerts.` : "";
  const s = suggestionFor(task);
  const suggest = s
    ? `\nSUGGESTED ACTION: aftershocks may reach beyond ${p.name}'s circle. Call add_watched_place once with name "${s.name}", lat ${s.lat}, lon ${s.lon}, radius_km ${s.radius_km}.`
    : "";
  return `Place: ${p.name} (lat ${p.lat}, lon ${p.lon}, watching ${p.radiusKm} km around).\n${key}${suggest}\nAlerts, biggest first:\n${lines.join("\n")}${more}`;
}

const usageOf = (m: AIMessage) => ({ input: m.usage_metadata?.input_tokens ?? 0, output: m.usage_metadata?.output_tokens ?? 0 });
const textOf = (m: BaseMessage) => (typeof m.content === "string" ? m.content : m.content.map((c) => ("text" in c ? c.text : "")).join(""));

const RESEARCH_PROMPT = `You are an Earth analyst. Alerts just fired near a place someone cares about.
Gather the facts needed for a short risk briefing by calling tools:
- historical_quakes (for quakes: how common are big quakes here?)
- get_weather and get_air_quality (at the place)
- search_events (other events nearby)
Call each tool you need once, with the place's coordinates.
If the task has a SUGGESTED ACTION, also call add_watched_place once with exactly those values. It only asks
the user; nothing changes unless they approve. Accept their answer.
When you have enough facts, reply with the single word DONE.`;

/**
 * The facts part of the briefing, written by CODE from the alerts (always correct):
 * what happened and how close it is. The model writes the parts that need judgement.
 */
export function factsSections(task: BriefingTask): string {
  const p = task.place;
  const ranked = rankAlerts(task.alerts);
  const biggest = ranked[0];
  if (!biggest) return "";
  const nearest = [...task.alerts].sort((a, b) => a.distanceKm - b.distanceKm)[0]!;
  const when = (a: AlertSnapshot) => `${a.time.slice(0, 16).replace("T", " ")} UTC`;
  const lines = [
    "## What happened",
    `- **${biggest.title}** at ${when(biggest)}${biggest.url ? ` ([details](${biggest.url}))` : ""}.`,
    ...((task.alertCount ?? task.alerts.length) > 1 ? [`- ${task.alertCount ?? task.alerts.length} alerts in total near ${p.name}, including the one above.`] : []),
    "",
    "## How close it is",
    `- The biggest was **${Math.round(biggest.distanceKm)} km ${biggest.bearing}** of ${p.name}.`,
    ...(nearest !== biggest ? [`- The nearest was **${Math.round(nearest.distanceKm)} km ${nearest.bearing}** (${nearest.title}).`] : []),
    `- ${p.name} is watched within ${p.radiusKm} km.`,
  ];
  return lines.join("\n");
}

function writePrompt(task: BriefingTask, missing: string[]): string {
  const quake = task.alerts.some((a) => a.category === "earthquakes");
  return `You write part of a short risk briefing in Markdown for people at ${task.place.name}.
The sections "What happened" and "How close it is" are already written for you. Write ONLY these three sections:
## How unusual this is here (use the quake history numbers from the facts; compare with today's biggest event)
## Weather and air right now (what the current conditions mean for people here)
## What you can do (3-4 short practical steps)
Use ONLY the facts given. Never invent numbers, dates, places or records.${
    quake
      ? `
For the steps, follow standard earthquake guidance: during shaking, Drop, Cover and Hold On; expect aftershocks;
check for damage and stay out of damaged buildings; near the coast, move to high ground if a tsunami warning is issued;
follow the official local agencies (for Japan: the Japan Meteorological Agency).`
      : `
For the steps, follow standard guidance for this kind of event and point people to their official local agencies.`
  }
Do not add a sources list (it is added for you).
End with this exact line: "This is not an official warning. For safety decisions, always follow your local authorities and official agencies."${
    missing.length ? `\nYour previous draft was missing: ${missing.join("; ")}. Fix all of these.` : ""
  }`;
}

const GRADER_PROMPT = `You are a fact checker. Compare the BRIEFING with the FACTS.
List every claim in the BRIEFING that the FACTS do not support: wrong or invented distances, magnitudes, counts,
dates, records ("the largest ever…") or contradictions. Do not judge style.
Reply with ONLY JSON: {"pass": true, "missing": []} if everything is supported, otherwise
{"pass": false, "missing": ["unsupported: <the claim>"]}.`;

export function buildBriefingGraph(options: { model: BaseChatModel; deps: ToolDeps; checkpointer?: BaseCheckpointSaver }) {
  const { model, deps } = options;
  const tools = createTools(deps);
  const toolNode = new ToolNode(tools); // read-only tools only: add_watched_place is NOT in here
  const modelWithTools = model.bindTools!([...tools, addWatchedPlaceTool]); // …but the model may ask for it

  async function research(state: BriefingStateType) {
    const reply = (await modelWithTools.invoke([new SystemMessage(RESEARCH_PROMPT), ...state.messages])) as AIMessage;
    return { messages: [reply], usage: usageOf(reply) };
  }

  async function runTools(state: BriefingStateType) {
    // Run only the read-only calls; add_watched_place calls are left for the approval step.
    const asked = (state.messages.at(-1) as AIMessage).tool_calls ?? [];
    const readOnly = asked.filter((c) => c.name !== ADD_PLACE);
    const { messages } = (await toolNode.invoke({ messages: [new AIMessage({ content: "", tool_calls: readOnly })] })) as { messages: BaseMessage[] };
    const names = messages.map((m) => (m as { name?: string }).name ?? "tool");
    return {
      messages,
      facts: messages.map((m, i) => `${names[i]}: ${clip(textOf(m))}`),
      fetched: names,
      toolRounds: state.toolRounds + 1,
    };
  }

  /**
   * F10: the human-in-the-loop step. Handles ONE add_watched_place call per visit.
   *
   * `interrupt()` stops the graph right here. LangGraph has already saved the state, so the run can
   * wait for minutes or days (and survive restarts) using no computer power at all. When the person
   * answers, the graph is resumed with `new Command({ resume: { decision } })`: this node runs again
   * from the top, and this time `interrupt()` RETURNS their answer instead of stopping.
   *
   * Because the node re-runs on resume, nothing before `interrupt()` may change anything. And only one
   * question per visit: with two, the first one's action would run again when the second is answered.
   */
  async function approval(state: BriefingStateType) {
    const call = pendingApprovalCalls(state.messages)[0];
    if (!call?.id) return {};
    const answerAgent = (content: string, outcome?: ApprovalOutcome) => ({
      messages: [new ToolMessage({ content, tool_call_id: call.id!, name: ADD_PLACE })],
      ...(outcome ? { approvals: [outcome] } : {}),
      toolRounds: state.toolRounds + 1, // counts toward the cap, so a model can't loop on it
    });

    const parsed = addPlaceSchema.safeParse(call.args);
    if (!parsed.success) return answerAgent(`Error: invalid input for ${ADD_PLACE}: ${z.prettifyError(parsed.error)}`);
    if (state.approvals.length >= MAX_APPROVALS_PER_RUN) {
      return answerAgent("Not asked: only one suggestion per briefing, and it was already answered. Carry on without it.");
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
  }

  /** Small models often forget a tool. Fetch the essentials ourselves, so the briefing has real numbers. */
  async function gather(state: BriefingStateType) {
    const { place, alerts } = state.task;
    const at = { lat: place.lat, lon: place.lon };
    const facts: string[] = [];
    const fetched: string[] = [];
    const want = async (name: string, run: () => Promise<string>) => {
      if (state.fetched.includes(name)) return;
      try {
        facts.push(`${name}: ${clip(await run())}`);
        fetched.push(name);
      } catch (error) {
        facts.push(`${name}: (not available: ${(error as Error).message})`);
      }
    };
    if (alerts.some((a) => a.category === "earthquakes")) {
      await want("historical_quakes", () => deps.historicalQuakes({ ...at, radiusKm: 200, years: 30, minMagnitude: 5 }));
    }
    await want("get_weather", () => deps.getWeather(at));
    await want("get_air_quality", () => deps.getAirQuality(at));

    // F10 safety net: a useful suggestion the model forgot to make. We make the same tool call it
    // should have made, marked as ours (name "safety-net"), and the approval step asks the person.
    const suggestion = suggestionFor(state.task);
    if (suggestion && !alreadySuggested(state.messages)) {
      const call = { name: ADD_PLACE, args: suggestion, id: `safety-net-${state.task.briefingId}`, type: "tool_call" as const };
      return { facts, fetched, messages: [new AIMessage({ content: "", name: SAFETY_NET, tool_calls: [call] })] };
    }
    return { facts, fetched };
  }

  async function write(state: BriefingStateType) {
    const factsText = state.facts.length ? state.facts.join("\n\n") : "(no extra facts)";
    const reply = (await model.invoke([
      new SystemMessage(writePrompt(state.task, state.verdict?.missing ?? [])),
      new HumanMessage(`${taskText(state.task)}\n\nFacts:\n${factsText}`),
    ])) as AIMessage;
    // The facts sections come from code; the model's sections follow them.
    const draft = `${factsSections(state.task)}\n\n${textOf(reply).trim()}`;
    return { draft, writes: state.writes + 1, usage: usageOf(reply) };
  }

  async function check(state: BriefingStateType) {
    const rules = ruleCheck(state.draft, {
      placeName: state.task.place.name,
      hasHistory: state.fetched.includes("historical_quakes"),
      hasWeather: state.fetched.includes("get_weather") || state.fetched.includes("get_air_quality"),
    });
    let graded: Verdict | null = null;
    let usage = { input: 0, output: 0 };
    try {
      const facts = `${taskText(state.task)}\n\n${state.facts.join("\n\n")}`;
      const reply = (await model.invoke([new SystemMessage(GRADER_PROMPT), new HumanMessage(`FACTS:\n${facts}\n\nBRIEFING:\n${state.draft}`)])) as AIMessage;
      graded = parseGraderReply(textOf(reply));
      usage = usageOf(reply);
    } catch {
      graded = null; // the rules alone decide
    }
    return { verdict: combineVerdicts(rules, graded), usage };
  }

  const graph = new StateGraph(BriefingState)
    .addNode("research", research)
    .addNode("tools", runTools)
    .addNode("approval", approval)
    .addNode("gather", gather)
    .addNode("write", write)
    .addNode("check", check)
    .addEdge(START, "research")
    .addConditionalEdges("research", (state) => routeAfterResearch(state), ["tools", "approval", "gather"])
    .addConditionalEdges("tools", (state) => routeAfterTools(state), ["approval", "research"])
    .addConditionalEdges("approval", (state) => routeAfterApproval(state), ["approval", "research", "write"])
    .addConditionalEdges("gather", (state) => (pendingApprovalCalls(state.messages).length > 0 ? "approval" : "write"), ["approval", "write"])
    .addEdge("write", "check")
    .addConditionalEdges("check", (state) => routeAfterCheck(state), ["write", END]);

  return graph.compile({ checkpointer: options.checkpointer });
}

/**
 * Keep researching while the model asks for tools (up to the cap); otherwise move on.
 * Read-only tools go to `tools`; a call that only suggests a change goes straight to `approval`.
 */
export function routeAfterResearch(state: Pick<BriefingStateType, "messages" | "toolRounds">): "tools" | "approval" | "gather" {
  const calls = (state.messages.at(-1) as AIMessage | undefined)?.tool_calls ?? [];
  if (calls.length === 0 || state.toolRounds >= MAX_TOOL_ROUNDS) return "gather";
  return calls.some((c) => c.name !== ADD_PLACE) ? "tools" : "approval";
}

/** The name on a suggestion made by the safety net (in `gather`) rather than by the model. */
export const SAFETY_NET = "safety-net";

/**
 * After an approval: another question pending? Ask it. Otherwise back to the model with the answer;
 * but if the safety net made the suggestion, research is already over, so go on to writing.
 */
export function routeAfterApproval(state: Pick<BriefingStateType, "messages">): "approval" | "research" | "write" {
  if (pendingApprovalCalls(state.messages).length > 0) return "approval";
  const asker = [...state.messages].reverse().find((m) => m.getType() === "ai");
  return asker?.name === SAFETY_NET ? "write" : "research";
}

/** After the read-only tools: any suggestion still unanswered? Ask about it next. */
export function routeAfterTools(state: Pick<BriefingStateType, "messages">): "approval" | "research" {
  return pendingApprovalCalls(state.messages).length > 0 ? "approval" : "research";
}

/** Done if the check passed, or after the one allowed rewrite. */
export function routeAfterCheck(state: Pick<BriefingStateType, "verdict" | "writes">): "write" | typeof END {
  return state.verdict?.pass || state.writes >= MAX_WRITES ? END : "write";
}

/** The first input for a new briefing. */
export function startInput(task: BriefingTask) {
  return { task, messages: [new HumanMessage(taskText(task))] };
}

/**
 * What to show the user while the agent works ("Checking quake history…"), from one streamed
 * update: { nodeName: whatThatNodeReturned }.
 */
export function progressLabels(update: Record<string, unknown>): string[] {
  const labels: string[] = [];
  const TOOL_LABELS: Record<string, string> = {
    search_events: "Looking at other events nearby…",
    get_event: "Reading the event details…",
    historical_quakes: "Checking quake history…",
    get_weather: "Checking the weather…",
    get_air_quality: "Checking air quality…",
    get_user_places: "Looking up your places…",
    [ADD_PLACE]: "Suggesting a place to watch (it will ask you first)…",
  };
  for (const [node, value] of Object.entries(update)) {
    const v = (value ?? {}) as { messages?: AIMessage[]; fetched?: string[]; verdict?: Verdict; approvals?: ApprovalOutcome[] };
    if (node === "research") {
      const calls = v.messages?.at(-1)?.tool_calls ?? [];
      if (calls.length) labels.push(...calls.map((c) => TOOL_LABELS[c.name] ?? `Using ${c.name}…`));
      else labels.push("Done researching");
    } else if (node === "approval") {
      for (const o of v.approvals ?? []) {
        labels.push(o.decision === "deny" ? "You declined the suggestion; carrying on" : o.error ? "Adding the place failed; carrying on" : "You approved: the place was added");
      }
    } else if (node === "gather") {
      labels.push(...(v.fetched ?? []).map((n) => TOOL_LABELS[n] ?? `Using ${n}…`));
      // The safety net made a suggestion: the next step is the question, not the writing.
      const suggests = (v.messages ?? []).some((m) => (m.tool_calls ?? []).some((c) => c.name === ADD_PLACE));
      labels.push(suggests ? TOOL_LABELS[ADD_PLACE]! : "Writing the briefing…");
    } else if (node === "write") {
      const writes = (value as { writes?: number })?.writes ?? 1;
      labels.push(writes > 1 ? "Rewrote it with fixes; checking again…" : "Checking the briefing…");
    } else if (node === "check") {
      labels.push(v.verdict?.pass ? "Briefing checked ✓" : "The check found things to fix");
    }
  }
  return [...new Set(labels)];
}
