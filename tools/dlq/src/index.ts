/**
 * DLQ INSPECTOR (F13):   npm run dlq                       how many messages each dead-letter topic holds
 *                        npm run dlq -- --show alerts.created [--limit 5]   the latest ones, and why they failed
 * Read-only: it never deletes or re-sends anything. It reads with a throwaway consumer group and
 * removes that group afterwards.
 */
import { randomUUID } from "node:crypto";
import { z } from "zod";
import { createKafka, createLogger, loadConfig } from "@earth-pulse/common";
import { countMessages, describeDeadLetter, parseArgs } from "./inspect";

const config = loadConfig({ DLQ_TIMEOUT_SECONDS: z.coerce.number().int().min(2).max(120).default(15) });
const logger = createLogger("dlq", "warn");

const HELP = `Look inside Earth Pulse's dead-letter topics (messages that failed 3 times).
  npm run dlq                                  list every .dlq topic and how many messages it holds
  npm run dlq -- --show alerts.created         show the latest 5 failed messages of alerts.created.dlq
  npm run dlq -- --show geo.events.raw --limit 20`;

async function main() {
  let args;
  try {
    args = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`${(error as Error).message}\n\n${HELP}`);
    process.exit(1);
  }
  if (args.help) return console.log(HELP);

  const kafka = createKafka({ clientId: "dlq-inspector", brokers: config.KAFKA_BROKERS, logger });
  const admin = kafka.admin();
  await admin.connect();
  try {
    const dlqTopics = (await admin.listTopics()).filter((t) => t.endsWith(".dlq")).sort();
    if (!args.show) {
      console.log("Dead-letter topics (messages that failed 3 times):\n");
      for (const topic of dlqTopics) {
        const n = countMessages(await admin.fetchTopicOffsets(topic));
        console.log(`  ${n === 0 ? "✓" : "!"} ${topic.padEnd(26)} ${n} message${n === 1 ? "" : "s"}`);
      }
      console.log("\nShow one:  npm run dlq -- --show <topic>");
      return;
    }
    if (!dlqTopics.includes(args.show)) {
      console.error(`No topic called ${args.show}. Dead-letter topics: ${dlqTopics.join(", ")}`);
      process.exitCode = 1;
      return;
    }
    const offsets = await admin.fetchTopicOffsets(args.show);
    const total = countMessages(offsets);
    console.log(`${args.show}: ${total} message${total === 1 ? "" : "s"}${total ? `, showing the latest ${Math.min(args.limit, total)}` : ""}\n`);
    if (!total) return;

    // Read everything (dead-letter topics are small), then keep the newest.
    const groupId = `dlq-inspector-${randomUUID()}`;
    const consumer = kafka.consumer({ groupId });
    const seen: Array<{ time: number; text: string }> = [];
    const left = new Map(offsets.filter((p) => Number(p.high) > Number(p.low)).map((p) => [p.partition, Number(p.high)]));
    await consumer.connect();
    await consumer.subscribe({ topic: args.show, fromBeginning: true });
    await new Promise<void>((resolve) => {
      const timer = setTimeout(resolve, config.DLQ_TIMEOUT_SECONDS * 1000); // never hang forever
      void consumer.run({
        eachMessage: async ({ partition, message }) => {
          seen.push({ time: Number(message.timestamp), text: describeDeadLetter(message.value?.toString() ?? null) });
          if (Number(message.offset) + 1 >= (left.get(partition) ?? 0)) left.delete(partition);
          if (left.size === 0) {
            clearTimeout(timer);
            resolve();
          }
        },
      });
    });
    await consumer.disconnect();
    await admin.deleteGroups([groupId]).catch(() => undefined);
    for (const m of seen.sort((a, b) => b.time - a.time).slice(0, args.limit)) console.log(`${m.text}\n`);
  } finally {
    await admin.disconnect();
  }
}

main().catch((error: unknown) => {
  console.error(`DLQ inspector failed: ${(error as Error).message}. Is Kafka running (npm run infra:up)?`);
  process.exit(1);
});
