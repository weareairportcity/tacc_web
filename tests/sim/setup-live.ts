import { appendFileSync, writeFileSync as _w } from "node:fs";
const LIVE = "/private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/live.log";
const live = (line: string) => appendFileSync(LIVE, `${new Date().toISOString().slice(11, 19)}  ${line}\n`);
import { execFileSync, spawn } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TEST_ADMIN_SECRET,
  TEST_PROVIDER_PORT,
  TEST_ALERT_PHONE,
  TEST_EXPRESSPAY_KEY,
  TEST_EXPRESSPAY_MERCHANT,
  TEST_WORKER_PORT,
  TEST_WORKER_URL,
  WORKER_DIR,
} from "../setup/constants";

/**
 * Starts the soulwinning Worker locally on a fresh D1 with every tacc
 * migration applied, so database tests exercise the same SQL path as
 * production. Nothing remote is touched: --local only, temp persistence.
 */

export function applyMigrations(persistTo: string) {
  live("[startup 2/4] Applying the 17 database migrations to a fresh local database (about 20 s)...");
  execFileSync("npx", ["wrangler", "d1", "migrations", "apply", "tacc", "--local", "--persist-to", persistTo], {
    cwd: WORKER_DIR,
    stdio: "pipe",
    env: { ...process.env, CI: "1" },
  });
}

async function waitForWorker(child: ReturnType<typeof spawn>, log: () => string) {
  const deadline = Date.now() + 90_000;
  const began = Date.now();
  let lastBeat = 0;
  while (Date.now() < deadline) {
    if (Date.now() - lastBeat > 3000) {
      lastBeat = Date.now();
      live(`[startup 3/4] Waiting for the local Worker to answer... ${Math.round((Date.now() - began) / 1000)} s`);
    }
    if (child.exitCode !== null) throw new Error(`wrangler dev exited early:\n${log()}`);
    try {
      if ((await fetch(`${TEST_WORKER_URL}/`)).ok) return;
    } catch {
      // not listening yet
    }
    await new Promise((r) => setTimeout(r, 500));
  }
  throw new Error(`wrangler dev didn't start in time:\n${log()}`);
}

export default async function setup() {
  // SIM_APPEND: a second run (the flood test) keeps the first run's log.
  if (process.env.SIM_APPEND) live("\n---- next part of the run ----");
  else _w(LIVE, `Commune simulation: ${new Date().toLocaleTimeString()}\n`);
  live("[startup 1/4] Creating a throwaway database folder...");
  const dir = mkdtempSync(join(tmpdir(), "camp-d1-"));
  const envFile = join(dir, "test.env");
  // A fake expressPay account and API, so the tests never reach the real one.
  writeFileSync(
    envFile,
    [
      `ADMIN_SECRET=${TEST_ADMIN_SECRET}`,
      `EXPRESSPAY_MERCHANT_ID=${TEST_EXPRESSPAY_MERCHANT}`,
      `EXPRESSPAY_API_KEY=${TEST_EXPRESSPAY_KEY}`,
      `EXPRESSPAY_API_URL=http://127.0.0.1:${TEST_PROVIDER_PORT}/expresspay`,
      "EXPRESSPAY_NOTIFY_URL=https://worker.test/v1/camp/ep",
      "EXPRESSPAY_DIRECT=1",
      // Coordinator alerts go to the same fake server (tests/setup/expresspay.ts records them).
      "MNOTIFY_API_KEY=fake-mnotify-key",
      `MNOTIFY_API_URL=http://127.0.0.1:${TEST_PROVIDER_PORT}/mnotify`,
      `ALERT_PHONE=${TEST_ALERT_PHONE}`,
      "LEADER_CODE_SECRET=leader-code-test-secret-at-least-32-chars",
      "",
    ].join("\n"),
  );
  applyMigrations(dir);
  live("[startup 2/4] Migrations applied.");
  live("[startup 3/4] Starting the local Worker (wrangler dev on port 8790)...");

  let output = "";
  const child = spawn(
    "npx",
    [
      "wrangler", "dev", "--local",
      "--ip", "127.0.0.1",
      "--port", String(TEST_WORKER_PORT),
      "--persist-to", dir,
      "--env-file", envFile,
      "--show-interactive-dev-session=false",
      "--log-level", "warn",
    ],
    { cwd: WORKER_DIR, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, CI: "1" } },
  );
  child.stdout?.on("data", (d) => (output += d));
  child.stderr?.on("data", (d) => (output += d));

  try {
    await waitForWorker(child, () => output);
    live("[startup 4/4] Worker is answering. Handing over to the simulation.");
  } catch (err) {
    live(`!! startup failed: ${String(err).slice(0, 300)}`);
    if (child.pid) process.kill(-child.pid, "SIGTERM");
    throw err;
  }

  return () => {
    // detached: kill the whole group, including workerd.
    if (child.pid) process.kill(-child.pid, "SIGTERM");
    rmSync(dir, { recursive: true, force: true });
  };
}
