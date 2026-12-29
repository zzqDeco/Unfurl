import { resolve } from "node:path";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { unfurlC4Plugin } from "./vite-plugin-unfurl.ts";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    unfurlC4Plugin(resolve(__dirname, "../../examples/ecommerce-platform")),
  ],
  worker: {
    format: "es",
  },
  server: {
    port: 4173,
    host: "127.0.0.1",
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
  },
});
