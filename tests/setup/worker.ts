import { execFileSync, spawn } from "node:child_process";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
  TEST_ADMIN_SECRET,
  TEST_MOOLRE_ACCOUNT,
  TEST_MOOLRE_PUBKEY,
  TEST_MOOLRE_USER,
  TEST_PROVIDER_PORT,
  TEST_ALERT_PHONE,
  TEST_TELEGRAM_LINK_CODE,
  TEST_TELEGRAM_SECRET,
  TEST_TELEGRAM_TOKEN,
  TEST_EXPRESSPAY_KEY,
  TEST_EXPRESSPAY_MERCHANT,
  TEST_WORKER_PORT,
  TEST_WORKER_URL,
  WORKER_DIR,
} from "./constants";

/**
 * Starts the soulwinning Worker locally on a fresh D1 with every tacc
 * migration applied, so database tests exercise the same SQL path as
 * production. Nothing remote is touched: --local only, temp persistence.
 */

/** A fresh VAPID key pair for the local Worker. */
function vapidKeys() {
  const { privateKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = privateKey.export({ format: "jwk" });
  const pub = Buffer.concat([Buffer.from([4]), Buffer.from(jwk.x!, "base64url"), Buffer.from(jwk.y!, "base64url")]).toString("base64url");
  return [`VAPID_PUBLIC_KEY=${pub}`, `VAPID_PRIVATE_KEY=${jwk.d}`];
}

export function applyMigrations(persistTo: string) {
  for (const db of ["tacc", "tacc_stats"]) {
    execFileSync("npx", ["wrangler", "d1", "migrations", "apply", db, "--local", "--persist-to", persistTo], {
      cwd: WORKER_DIR,
      stdio: "pipe",
      env: { ...process.env, CI: "1" },
    });
  }
  // The migration starts payments 'off' (maintenance); the payment tests need them on.
  execFileSync("npx", ["wrangler", "d1", "execute", "tacc", "--local", "--persist-to", persistTo, "--command", "UPDATE camp_payment_switch SET provider = 'expresspay'"], {
    cwd: WORKER_DIR,
    stdio: "pipe",
    env: { ...process.env, CI: "1" },
  });
}

async function waitForWorker(child: ReturnType<typeof spawn>, log: () => string) {
  const deadline = Date.now() + 90_000;
  while (Date.now() < deadline) {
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
      // A fake Moolre, too (tests/setup/expresspay.ts).
      `MOOLRE_USER=${TEST_MOOLRE_USER}`,
      `MOOLRE_PUBKEY=${TEST_MOOLRE_PUBKEY}`,
      "MOOLRE_KEY=fake-moolre-private-key",
      "MOOLRE_PAYOUTS=on",
      // The Worker's calls back to the app go to the same fake server, never the live site.
      `MOVES_URL=http://127.0.0.1:${TEST_PROVIDER_PORT}/commune`,
      "MOOLRE_WEBHOOK_SECRET=fake-moolre-callback-secret",
      `MOOLRE_ACCOUNT=${TEST_MOOLRE_ACCOUNT}`,
      `MOOLRE_API_URL=http://127.0.0.1:${TEST_PROVIDER_PORT}/moolre`,
      // Telegram and app notifications go to the same fake server.
      `TELEGRAM_BOT_TOKEN=${TEST_TELEGRAM_TOKEN}`,
      `TELEGRAM_WEBHOOK_SECRET=${TEST_TELEGRAM_SECRET}`,
      `TELEGRAM_LINK_CODE=${TEST_TELEGRAM_LINK_CODE}`,
      `TELEGRAM_API_URL=http://127.0.0.1:${TEST_PROVIDER_PORT}/telegram`,
      ...vapidKeys(),
      // Coordinator alerts go to the same fake server (tests/setup/expresspay.ts records them).
      "MNOTIFY_API_KEY=fake-mnotify-key",
      `MNOTIFY_API_URL=http://127.0.0.1:${TEST_PROVIDER_PORT}/mnotify`,
      `ALERT_PHONE=${TEST_ALERT_PHONE}`,
      "LEADER_CODE_SECRET=leader-code-test-secret-at-least-32-chars",
      "",
    ].join("\n"),
  );
  applyMigrations(dir);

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
  } catch (err) {
    if (child.pid) process.kill(-child.pid, "SIGTERM");
    throw err;
  }

  return () => {
    // detached: kill the whole group, including workerd.
    if (child.pid) process.kill(-child.pid, "SIGTERM");
    rmSync(dir, { recursive: true, force: true });
  };
}
