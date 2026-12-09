import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const apiPort = process.env.CHATLENS_API_PORT ?? "3000";

export default defineConfig({
  plugins: [react()],
  server: {
    allowedHosts: true,
    proxy: {
      "/v1": `http://127.0.0.1:${apiPort}`,
      "/health": `http://127.0.0.1:${apiPort}`,
    },
  },
});
