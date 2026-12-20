import { defineConfig } from "tsup";

/**
 * F13: how each service is BUNDLED for its Docker image (`npm run build -w @earth-pulse/<service>`).
 * Our own TypeScript (the service + `@earth-pulse/common`) is joined into ONE JavaScript file,
 * dist/index.js. Third-party packages (express, mongoose, kafkajs…) are left as normal imports
 * ("external"): the image installs them with `npm ci --omit=dev`, which also handles native ones
 * (onnxruntime-node and sharp for the Hugging Face model).
 */
export default defineConfig({
  entry: ["src/index.ts"],
  outDir: "dist",
  format: ["esm"],
  platform: "node",
  target: "node22",
  sourcemap: true,
  clean: true,
  // Inline our own workspace code…
  noExternal: [/^@earth-pulse\//],
  // …and keep every other package import as-is.
  external: [/^(?!@earth-pulse\/)[a-z@][^:]*$/],
  // Plain JSON logs in production; nothing to bundle for pino's pretty printer.
  splitting: false,
});
