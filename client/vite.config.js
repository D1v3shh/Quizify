import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// In dev, proxy REST and native WebSocket requests to the Node server on :3000.
export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:3000",
        ws: true,
      },
    },
  },
});
