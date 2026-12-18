import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["{packages,services,tools}/*/test/**/*.test.ts"],
    environment: "node",
  },
});
