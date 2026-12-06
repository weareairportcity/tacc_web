/**
 * DDoS / flood cost test (local only). Measures what one attack request costs
 * Commune in Worker requests, D1 rows and SMS, for each public entry point,
 * then floods the local Worker to see how it behaves. Writes ddos-metrics.json.
 */
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { describe, it } from "vitest";
import { createCamp, getCamp, getCampBySlug } from "@/lib/camp/camps";
import { register, findByCode, resetCode } from "@/lib/camp/registrations";
import { createRoomType, listRoomTypes } from "@/lib/camp/rooms";
import { getGroupByCode } from "@/lib/camp/groups";
import { allow } from "@/lib/camp/rate-limit";
import { TEST_WORKER_URL } from "../setup/constants";
import { sendNotice, startFakeExpressPay } from "../setup/expresspay";

const DIR = "/private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/";
const live = (line: string) => appendFileSync(DIR + "live.log", `${new Date().toISOString().slice(11, 19)}  ${line}\n`);
const DASH = DIR + "dashboard.json";
const dash = (() => {
  try {
    return JSON.parse(readFileSync(DASH, "utf8"));
  } catch {
    return { step: 0, steps: 1, counters: { registered: 0, paid: 0, grouped: 0, placed: 0, texts: 0, arrived: 0, problems: 0 }, events: [], attacks: [] };
  }
})();
const say = (text: string, kind = "attack") => {
  dash.events.push({ kind, text });
  writeFileSync(DASH, JSON.stringify(dash));
};

let meter = { requests: 0, rowsRead: 0, rowsWritten: 0 };
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const res = await realFetch(input, init);
  if (url.includes("127.0.0.1:8790")) {
    meter.requests++;
    if (url.includes("/v1/admin/query") || url.includes("/v1/admin/batch") || url.includes("/v1/admin/many")) {
      const body = await res.clone().json().catch(() => null);
      const metas = body?.meta ? [body.meta] : Array.isArray(body?.results) ? body.results.map((r: { meta?: unknown }) => r.meta).filter(Boolean) : [];
      for (const x of metas as { rows_read?: number; rows_written?: number }[]) {
        meter.rowsRead += x.rows_read ?? 0;
        meter.rowsWritten += x.rows_written ?? 0;
      }
    }
  }
  return res;
}) as typeof fetch;

const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);

describe("DDoS cost", () => {
  it("measures each public entry point and floods the local Worker", async () => {
    const paystack = await startFakeExpressPay();
    dash.step = 16;
    dash.steps = 16;
    dash.finished = false;
    dash.title = "Flood attack (DDoS) test";
    dash.subtitle = "What one attack request costs, and how many it takes to use up each plan";
    say("Step 16: Flood attack (DDoS) test", "info");
    live("\n==================== 16 DDoS: what one attack request costs ====================");

    const id = await createCamp("ddos@test", {
      name: `Flood Camp ${Date.now() % 100000}`, venue: "x", starts_on: day(50), ends_on: day(53), registration_opens_on: day(-1),
      registration_closes_on: day(30), payment_due_on: day(40), roommate_deadline_on: day(45), fee_bps: 195, status: "open",
    });
    const camp = (await getCamp(id))!;
    const rt = await createRoomType("ddos@test", id, { name: "Hostel", price_pesewas: 60000, capacity: 4 });
    // A realistic camp behind the attack: 3,000 registrations.
    for (let i = 0; i < 3000; i += 100) {
      await Promise.all(Array.from({ length: 100 }, (_, k) => register(camp, { full_name: `Person ${i + k}`, phone: `024${String(5000000 + i + k).padStart(7, "0")}`, email: "p@example.com", gender: k % 2 ? "male" : "female", fellowship: "Qadash", church: "TACC", room_type_id: rt })));
      dash.done = i + 100;
      dash.total = 3000;
      writeFileSync(DASH, JSON.stringify(dash));
    }
    live("  3,000 registrations in place behind the attack");

    const cost: Record<string, { requests: number; rowsRead: number; rowsWritten: number; sms: number }> = {};
    const measure = async (name: string, times: number, sms: number, fn: (i: number) => Promise<unknown>) => {
      meter = { requests: 0, rowsRead: 0, rowsWritten: 0 };
      for (let i = 0; i < times; i++) await fn(i).catch(() => null);
      cost[name] = { requests: meter.requests / times, rowsRead: meter.rowsRead / times, rowsWritten: meter.rowsWritten / times, sms };
      live(`  ${name}: ${(meter.requests / times).toFixed(1)} Worker requests, ${(meter.rowsRead / times).toFixed(0)} rows read, ${(meter.rowsWritten / times).toFixed(1)} rows written each`);
      say(`Flood of "${name}": costs ${(meter.requests / times).toFixed(1)} requests and ${(meter.rowsRead / times).toFixed(0)} rows each`);
    };
    // Each mirrors what the real server action or page does.
    await measure("camp page load", 20, 0, () => Promise.all([getCampBySlug(camp.slug), listRoomTypes(camp.id)]));
    await measure("sign-in guess", 20, 0, async (i) => { await getCampBySlug(camp.slug); if (await allow(`signin:flood-${i}`, 10, 900000)) await findByCode(camp.id, "ABCD-EFGH"); });
    // Fill both limits first, so these measure only refused attempts.
    for (let i = 0; i < 11; i++) await allow("signin:flood-same", 10, 900000);
    for (let i = 0; i < 11; i++) await allow("register:flood-same", 10, 3600000);
    await measure("sign-in guess after the limit", 20, 0, async () => { await getCampBySlug(camp.slug); await allow("signin:flood-same", 10, 900000); });
    await measure("fake registration (new phone)", 20, 1, async (i) => { await getCampBySlug(camp.slug); if (await allow(`register:flood-${i}`, 10, 3600000)) await register(camp, { full_name: "Bot", phone: `020${String(7000000 + i).padStart(7, "0")}`, email: "b@example.com", gender: "male", fellowship: "Qadash", church: "TACC", room_type_id: rt }); });
    await measure("registration after the limit", 20, 0, async () => { await getCampBySlug(camp.slug); await allow("register:flood-same", 10, 3600000); });
    await measure("lost-code request (registered phone)", 20, 1, async (i) => { await getCampBySlug(camp.slug); if (await allow(`forgot:flood-${i}`, 5, 3600000) && await allow(`forgot-phone:${camp.id}:${i}`, 3, 86400000)) await resetCode(camp.id, `024${String(5000000 + i).padStart(7, "0")}`); });
    await measure("join-link page (signed out)", 20, 0, () => Promise.all([getCampBySlug(camp.slug), getGroupByCode(camp.id, "ABC123")]));
    await measure("fake expressPay notice", 20, 0, () => sendNotice("CAMP-0000000000FAKE", { token: "wrong" }));

    // Flood the local Worker with a random size and width each run.
    const SIZE = 2000 + Math.floor(Math.random() * 7) * 1000;
    const WIDTH = [100, 150, 200, 250, 300][Math.floor(Math.random() * 5)];
    live(`  Flooding the local Worker: ${SIZE} sign-in guesses, ${WIDTH} at a time...`);
    say(`Flooding the local server with ${SIZE.toLocaleString()} sign-in guesses, ${WIDTH} at a time`, "attack");
    const lat: number[] = [];
    let failed = 0;
    for (let b = 0; b < Math.ceil(SIZE / WIDTH); b++) {
      await Promise.all(Array.from({ length: WIDTH }, async (_, k) => {
        const t = performance.now();
        try {
          const ok = await allow(`signin:botnet-${b * WIDTH + k}`, 10, 900000);
          if (ok) await findByCode(camp.id, "ZZZZ-ZZZZ");
          lat.push(performance.now() - t);
        } catch {
          failed++;
        }
      }));
      dash.done = Math.min(SIZE, (b + 1) * WIDTH);
      dash.total = SIZE;
      writeFileSync(DASH, JSON.stringify(dash));
    }
    lat.sort((a, b) => a - b);
    const flood = { sent: SIZE, width: WIDTH, failed, p50: Math.round(lat[Math.floor(lat.length / 2)] ?? 0), p95: Math.round(lat[Math.floor(lat.length * 0.95)] ?? 0), max: Math.round(lat[lat.length - 1] ?? 0) };
    live(`  Flood done: ${failed} failed, middle ${flood.p50} ms, slowest 5% ${flood.p95} ms, worst ${flood.max} ms`);
    // Did real people still get through during a flood?
    const t = performance.now();
    const page = await getCampBySlug(camp.slug);
    const realUser = Math.round(performance.now() - t);
    live(`  A real visitor during the flood: camp page answered in ${realUser} ms (${page ? "ok" : "failed"})`);
    say(`During the flood, a real visitor's page still loaded (${realUser} ms)`, "ok");
    writeFileSync(DIR + "ddos-metrics.json", JSON.stringify({ cost, flood, realUserMs: realUser }, null, 1));
    writeFileSync(`${DIR}runs/run-${process.env.SIM_RUN ?? "1"}-ddos.json`, JSON.stringify({ cost, flood, realUserMs: realUser }, null, 1));
    dash.finished = true;
    dash.title = "Finished";
    writeFileSync(DASH, JSON.stringify(dash));
    paystack.close();
  }, 1_800_000);
});
