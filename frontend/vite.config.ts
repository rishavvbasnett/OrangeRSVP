import { existsSync, readFileSync } from "node:fs";
import { parseEnv } from "node:util";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const backendEnvFile = new URL("../backend/.env", import.meta.url);
// Match the backend's PORT precedence without loading its secrets into Vite's environment.
const backendFilePort = existsSync(backendEnvFile)
  ? parseEnv(readFileSync(backendEnvFile, "utf8")).PORT
  : undefined;
const backendPort = Number(process.env.PORT ?? backendFilePort ?? 3000) || 3000;

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  server: {
    proxy: {
      "/api": {
        target: `http://127.0.0.1:${backendPort}`,
        rewrite: (path) => path.replace(/^\/api/, ""),
      },
    },
  },
});
