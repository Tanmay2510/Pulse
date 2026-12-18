/**
 * REPLAYER (F4): replays a famous earthquake sequence onto the live globe.
 *
 *   npm run replay -- --list                                 show the scenarios
 *   npm run replay -- --scenario noto-2024                   replay at 600× speed
 *   npm run replay -- --scenario noto-2024 --speed 3000      faster
 *   npm run replay -- --scenario turkey-2023 --dry-run       show the timetable, send nothing
 *   npm run replay -- --clear                                remove all replayed quakes
 *
 * It asks the USGS archive for the real quakes, moves their times to "now", and puts them on the
 * same Kafka topic ingest-service uses. Nothing else needs to change: event-service files them,
 * and the globe shows them live. A Kafka producer can be any program, not only a service.
 */
import { setTimeout as sleep } from "node:timers/promises";
import { parseArgs } from "node:util";
import { z } from "zod";
import {
  EVENT_TYPES,
  TOPICS,
  createKafka,
  createLogger,
  createProducer,
  loadConfig,
  makeEnvelope,
} from "@earth-pulse/common";
import { SCENARIOS } from "./scenarios";
import { fdsnQueryUrl, formatDuration, planReplay } from "./plan";

const HELP = `
Replay a famous earthquake sequence onto the Earth Pulse globe.

  npm run replay -- --list
  npm run replay -- --scenario <name> [--speed 600] [--dry-run]
  npm run replay -- --clear

  --scenario, -s   which sequence (see --list)
  --speed          how much faster than real life (default 600: ten hours per minute)
  --dry-run        print the timetable without sending anything
  --clear          delete every replayed quake (they also expire by themselves after 24 hours)
`;

const { values } = parseArgs({
  options: {
    scenario: { type: "string", short: "s" },
    speed: { type: "string", default: "600" },
    "dry-run": { type: "boolean", default: false },
    list: { type: "boolean", default: false },
    clear: { type: "boolean", default: false },
    help: { type: "boolean", short: "h", default: false },
  },
});

const utc = (iso: string) => `${iso.slice(0, 16).replace("T", " ")} UTC`;

async function main() {
  if (values.help) return console.log(HELP);

  if (values.list) {
    console.log("\nScenarios:\n");
    for (const s of Object.values(SCENARIOS)) {
      console.log(`  ${s.name.padEnd(13)} ${s.title}`);
      console.log(`  ${"".padEnd(13)} ${s.description}`);
      console.log(`  ${"".padEnd(13)} M${s.minMagnitude}+ within ${s.radiusKm} km, ${utc(s.start)} → ${utc(s.end)}\n`);
    }
    return;
  }

  const config = loadConfig({ EVENT_URL: z.url().default("http://localhost:4004") });

  if (values.clear) {
    // An internal endpoint: only callers with the shared internal token may use it.
    const res = await fetch(`${config.EVENT_URL}/internal/replays`, {
      method: "DELETE",
      headers: { "x-internal-token": config.INTERNAL_TOKEN },
    });
    if (!res.ok) throw new Error(`event-service answered HTTP ${res.status}. Is \`npm run dev\` running?`);
    const { deleted } = (await res.json()) as { deleted: number };
    console.log(`Removed ${deleted} replayed quake(s). Reload the website to see them gone.`);
    return;
  }

  const scenario = values.scenario ? SCENARIOS[values.scenario] : undefined;
  if (!scenario) {
    console.error(values.scenario ? `Unknown scenario "${values.scenario}".` : "Please choose a scenario.");
    console.error(`Available: ${Object.keys(SCENARIOS).join(", ")} (see --list)`);
    process.exitCode = 1;
    return;
  }
  const speed = Number(values.speed);
  if (!Number.isFinite(speed) || speed < 1 || speed > 100_000) {
    console.error("--speed must be a number from 1 to 100000");
    process.exitCode = 1;
    return;
  }

  // 1. Ask the USGS archive for the real quakes.
  console.log(`\n${scenario.title}\nAsking the USGS archive…`);
  const res = await fetch(fdsnQueryUrl(scenario), {
    signal: AbortSignal.timeout(30_000),
    headers: { "user-agent": "earth-pulse-learning-project" },
  });
  if (!res.ok) throw new Error(`USGS answered HTTP ${res.status}`);
  const body = (await res.json()) as { features?: unknown[] };

  // 2. Plan the timetable, starting 2 seconds from now.
  const plan = planReplay(body.features ?? [], scenario, { speed, startAt: Date.now() + 2000 });
  if (plan.items.length === 0) {
    console.log("USGS returned no quakes for this scenario. Nothing to replay.");
    return;
  }
  const biggest = plan.items.reduce((a, b) => ((b.event.magnitude ?? 0) > (a.event.magnitude ?? 0) ? b : a));
  console.log(
    `${plan.items.length} quakes (biggest M${biggest.event.magnitude}) spread over ${formatDuration(plan.originalSpanMs)} of real time.`,
  );
  console.log(`At ${speed}× speed the replay takes ${formatDuration(plan.durationMs)}.\n`);

  if (values["dry-run"]) {
    console.log("Dry run: nothing will be sent. The first quakes would be:\n");
    for (const item of plan.items.slice(0, 10)) {
      const at = formatDuration(item.sendAt - plan.items[0]!.sendAt).padStart(9);
      console.log(`  +${at}  M${(item.event.magnitude ?? 0).toFixed(1)}  ${item.event.details.place ?? item.event.title}  (originally ${utc(item.event.replay!.originalTime)})`);
    }
    if (plan.items.length > 10) console.log(`  … and ${plan.items.length - 10} more`);
    return;
  }

  // 3. Send each quake to Kafka at its moment. Ctrl+C stops cleanly.
  const logger = createLogger("replayer", "warn");
  const producer = await createProducer(createKafka({ clientId: "replayer", brokers: config.KAFKA_BROKERS, logger }));
  const stop = new AbortController();
  process.once("SIGINT", () => stop.abort());

  let sent = 0;
  try {
    for (const item of plan.items) {
      const wait = item.sendAt - Date.now();
      if (wait > 0) await sleep(wait, undefined, { signal: stop.signal });
      await producer.publish(TOPICS.geoEventsRaw, {
        key: item.event.id,
        value: makeEnvelope(EVENT_TYPES.geoEventUpserted, "replayer", item.event),
      });
      sent++;
      console.log(
        `[${String(sent).padStart(3)}/${plan.items.length}] M${(item.event.magnitude ?? 0).toFixed(1)}  ${item.event.details.place ?? item.event.title}  (originally ${utc(item.event.replay!.originalTime)})`,
      );
    }
    console.log(`\nDone: ${sent} quakes replayed. They expire by themselves after 24 hours, or run --clear.`);
  } catch (error) {
    if (!stop.signal.aborted) throw error;
    console.log(`\nStopped after ${sent} of ${plan.items.length} quakes.`);
  } finally {
    await producer.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`Replay failed: ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
