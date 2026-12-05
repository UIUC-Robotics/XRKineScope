import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

const port = 18931;
const dataDir = join(process.cwd(), "test-results", "xrk-data");
if (process.env.TEST_WORKER_INDEX === undefined) {
  rmSync(dataDir, { recursive: true, force: true });
  mkdirSync(dataDir, { recursive: true });
}

export default defineConfig({
  testDir: "web/browser",
  fullyParallel: false,
  workers: 1,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  use: {
    baseURL: `http://127.0.0.1:${port}`,
    permissions: ["camera"],
    viewport: { width: 1280, height: 800 },
    launchOptions: {
      args: ["--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream"],
    },
  },
  webServer: {
    command: "npm run dev",
    url: `http://127.0.0.1:${port}/api/host`,
    reuseExistingServer: false,
    timeout: 120_000,
    env: {
      ...process.env,
      XRK_PORT: String(port),
      XRK_TLS_PORT: "18932",
      XRK_INGEST_PORT: "18933",
      XRK_DATA_DIR: dataDir,
    },
  },
});
