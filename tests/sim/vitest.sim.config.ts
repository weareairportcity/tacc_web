import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { TEST_ADMIN_SECRET, TEST_CAMP_SECRET, TEST_WORKER_URL } from "../setup/constants";

// The simulation only: its own startup that reports every step to the live log.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  test: {
    include: ["tests/sim/**/*.test.ts"],
    globalSetup: ["tests/sim/setup-live.ts"],
    testTimeout: 3_600_000,
    hookTimeout: 300_000,
    fileParallelism: false,
    env: { SW_API_SERVER_URL: TEST_WORKER_URL, SW_API_ADMIN_SECRET: TEST_ADMIN_SECRET, CAMP_SECRET: TEST_CAMP_SECRET, MNOTIFY_API_KEY: "" },
  },
});
