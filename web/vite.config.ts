/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import type { Plugin } from "vite";
import { defineConfig } from "vite";

// Content-Security-Policy for the built site (GitHub Pages cannot send headers, so it is a meta
// tag). connect-src 'self' means the page, its workers and the analytical engine can only fetch
// this site's own files: a selected workspace file cannot be sent to another origin. DuckDB-Wasm
// needs 'wasm-unsafe-eval'. Build only: the dev server injects inline scripts for hot reload.
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'wasm-unsafe-eval'",
  "worker-src 'self'",
  "connect-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'none'",
].join("; ");

function contentSecurityPolicy(): Plugin {
  return {
    name: "h-analyze-csp",
    apply: "build",
    transformIndexHtml: (html) => html.replace(/(<meta charset="UTF-8" \/>)/, `$1\n    <meta http-equiv="Content-Security-Policy" content="${CSP}" />`),
  };
}

// GitHub Pages serves the site under /h-analyze-by-probesyq/ (ADR-009).
export default defineConfig({
  base: process.env.H_ANALYZE_BASE ?? "/h-analyze-by-probesyq/",
  plugins: [react(), tailwindcss(), contentSecurityPolicy()],
  // The workspace's synthetic sample CSVs live in data/fixtures/synthetic/workspace (leak-guarded).
  server: { fs: { allow: [".."] } },
  worker: { format: "es" },
  build: {
    target: "es2022",
    sourcemap: false,
    chunkSizeWarningLimit: 700,
    rolldownOptions: {
      output: {
        codeSplitting: {
          groups: [
            { name: "echarts", test: /node_modules[\\/](echarts|zrender)/ },
            { name: "react", test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
          ],
        },
      },
    },
  },
  test: {
    environment: "jsdom",
    globals: true,
    setupFiles: ["./tests/unit/setup.ts"],
    include: ["tests/unit/**/*.test.{ts,tsx}"],
  },
});
