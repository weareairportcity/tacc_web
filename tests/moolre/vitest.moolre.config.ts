import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";
import { TEST_ADMIN_SECRET, TEST_CAMP_SECRET, TEST_WORKER_URL } from "../setup/constants";

// Moolre tests switch the one payment provider the whole local Worker uses, so they
// run on their own Worker, not alongside the other database tests.
export default defineConfig({
  resolve: { alias: { "@": fileURLToPath(new URL("../../src", import.meta.url)) } },
  test: {
    include: ["tests/moolre/**/*.test.ts"],
    globalSetup: ["tests/setup/worker.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
    env: { SW_API_SERVER_URL: TEST_WORKER_URL, SW_API_ADMIN_SECRET: TEST_ADMIN_SECRET, CAMP_SECRET: TEST_CAMP_SECRET, MNOTIFY_API_KEY: "", COMMUNE_SHARED_CACHE: "off" },
  },
});
