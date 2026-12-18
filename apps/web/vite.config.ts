import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig } from "vite";

// The dev server sends API calls and the live WebSocket to the gateway (port 4000),
// so the browser only ever talks to one address: http://localhost:5180.
// (Not Vite's default 5173: other Vite projects on this machine use that one.)
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5180,
    strictPort: true,
    proxy: {
      "/api": { target: "http://localhost:4000", xfwd: true },
      "/socket.io": { target: "http://localhost:4000", ws: true, xfwd: true },
    },
  },
});
