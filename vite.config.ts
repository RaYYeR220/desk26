import { copyFile } from "node:fs/promises";
import react from "@vitejs/plugin-react";
import type { Plugin } from "vite";
import { defineConfig } from "vitest/config";

/** Netlify serves 404.html for unknown paths; the app renders its own 404 page from it. */
const notFoundPage = (): Plugin => ({
  name: "desk26-404",
  apply: "build",
  async closeBundle() {
    await copyFile("dist/index.html", "dist/404.html");
  },
});

export default defineConfig({
  plugins: [react(), notFoundPage()],
  build: { outDir: "dist" },
  // DESK26_API points the dev server at a deployed copy instead of `netlify dev`.
  server: { port: 5174, proxy: { "/api": { target: process.env.DESK26_API ?? "http://localhost:8891", changeOrigin: true } } },
  test: {
    include: ["tests/**/*.test.ts"],
    environment: "node",
    testTimeout: 20000,
  },
});
