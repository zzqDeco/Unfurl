import { existsSync } from "node:fs";
import { defineConfig } from "@playwright/test";

const LOCAL_MAC_CHROME =
  "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome";

const executablePath =
  !process.env["CI"] && existsSync(LOCAL_MAC_CHROME)
    ? LOCAL_MAC_CHROME
    : undefined;

export default defineConfig({
  testDir: "./tests/e2e",
  testMatch: "**/*.pw.ts",
  timeout: 60_000,
  expect: {
    timeout: 15_000,
  },
  fullyParallel: false,
  forbidOnly: Boolean(process.env["CI"]),
  retries: process.env["CI"] ? 1 : 0,
  workers: 1,
  reporter: process.env["CI"] ? [["list"], ["html", { open: "never" }]] : "list",
  webServer: {
    command: "bun run --cwd apps/web dev --port 4173 --strictPort",
    url: "http://127.0.0.1:4173",
    reuseExistingServer: !process.env["CI"],
    timeout: 30_000,
  },
  use: {
    baseURL: "http://127.0.0.1:4173",
    headless: true,
    viewport: { width: 1440, height: 900 },
    trace: "retain-on-failure",
    browserName: "chromium",
    launchOptions: {
      ...(executablePath ? { executablePath } : {}),
      args: ["--no-first-run", "--no-default-browser-check"],
    },
  },
});
