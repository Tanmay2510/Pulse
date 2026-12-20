import { describe, expect, it } from "vitest";
import { countMessages, describeDeadLetter, parseArgs } from "../src/inspect";

describe("DLQ inspector (F13)", () => {
  it("reads the command line", () => {
    expect(parseArgs([])).toEqual({ show: null, limit: 5, help: false });
    expect(parseArgs(["--show", "alerts.created", "--limit", "20"])).toEqual({ show: "alerts.created.dlq", limit: 20, help: false });
    expect(parseArgs(["--show", "geo.events.raw.dlq"]).show).toBe("geo.events.raw.dlq");
    expect(() => parseArgs(["--limit", "0"])).toThrow(/1 to 100/);
    expect(() => parseArgs(["--delete"])).toThrow(/Unknown option/);
  });

  it("counts messages across partitions", () => {
    expect(countMessages([{ low: "0", high: "3" }, { low: "5", high: "5" }, { low: "2", high: "4" }])).toBe(5);
  });

  it("describes a dead letter, and survives broken ones", () => {
    const record = {
      reason: "handler-failed",
      error: "Cast to ObjectId failed",
      attempts: 3,
      groupId: "alert-matcher",
      failedAt: "2026-12-20T12:00:00.000Z",
      original: { topic: "geo.events.raw", partition: 1, offset: "42", key: "usgs:x", value: JSON.stringify({ type: "geo.event.upserted", payload: {} }) },
    };
    const text = describeDeadLetter(JSON.stringify(record));
    expect(text).toContain('handler-failed after 3 tries, in group "alert-matcher"');
    expect(text).toContain("error:    Cast to ObjectId failed");
    expect(text).toContain("geo.events.raw partition 1 offset 42 key usgs:x type geo.event.upserted");
    expect(describeDeadLetter("not json")).toBe("(not JSON) not json");
    expect(describeDeadLetter(null)).toBe("(empty message)");
    expect(describeDeadLetter(JSON.stringify({ ...record, original: { ...record.original, value: "x".repeat(500) } }), 10)).toContain("xxxxxxxxxx…");
  });
});
