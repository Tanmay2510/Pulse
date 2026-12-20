import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{packages,services,tools,apps}/*/test/**/*.test.ts"],
    environment: "node",
    /**
     * F13: `npm run coverage` measures how much of the BUSINESS RULES the tests run, and fails
     * under 80%. These are the pure modules where the decisions live (what counts as an alert, how
     * a briefing is checked, what the stats count…). Wiring code (servers, database setup, React
     * screens) is tried for real in each feature's "How to test" instead.
     */
    coverage: {
      provider: "v8",
      reporter: ["text-summary", "text", "html"],
      include: [
        "packages/common/src/{events,sources}/**/*.ts",
        "packages/common/src/{geo,auth/jwt,kafka/consumer-core,http/errors,http/auth}.ts",
        "services/*/src/{logic,rules,policy,stats,alerter,poller,eonet-poller,weather-poller,health,middleware,leader}.ts",
        "services/agent-service/src/briefings.ts",
        "services/agent-service/src/agent/{approvals,graph,chat-graph,links,rubric,summaries}.ts",
        "services/agent-service/src/rag/{knowledge,similarity}.ts",
        "apps/web/src/{chat/links,earth/data,earth/format,earth/playback,earth/style,earth/sun,places/geo,places/list,places/weather,lib/api}.ts",
        "tools/*/src/{inspect,plan}.ts",
      ],
      thresholds: { lines: 80, statements: 80, functions: 80, branches: 75 },
    },
  },
});
