import { describe, expect, it } from "vitest";
import { z } from "zod";
import { ConfigError, parseConfig } from "../src";

const token = "a-very-long-internal-token";

describe("parseConfig", () => {
  it("fills in the local-dev defaults and splits the broker list", () => {
    const config = parseConfig({ INTERNAL_TOKEN: token, KAFKA_BROKERS: "a:9092, b:9092" }, {});

    expect(config.MONGO_URL).toBe("mongodb://localhost:27018");
    expect(config.REDIS_URL).toBe("redis://localhost:6380");
    expect(config.KAFKA_BROKERS).toEqual(["a:9092", "b:9092"]);
    expect(config.LOG_LEVEL).toBe("info");
  });

  it("adds a service's own settings, converting text to numbers", () => {
    const config = parseConfig({ INTERNAL_TOKEN: token, MY_PORT: "4321" }, { MY_PORT: z.coerce.number() });
    expect(config.MY_PORT).toBe(4321);
  });

  it("explains what is wrong instead of starting with bad settings", () => {
    expect(() => parseConfig({ INTERNAL_TOKEN: "short" }, {})).toThrow(ConfigError);
    expect(() => parseConfig({}, {})).toThrow(/INTERNAL_TOKEN/);
    expect(() => parseConfig({ INTERNAL_TOKEN: token, LOG_LEVEL: "loud" }, {})).toThrow(/LOG_LEVEL/);
  });
});
