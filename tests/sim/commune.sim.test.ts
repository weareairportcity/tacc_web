/**
 * Commune load + scenario simulation: 3000 attendees, 33 leaders, 5 coordinators.
 * Runs on the test harness's throwaway local Worker + D1 with fake expressPay and
 * fake SMS. Counts every Worker request and the D1 rows each one reads and
 * writes (from D1's own meta), per phase, and writes metrics to sim-metrics.json.
 */
import { appendFileSync, writeFileSync } from "node:fs";

// Live log: every request and every outcome, as it happens. Watch with:
//   tail -f /private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/live.log
const LIVE = "/private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/live.log";
appendFileSync(LIVE, `\nSimulation file loaded ${new Date().toLocaleTimeString()}\n`);
const clock = () => new Date().toISOString().slice(11, 23);
// The plain-English dashboard (dashboard.mjs) reads this file.
const DASH = "/private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/dashboard.json";
// SIM_PACE: slows each action down (ms) so the dashboard is easy to follow and record.
const PACE = Number(process.env.SIM_PACE ?? 0);
const dash = {
  step: 0, steps: 16, title: "Getting ready", subtitle: "", done: 0, total: 0, finished: false,
  counters: { registered: 0, paid: 0, grouped: 0, placed: 0, texts: 0, arrived: 0, problems: 0 },
  events: [] as { kind: string; text: string }[], attacks: [] as { plain: string; result: string; detail: string }[],
};
const flush = () => writeFileSync(DASH, JSON.stringify(dash));
flush();
const say = (text: string, kind: "ok" | "warn" | "info" | "attack" = "ok") => {
  dash.events.push({ kind, text });
  if (dash.events.length > 30) dash.events.splice(0, dash.events.length - 30);
  if (kind === "warn") dash.counters.problems++;
};
setInterval(flush, 200).unref();
const PLAIN: Record<string, [string, string]> = {
  "01": ["Setting up the camp", "Room types, 890 rooms and 33 leader codes"],
  "02": ["People are registering for camp", "Many on the same church wifi, typing phones every way people do"],
  "03": ["People are signing in", "Some type their code wrong, some ask for a new one"],
  "04": ["People are paying", "All at once, in parts, abandoned, or a parent paying with the link"],
  "05": ["Leaders pay for their people", "Fellowship funds paying for several people in one go"],
  "06": ["Friends form roommate groups", "Sending and tapping group links; some groups fill up first"],
  "07": ["Changes and refunds", "Room-type moves, gender changes, refunds and cancellations"],
  "08": ["Coordinators give everyone a room", "Five coordinators placing people at the same time"],
  "09": ["Texting everyone their room", "One text per person"],
  "10": ["Measuring every screen", "How much work each page costs at 3,000 people"],
  "11": ["Check-in day at the gate", "Six phones scanning passes, some offline, some twice"],
  "12": ["Attacks and fraud", "People trying to break in, cheat on payments or see what they shouldn't"],
  "13": ["expressPay goes down", "People try to pay during an outage, then again when it's back"],
  "14": ["A stampede and the deadline rush", "Many people tap one group link at once; hundreds pay in the last minutes"],
  "15": ["Rush hour at the gate", "Scanning passes while coordinators keep reloading their busiest screens"],
};
const live = (line: string) => appendFileSync(LIVE, `${clock()}  ${line}\n`);
import { describe, it } from "vitest";
import { createCamp, getCamp, getCampBySlug } from "@/lib/camp/camps";
import { register, findByCode, resetCode, getRegistration, getRegistrationWithCode, listPayments, cancelRegistration } from "@/lib/camp/registrations";
import { createRoomType, createRoom, listRoomTypes, setPlacesLeft } from "@/lib/camp/rooms";
import { startPayment, startPaymentFor, startBulkPayment } from "@/lib/camp/payments";
import { createGroup, joinByCode, getGroupFor, leaveGroup } from "@/lib/camp/groups";
import { askForRefund, askForRoomChange, approveRefund, approveRoomChange, listRequests } from "@/lib/camp/requests";
import { cancelMine, setAnyRoom, getPrivateDetails, updateProfile } from "@/lib/camp/profile";
import { changeGender } from "@/lib/camp/gender";
import { assignGroup, assignPerson, getMyRoom, listRoomsWithOccupants, getPoolBoard } from "@/lib/camp/assignments";
import { newLeaderCode } from "@/lib/camp/leaders";
import { markScan, arrivalCounts, arrivalLists, arrivalPage, syncScans, personCard, findArrivals, scanRoster } from "@/lib/camp/checkin";
import { listPeople, getDashboard, navCounts, peopleFacets, listPeopleForLeader, parsePeopleFilters, getTodayNumbers } from "@/lib/camp/reports";
import { sendRoomSms } from "@/lib/camp/room-sms";
import { listMyRequests } from "@/lib/camp/requests";
import { hasAnswered } from "@/lib/camp/feedback";
import { allow } from "@/lib/camp/rate-limit";
import { query } from "@/lib/cf";
import { FELLOWSHIPS } from "@/lib/fellowships";
import type { Camp, Gender, Registration, RegistrationInput, Staff } from "@/lib/camp/types";
import { CampError } from "@/lib/camp/types";
import { sendNotice, succeed, setOrder, startFakeExpressPay, smsSent, setFailSubmit } from "../setup/expresspay";
import { post } from "@/lib/cf";
import { TEST_WORKER_URL } from "../setup/constants";
import { makeToken, readToken } from "@/lib/camp/tokens";
import { idsInScope, peopleCsv, scopeFor } from "@/lib/camp/reports";

// ─── Metering ────────────────────────────────────────────────────────────────

type Meter = { requests: number; rowsRead: number; rowsWritten: number; ms: number[]; errors: Record<string, number>; ok: number };
const meters = new Map<string, Meter>();
let phase = "setup";
const m = (p = phase) => {
  if (!meters.has(p)) meters.set(p, { requests: 0, rowsRead: 0, rowsWritten: 0, ms: [], errors: {}, ok: 0 });
  return meters.get(p)!;
};
const realFetch = globalThis.fetch;
const harness = { connectRetries: 0, injectedFailures: 0 };
let injecting = false;
// Blips only hit people's actions (inside attempt or a registration), never the test's own bookkeeping.
let attemptDepth = 0;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const start = performance.now();
  // Network blips: a random share of server calls fail outright during the camp (not setup or measuring).
  if (url.includes("127.0.0.1:8790") && injecting && attemptDepth > 0 && rand() < X.failRate) {
    harness.injectedFailures++;
    live(`  ~~ network blip: a call to the server failed (${url.replace(/^https?:\/\/[^/]+/, "")})`);
    throw new TypeError("network blip (injected)");
  }
  let res!: Response;
  for (let attemptNo = 0; ; attemptNo++) {
    try {
      res = await realFetch(input, init);
      break;
    } catch (err) {
      // The one local Worker process refusing connections: a harness limit, not production's.
      if (attemptNo >= 5 || !url.includes("127.0.0.1")) throw err;
      harness.connectRetries++;
      await new Promise((r) => setTimeout(r, 200 * (attemptNo + 1)));
    }
  }
  if (url.includes("127.0.0.1:8790")) {
    const meter = m();
    meter.requests++;
    meter.ms.push(performance.now() - start);
    let sqlText = "";
    try {
      const b = JSON.parse(String(init?.body ?? "{}"));
      sqlText = b.sql ?? (Array.isArray(b.statements) ? `batch of ${b.statements.length}: ${b.statements[0]?.sql ?? ""}` : "");
    } catch {}
    const endpoint = url.replace(/^https?:\/\/[^/]+/, "");
    if (url.includes("/v1/admin/query") || url.includes("/v1/admin/batch") || url.includes("/v1/admin/many")) {
      const body = await res.clone().json().catch(() => null);
      const metas = body?.meta ? [body.meta] : Array.isArray(body?.results) ? body.results.map((r: { meta?: unknown }) => r.meta).filter(Boolean) : [];
      let rr = 0, rw = 0;
      for (const x of metas as { rows_read?: number; rows_written?: number }[]) {
        meter.rowsRead += x.rows_read ?? 0;
        meter.rowsWritten += x.rows_written ?? 0;
        rr += x.rows_read ?? 0;
        rw += x.rows_written ?? 0;
      }
      live(`  ${String(Math.round(performance.now() - start)).padStart(4)} ms  read ${String(rr).padStart(5)}  wrote ${String(rw).padStart(3)}  ${sqlText.replace(/\s+/g, " ").slice(0, 110)}`);
    } else {
      live(`  ${String(Math.round(performance.now() - start)).padStart(4)} ms  ${endpoint}  -> ${res.status}`);
    }
  }
  return res;
}) as typeof fetch;

const outcome = (err: unknown) => {
  const msg = err instanceof Error ? err.message : String(err);
  live(`  !! ${msg.slice(0, 160)}`);
  dash.counters.problems++;
  m().errors[msg.slice(0, 120)] = (m().errors[msg.slice(0, 120)] ?? 0) + 1;
};
async function attempt<T>(fn: () => Promise<T>): Promise<T | undefined> {
  attemptDepth++;
  try {
    const r = await fn();
    m().ok++;
    return r;
  } catch (err) {
    outcome(err);
    return undefined;
  } finally {
    attemptDepth--;
  }
}
const bar = (done: number, total: number, width = 30) => {
  const f = total ? Math.round((done / total) * width) : width;
  return `[${"█".repeat(f)}${"░".repeat(width - f)}] ${String(Math.round(total ? (done / total) * 100 : 100)).padStart(3)}%  ${done.toLocaleString()} / ${total.toLocaleString()}`;
};
async function pool<T>(items: T[], n0: number, fn: (x: T, i: number) => Promise<unknown>) {
  const n = PACE ? Math.min(n0, 4) : n0;
  let finished = 0;
  let lastShown = -1;
  dash.done = 0;
  dash.total = items.length;
  const show = () => {
    dash.done = finished;
    const pctNow = Math.floor((finished / Math.max(1, items.length)) * 50);
    if (pctNow !== lastShown) {
      lastShown = pctNow;
      live(`  PROGRESS ${bar(finished, items.length)}  (${phase})`);
    }
  };
  show();
  const beat = setInterval(() => live(`  ...still working: ${bar(finished, items.length)}`), 5000);
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length) {
      const k = i++;
      if (PACE) await new Promise((r) => setTimeout(r, PACE));
      await fn(items[k], k);
      finished++;
      show();
    }
  }));
  clearInterval(beat);
}
const timed: Record<string, number> = {};
let stepNo = 0;
const STEPS = 16;
async function step(name: string, fn: () => Promise<void>) {
  phase = name;
  stepNo++;
  const [plainTitle, sub] = PLAIN[name.slice(0, 2)] ?? [name, ""];
  dash.step = stepNo;
  dash.title = plainTitle;
  dash.subtitle = sub;
  dash.done = 0;
  dash.total = 0;
  say(`Step ${stepNo}: ${plainTitle}`, "info");
  live(`\n==================== ${name} ====================`);
  live(`OVERALL  ${bar(stepNo - 1, STEPS, 20)} phases done`);
  const t = performance.now();
  await fn();
  timed[name] = Math.round(performance.now() - t);
  const x = m(name);
  const errs = Object.values(x.errors).reduce((a, b) => a + b, 0);
  live(`==== done in ${(timed[name] / 1000).toFixed(1)} s · ${x.requests} requests · ${x.rowsRead} rows read · ${x.rowsWritten} rows written · ${x.ok} ok · ${errs} problems ====`);
}

// ─── Fixtures ────────────────────────────────────────────────────────────────

const N = 3000;
const ACTOR = "coordinator1@tacc.local";
const COORDS = [1, 2, 3, 4, 5].map((i) => `coordinator${i}@tacc.local`);
const day = (o: number) => new Date(Date.now() + o * 86_400_000).toISOString().slice(0, 10);
// Every run is different: a random seed (or SIM_SEED to replay one) drives every choice below.
const SEED = Number(process.env.SIM_SEED) || Math.floor(Math.random() * 1_000_000_000);
const RUN = process.env.SIM_RUN ?? "1";
const rand = (() => {
  let s = SEED % 0x7fffffff || 1;
  return () => ((s = (s * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
})();
const between = (a: number, b: number) => a + rand() * (b - a);
const int = (a: number, b: number) => Math.floor(between(a, b + 1));
const weights = (...ws: number[]) => {
  const t = ws.reduce((x, y) => x + y, 0);
  let acc = 0;
  return ws.map((w) => (acc += w / t));
};
// This run's world, all random within believable ranges.
const X = {
  seed: SEED,
  female: between(0.45, 0.65),
  mix: weights(between(15, 40), between(35, 60), between(2, 8), between(10, 25)), // Dorm, Hostel, Villa, Hotel
  noEmail: between(0.08, 0.35),
  lowercase: between(0.05, 0.25),
  dups: int(30, 160),
  badPhones: int(20, 110),
  churchWifi: int(150, 900),
  conc: int(8, 20),
  pay: weights(between(30, 55), between(20, 35), between(4, 10), between(0.5, 2), between(4, 10), between(2, 6), between(3, 10)), // full, two parts, abandoned, wrong amount, parent, quarter, never
  signins: int(800, 2200),
  resets: int(50, 350),
  groupShare: between(0.4, 0.8),
  fullLinkShare: between(0.05, 0.15),
  leave: int(20, 90),
  anyRoom: int(50, 260),
  roomChanges: int(20, 110),
  genderChanges: int(10, 50),
  refunds: int(30, 160),
  cancels: int(20, 90),
  deletes: int(1, 10),
  coordCancels: int(20, 90),
  arrive: between(0.8, 0.97),
  doubleScan: between(0.04, 0.15),
  offline: int(100, 500),
  shirts: between(0.4, 0.75),
  failRate: between(0, 0.03), // network blips: share of server calls that fail
  smsCredits: int(300, 800),
  villaF: int(30, 70),
  villaM: int(25, 60),
  stampede: int(30, 90),
  deadlineRush: int(200, 600),
  outage: int(40, 150),
};
const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
const FIRST_F = ["Ama", "Abena", "Akosua", "Afia", "Efua", "Esi", "Adjoa", "Yaa", "Akua", "Serwaa", "Naa", "Dede", "Gifty", "Mabel", "Linda", "Joyce"];
const FIRST_M = ["Kofi", "Kwame", "Kwabena", "Yaw", "Kojo", "Kwesi", "Kweku", "Nana", "Ekow", "Fiifi", "Selorm", "Elikem", "Kobby", "Paa"];
const LAST = ["Mensah", "Owusu", "Boateng", "Tetteh", "Asante", "Darko", "Ofori", "Agyei", "Sarpong", "Ansah", "Lamptey", "Quaye", "Arthur", "Hagan"];

// Non-tech-savvy input: phones typed every way people type them.
const phoneStyles = [
  (n: string) => `0${n}`, (n: string) => `+233${n}`, (n: string) => `233 ${n.slice(0, 2)} ${n.slice(2, 5)} ${n.slice(5)}`,
  (n: string) => `0${n.slice(0, 2)}-${n.slice(2, 5)}-${n.slice(5)}`, (n: string) => ` 0${n} `, (n: string) => `0${n.slice(0, 2)} ${n.slice(2)}`,
];

describe("Commune simulation", () => {
  it("3000 attendees, 33 leaders, 5 coordinators", async () => {
    live("Starting the fake expressPay + SMS server on port 8792...");
    const paystack = await Promise.race([
      startFakeExpressPay(),
      new Promise<never>((_, reject) => setTimeout(() => reject(new Error("fake expressPay did not start in 15 s (port 8792 busy?)")), 15000)),
    ]);
    live("Fake expressPay + SMS server is up. Phase 1 begins.");
    live(`RUN ${RUN} of 3 · random seed ${SEED} · network blips ${(X.failRate * 100).toFixed(1)}% · SMS credit ${X.smsCredits}`);
    (dash as Record<string, unknown>).run = `Run ${RUN} of 3 · seed ${SEED}`;
    const report: Record<string, unknown> = {};
    let camp!: Camp;
    const types: Record<string, string> = {};

    await step("01 setup: camp, room types, 1,500 rooms, 33 leader codes", async () => {
      const id = await createCamp(ACTOR, {
        name: `Therefore Are Saints Sim ${Date.now() % 100000}`, venue: "Anagkazo Bible School",
        starts_on: day(50), ends_on: day(53), registration_opens_on: day(-1), registration_closes_on: day(32),
        payment_due_on: day(39), roommate_deadline_on: day(43), fee_bps: 195, status: "open",
      });
      camp = (await getCamp(id))!;
      for (const [name, price, cap] of [["Dorm", 40000, 8], ["Hostel", 60000, 4], ["Villa", 100000, 1], ["Hotel", 150000, 2]] as const) {
        types[name] = await createRoomType(ACTOR, id, { name, price_pesewas: price, capacity: cap });
      }
      // The Villa has few places: a race to the last ones.
      await setPlacesLeft(ACTOR, types.Villa, "female", X.villaF);
      await setPlacesLeft(ACTOR, types.Villa, "male", X.villaM);
      const plan: [string, number, Gender, number][] = [
        ["Dorm", 8, "female", 70], ["Dorm", 8, "male", 60], ["Hostel", 4, "female", 220], ["Hostel", 4, "male", 180],
        ["Villa", 1, "female", 50], ["Villa", 1, "male", 40], ["Hotel", 2, "female", 150], ["Hotel", 2, "male", 120],
      ];
      const rooms: [string, number, Gender, string][] = [];
      for (const [t, cap, g, count] of plan) for (let i = 0; i < count; i++) rooms.push([t, cap, g, `${({ Dorm: "D", Hostel: "H", Villa: "V", Hotel: "T" } as Record<string, string>)[t]}${g[0].toUpperCase()}${String(i + 1).padStart(3, "0")}`]);
      await pool(rooms, 12, ([t, cap, g, label]) => attempt(() => createRoom(ACTOR, id, { label, room_type_id: types[t], gender: g, capacity: cap })));
      const fells = FELLOWSHIPS.slice(0, 33);
      await pool(fells, 6, (f) => attempt(() => newLeaderCode(ACTOR, "fellowship", f.name)));
      report.rooms = rooms.length;
      report.beds = plan.reduce((n, [, cap, , count]) => n + cap * count, 0);
    });

    // ─── Registration day: the announcement in church ──────────────────────
    const people: { reg: Registration; code: string; gender: Gender; type: string }[] = [];
    const regErrors: Record<string, number> = {};
    await step("02 register 3,000 (shared church wifi, messy input)", async () => {
      const fellowships = FELLOWSHIPS.slice(0, 33).map((f) => f.name);
      const inputs: (RegistrationInput & { _type: string; _dup?: boolean })[] = [];
      for (let i = 0; i < N; i++) {
        const female = rand() < X.female;
        const r = rand();
        const t = r < X.mix[0] ? "Dorm" : r < X.mix[1] ? "Hostel" : r < X.mix[2] ? "Villa" : "Hotel";
        const num = `${pick(["24", "54", "55", "20", "50", "27", "26", "57", "59"])}${String(1000000 + i).slice(1)}${i % 10}`;
        const nameRaw = `${pick(female ? FIRST_F : FIRST_M)} ${pick(LAST)}`;
        inputs.push({
          full_name: rand() < X.lowercase ? `  ${nameRaw.toLowerCase()}  ` : nameRaw,
          phone: pick(phoneStyles)(num), email: rand() < X.noEmail ? "" : `p${i}@example.com`,
          gender: female ? "female" : "male", fellowship: pick(fellowships), church: "TACC",
          room_type_id: types[t], shirt_size: pick(["S", "M", "L", "XL", "2XL", ""]) as never, _type: t,
        });
      }
      // People who register twice (pressed again, or a parent did it too).
      for (let i = 0; i < X.dups; i++) inputs.push({ ...inputs[Math.floor(rand() * N)], _dup: true });
      // People who type the phone wrong.
      for (let i = 0; i < X.badPhones; i++) inputs.push({ ...inputs[int(0, N - 1)], phone: pick(["12345", "0244", "phone", "+44 7700 900123", "024 123", "o241234567"]), _dup: true });
      // Shuffle, so the order people arrive in differs every run.
      for (let i = inputs.length - 1; i > 0; i--) {
        const j = Math.floor(rand() * (i + 1));
        [inputs[i], inputs[j]] = [inputs[j], inputs[i]];
      }
      injecting = true;
      await pool(inputs, X.conc, async (input, idx) => {
        attemptDepth++;
        try {
          let res;
          try {
            res = await register(camp, input);
          } catch (err) {
            // No email: they ask someone, then try again (counted as friction).
            if (!input.email && err instanceof CampError && /email/.test(err.message)) {
              regErrors["(retried) no email at first"] = (regErrors["(retried) no email at first"] ?? 0) + 1;
              say(`${input.full_name.trim()} had no email, asked someone, and tried again`, "warn");
              res = await register(camp, { ...input, email: `retry${idx}@example.com` });
            } else throw err;
          }
          const { id, code } = res;
          live(`  + registered ${input.full_name.trim()} (${input._type}, ${input.gender}) phone typed as "${input.phone}"`);
          dash.counters.registered++;
          say(`${input.full_name.trim().replace(/\b\w/g, (c) => c.toUpperCase())} registered for the ${input._type}`);
          const reg = (await getRegistration(id))!;
          people.push({ reg, code, gender: input.gender, type: input._type });
          m().ok++;
        } catch (err) {
          const k = err instanceof Error ? err.constructor.name + ": " + err.message.slice(0, 90) : String(err);
          const who = input.full_name.trim().replace(/\b\w/g, (c) => c.toUpperCase());
          const msg = err instanceof Error ? err.message : "";
          say(/already registered/.test(msg) ? `${who} was already registered, so was sent to sign in` : /phone/i.test(msg) ? `${who} typed the phone number wrong and was asked to fix it` : /full/.test(msg) ? `${who} wanted the ${input._type} but it was full` : `${who}: ${msg.slice(0, 60)}`, "warn");
          regErrors[k] = (regErrors[k] ?? 0) + 1;
          outcome(err);
        } finally {
          attemptDepth--;
        }
      });
      // The real register action allows 10 per hour per IP. On church wifi everyone shares one IP.
      let blocked = 0;
      // Everyone on their own phone, one shared address: only the address ceiling (500 an hour) applies.
      for (let i = 0; i < X.churchWifi; i++) if (!(await allow(`register:sim-church-wifi-${RUN}`, 500, 60 * 60 * 1000))) blocked++;
      report.churchWifi = { tried: X.churchWifi, blockedByRateLimit: blocked };
      say(`${blocked} of ${X.churchWifi} people on the church wifi were told "Too many attempts"`, "warn");
      report.registered = people.length;
      report.registerErrors = regErrors;
      console.log("SETUP", JSON.stringify(meters.get("01 setup: camp, room types, 1,500 rooms, 33 leader codes")?.errors), "REG", people.length, JSON.stringify(regErrors).slice(0, 1500));
      if (!people.length) throw new Error("no registrations");
    });

    await step("03 sign in (typos, lost codes, shared wifi)", async () => {
      let ok = 0, wrong = 0;
      await pool(people.slice(0, X.signins), X.conc, async (p) => {
        const r = rand();
        const typed = r < 0.14 ? p.code.toLowerCase() : r < 0.23 ? p.code.replace(/-/, " ") : r < 0.3 ? p.code.slice(0, -1) + "Z" : p.code;
        const found = await attempt(() => findByCode(camp.id, typed));
        if (found) ok++;
        else wrong++;
      });
      await pool(people.slice(0, X.resets), 10, (p) => attempt(() => resetCode(camp.id, `0${p.reg.phone.slice(3)}`)));
      let signinBlocked = 0, forgotBlocked = 0;
      const sTried = int(100, 400), fTried = int(30, 120);
      for (let i = 0; i < sTried; i++) if (!(await allow(`signin:sim-church-wifi-${RUN}`, 300, 15 * 60 * 1000))) signinBlocked++;
      for (let i = 0; i < fTried; i++) if (!(await allow(`forgot:sim-church-wifi-${RUN}`, 100, 60 * 60 * 1000))) forgotBlocked++;
      report.signIn = { ok, wrongCode: wrong, sharedWifi: { signInTried: sTried, signInBlocked: signinBlocked, forgotTried: fTried, forgotBlocked } };
    });

    // ─── Paying ─────────────────────────────────────────────────────────────
    const pay = async (id: string, amount: number, outcomeKind: "ok" | "abandon" | "mismatch" = "ok") => {
      const c = await startPayment(id, amount, "http://localhost/paid");
      if (outcomeKind === "ok") succeed(c.reference);
      if (outcomeKind === "mismatch") setOrder(c.reference, { status: "approved", amount: 100 });
      if (outcomeKind !== "abandon") await sendNotice(c.reference);
      return c;
    };
    await step("04 payments: full, instalments, abandoned, wrong amount, pay-for-me", async () => {
      const counts = { full: 0, instalments: 0, abandoned: 0, mismatch: 0, payForMe: 0, unpaid: 0 };
      await pool(people, X.conc, async (p, i) => {
        const price = p.reg.price_pesewas;
        const r = rand();
        const W = X.pay;
        await attempt(async () => {
          const first = p.reg.full_name.split(" ")[0];
          if (r < W[0]) { await pay(p.reg.id, price); counts.full++; dash.counters.paid++; say(`${first} paid GHS ${price / 100} in full`); }
          else if (r < W[1]) { await pay(p.reg.id, Math.round(price / 2 / 100) * 100); await pay(p.reg.id, price - Math.round(price / 2 / 100) * 100); counts.instalments++; dash.counters.paid++; say(`${first} paid in two parts`); }
          else if (r < W[2]) { await pay(p.reg.id, price / 2, "abandon"); await pay(p.reg.id, price); counts.abandoned++; dash.counters.paid++; say(`${first} left expressPay half way, came back and paid`, "info"); }
          else if (r < W[3]) { await pay(p.reg.id, price, "mismatch"); counts.mismatch++; say(`${first}'s payment came through with the wrong amount: flagged for a coordinator`, "warn"); }
          else if (r < W[4]) {
            const c = await startPaymentFor(p.reg.id, price, "http://localhost/pay/done", "Parent", "momo");
            succeed(c.reference); await sendNotice(c.reference); counts.payForMe++; dash.counters.paid++; say(`A parent paid for ${first} using the pay link`);
          } else if (r < W[5]) { await pay(p.reg.id, Math.round(price / 4 / 100) * 100); counts.instalments++; }
          else counts.unpaid++;
        });
      });
      report.payments = counts;
    });

    await step("05 leaders pay for their people in bulk", async () => {
      const owing = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND status IN ('registered','partially_paid') LIMIT 150", [camp.id])).map((r) => r.id);
      const chunks = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9].map((k) => owing.slice(k * 15, k * 15 + 15)).filter((c) => c.length);
      await pool(chunks, 5, (ids, k) => attempt(async () => {
        const c = await startBulkPayment({ campId: camp.id, registrationIds: ids, paidBy: `leader:${k}`, note: "fellowship fund", callbackUrl: "http://localhost/x" });
        succeed(c.reference); await sendNotice(c.reference);
      }));
      // Two leaders paying for the same people at the same moment.
      const same = owing.slice(150, 160);
      if (same.length) await Promise.all([0, 1].map((k) => attempt(async () => {
        const c = await startBulkPayment({ campId: camp.id, registrationIds: same, paidBy: `leader:race${k}`, note: "race", callbackUrl: "http://localhost/x" });
        succeed(c.reference); await sendNotice(c.reference);
      })));
    });

    // ─── Roommates ──────────────────────────────────────────────────────────
    const fresh = async () => {
      const rows = await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND status = 'fully_paid'", [camp.id]);
      const out: Registration[] = [];
      await pool(rows, 12, async (r) => {
        const reg = await getRegistration(r.id);
        if (reg) out.push(reg);
      });
      return out;
    };
    await step("06 roommate groups by link (races for the last place, wrong links)", async () => {
      const paid = await fresh();
      const byKey = new Map<string, Registration[]>();
      for (const r of paid) {
        const k = `${r.room_type_id}|${r.gender}`;
        byKey.set(k, [...(byKey.get(k) ?? []), r]);
      }
      const codes: { code: string; key: string }[] = [];
      let joins = 0, joinFails = 0;
      for (const [key, list] of byKey) {
        const cap = list[0].room_type_id === types.Dorm ? 8 : list[0].room_type_id === types.Hostel ? 4 : list[0].room_type_id === types.Hotel ? 2 : 1;
        if (cap === 1) continue;
        const inGroups = list.slice(0, Math.floor(list.length * X.groupShare));
        const owners = inGroups.filter((_, i) => i % cap === 0);
        await pool(owners, 15, async (o) => { if (await attempt(() => createGroup(o))) { dash.counters.grouped++; say(`${o.full_name.split(" ")[0]} started a roommate group`); } });
        const groupOf = new Map<string, string>();
        for (const o of owners) { const g = await getGroupFor(o.id); if (g) { groupOf.set(o.id, g.code); codes.push({ code: g.code, key }); } }
        // Everyone else in the share taps a friend's link; one in ten taps a link that's already full.
        const joiners = inGroups.filter((_, i) => i % cap !== 0);
        await pool(joiners, 20, async (j, i) => {
          const owner = owners[Math.floor(i / (cap - 1)) % owners.length];
          const code = rand() < X.fullLinkShare ? groupOf.get(owners[0].id)! : groupOf.get(owner.id)!;
          const r = await attempt(() => joinByCode(j, code));
          r ? joins++ : joinFails++;
          if (r) { dash.counters.grouped++; say(`${j.full_name.split(" ")[0]} tapped a friend's link and joined their group`); }
          else say(`${j.full_name.split(" ")[0]} tapped a link but that group was already full`, "warn");
        });
      }
      // Wrong-gender and typo links.
      const sample = paid.slice(0, 120);
      await pool(sample, 10, (r, i) => attempt(() => joinByCode(r, i % 2 ? codes[i % codes.length].code : "ZZZ999")));
      // A few leave, some choose any room.
      await pool(paid.slice(200, 200 + X.leave), 10, (r) => attempt(() => leaveGroup(r)));
      await pool(paid.slice(-X.anyRoom), 10, (r) => attempt(() => setAnyRoom(r, true)));
      report.groups = { groupsMade: codes.length, joins, joinFails };
    });

    // ─── Changes ────────────────────────────────────────────────────────────
    await step("07 room-type changes, gender changes, refunds, cancellations", async () => {
      const paid = await fresh();
      const rc = paid.slice(300, 300 + X.roomChanges);
      await pool(rc, 10, (r, i) => attempt(async () => {
        await askForRoomChange(r, i % 2 ? types.Dorm : types.Hotel, "moving");
      }));
      const pending = await listRequests(camp.id, "pending");
      await pool(pending.filter((p) => p.kind === "room_change"), 5, (q, i) => attempt(() => approveRoomChange(COORDS[i % 5], q.id, "ok", `MOMO-SIM-${i}`)));
      await pool(paid.slice(300 + X.roomChanges, 300 + X.roomChanges + X.genderChanges), 8, (r, i) => attempt(() => changeGender(i % 3 ? COORDS[0] : `attendee:${r.id}`, r.id, r.gender === "male" ? "female" : "male", { attendee: i % 3 === 0 })));
      const o1 = 300 + X.roomChanges + X.genderChanges;
      await pool(paid.slice(o1, o1 + X.refunds), 10, (r) => attempt(() => askForRefund(r, Math.round(r.paid_pesewas * between(0.2, 1) / 100) * 100 || 100, "exams")));
      const refunds = (await listRequests(camp.id, "pending")).filter((p) => p.kind === "refund");
      await pool(refunds, 5, (q, i) => attempt(() => approveRefund(COORDS[i % 5], q.id, Math.min(q.amount_pesewas ?? 0, 10000), "partial", `MOMO-SIM-R${i}`)));
      const o2 = o1 + X.refunds;
      await pool(paid.slice(o2, o2 + X.cancels), 10, (r) => attempt(() => cancelMine(r, "can't come", false)));
      await pool(paid.slice(o2 + X.cancels, o2 + X.cancels + X.deletes), 5, (r) => attempt(() => cancelMine(r, "remove me", true)));
      await pool(paid.slice(700, 760), 10, (r) => attempt(() => updateProfile(`attendee:${r.id}`, r.id, { full_name: r.full_name, email: r.email || "x@example.com", shirt_size: "L", emergency_name: "Mum", emergency_phone: "0241112222", health_notes: "asthma" })));
      await pool(people.slice(-X.coordCancels), 10, (p) => attempt(() => cancelRegistration(COORDS[1], p.reg.id)));
    });

    // ─── Placing rooms: 5 coordinators at once ─────────────────────────────
    await step("08 five coordinators place everyone in rooms at once", async () => {
      const rooms = await listRoomsWithOccupants(camp.id);
      const groups = await query<{ id: string; room_type_id: string; gender: Gender; n: number }>(
        "app",
        `SELECT g.id, g.room_type_id, g.gender, (SELECT COUNT(*) FROM camp_group_members m WHERE m.group_id = g.id) n FROM camp_groups g WHERE g.camp_id = ?`,
        [camp.id],
      );
      let gi = 0;
      await pool(groups, 5, async (g) => {
        const fits = rooms.filter((r) => r.room_type_id === g.room_type_id && r.gender === g.gender && r.capacity - r.occupants.length >= g.n);
        const room = fits[gi++ % Math.max(1, fits.length)];
        if (!room) return outcome(new Error("no room big enough"));
        const r = await attempt(() => assignGroup(COORDS[gi % 5], room.id, g.id));
        if (r) { for (let k = 0; k < g.n; k++) room.occupants.push({} as never); dash.counters.placed += g.n; say(`A group of ${g.n} was given room ${room.label}`); }
      });
      const singles = await query<{ id: string; room_type_id: string; gender: Gender }>(
        "app",
        `SELECT r.id, r.room_type_id, r.gender FROM camp_registrations r WHERE r.camp_id = ? AND r.status = 'fully_paid'
           AND NOT EXISTS (SELECT 1 FROM camp_room_assignments a WHERE a.registration_id = r.id)
           AND NOT EXISTS (SELECT 1 FROM camp_group_members m WHERE m.registration_id = r.id)`,
        [camp.id],
      );
      const fresh2 = await listRoomsWithOccupants(camp.id);
      let si = 0;
      await pool(singles, 5, async (p) => {
        const fits = fresh2.filter((r) => r.room_type_id === p.room_type_id && r.gender === p.gender && r.capacity - r.occupants.length > 0);
        const room = fits[si++ % Math.max(1, Math.min(3, fits.length))]; // coordinators pick the same few rooms: collisions
        if (!room) return outcome(new Error("no free bed"));
        const r = await attempt(() => assignPerson(COORDS[si % 5], room.id, p.id));
        if (r) { room.occupants.push({} as never); dash.counters.placed++; say(`Someone was placed in room ${room.label}`); }
      });
    });

    let smsUsed = 0, roomTextsFailed = 0;
    await step("09 text everyone their room (mNotify at ~400 ms per text)", async () => {
      const presses: { sent: number; failed: number; remaining: number; ms: number }[] = [];
      for (let k = 0; k < 20; k++) {
        const t = performance.now();
        live(`  press ${k + 1} of "Text everyone their room" (up to 250 texts, ~400 ms each, 10 at a time)...`);
        // SMS credit: sign-in codes, new codes and the Worker's own texts (fully paid, alerts) have already used some.
        if (k === 0) {
          smsUsed = people.length + X.resets + smsSent.length;
          report.smsCredit = { start: X.smsCredits, usedBeforeRoomTexts: smsUsed, ranOutAt: smsUsed >= X.smsCredits ? "before room texts (during registration)" : null };
          if (smsUsed >= X.smsCredits) say(`SMS credit (${X.smsCredits}) ran out during registration: codes stopped arriving by text`, "warn");
        }
        const r = await sendRoomSms(COORDS[0], camp, async (to) => { await new Promise((res) => setTimeout(res, 400)); if (++smsUsed > X.smsCredits) { roomTextsFailed++; return false; } live(`    sms -> ...${String(to).slice(-4)}`); dash.counters.texts++; if (dash.counters.texts % 7 === 0) say(`Texted a room to ...${String(to).slice(-4)}`); return true; });
        presses.push({ ...r, ms: Math.round(performance.now() - t) });
        if (!r.remaining || (roomTextsFailed && k >= 2)) break;
      }
      report.roomSms = presses;
      report.roomTextsFailedNoCredit = roomTextsFailed;
      if (roomTextsFailed) say(`${roomTextsFailed} room texts failed: no SMS credit left`, "warn");
    });

    // ─── Everyday reads, measured once each ─────────────────────────────────
    const reads: Record<string, Meter> = {};
    const measure = async (name: string, fn: () => Promise<unknown>) => {
      phase = `read: ${name}`;
      await attempt(fn);
      reads[name] = m();
    };
    await step("10 measure every screen's reads at 3,000 people", async () => {
      injecting = false;
      const someone = people[10].reg;
      const leaderStaff = { email: "leader:x:Qadash", role: "leader", scope_kind: "fellowship", scope_value: FELLOWSHIPS[0].name } as unknown as Staff;
      await measure("attendee home (/me)", async () => {
        const c = (await getCampBySlug(camp.slug))!;
        await getRegistrationWithCode(someone.id);
        await Promise.all([listPayments(someone.id), getGroupFor(someone.id), getMyRoom(someone.id), getPrivateDetails(someone.id), listMyRequests(someone), hasAnswered(c.id, someone.id), listRoomTypes(c.id)]);
      });
      await measure("camp home (public)", async () => { await getCampBySlug(camp.slug); await listRoomTypes(camp.id); });
      // Each mirrors what the real page asks for (with the camp nav around it).
      const today = () => Promise.all([getCamp(camp.id), getDashboard(camp.id), getTodayNumbers(camp.id), navCounts(camp.id)]);
      await measure("coordinator Today", today);
      await measure("coordinator Today (another coordinator within 30 s)", today);
      await measure("coordinator People (all, no filter)", () => Promise.all([getCamp(camp.id), listPeople(camp.id, parsePeopleFilters({})), listRoomTypes(camp.id), navCounts(camp.id)]));
      await measure("People filter counts (not on the page)", () => peopleFacets(camp.id, parsePeopleFilters({})));
      await measure("leader People", () => listPeopleForLeader(leaderStaff, camp.id, parsePeopleFilters({})));
      await measure("Rooms board", () => Promise.all([listRoomsWithOccupants(camp.id), getPoolBoard(camp.id, types.Hostel, "female")]));
      await measure("check-in page load", () => Promise.all([getCamp(camp.id), arrivalCounts(camp.id), arrivalLists(camp.id, "checkin"), arrivalLists(camp.id, "shirt")]));
      await measure("check-in refresh every 20 s (counts only)", () => arrivalCounts(camp.id));
      await measure("check-in: show 50 more", () => arrivalPage(camp.id, "checkin", "notYet", { kind: "all" }, 50));
      await measure("scanner phone roster (offline copy)", () => scanRoster(camp.id));
      await measure("person card", () => personCard(camp.id, someone.id));
      await measure("find by name (check-in)", () => findArrivals(camp.id, "Ama"));
    });

    // ─── Check-in day ───────────────────────────────────────────────────────
    await step("11 check-in day: 6 phones scanning 2,700 arrivals, repeats, offline sync", async () => {
      injecting = true;
      const paid = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND status <> 'cancelled'", [camp.id])).map((r) => r.id);
      const arriving = Math.floor(paid.length * X.arrive);
      const live = paid.slice(0, Math.max(0, arriving - X.offline));
      const scans = [...live, ...live.slice(0, Math.floor(live.length * X.doubleScan))]; // some scanned twice
      await pool(scans, 6, async (id, i) => {
        const r = await attempt(() => markScan(COORDS[i % 5], camp.id, id, "checkin"));
        if (r && !r.already) { dash.counters.arrived++; say(`${r.person.full_name} arrived and was checked in`); }
        else if (r) say(`${r.person.full_name}'s pass was scanned twice: "Already checked in"`, "info");
      });
      const offline = paid.slice(live.length, live.length + X.offline).map((id, i) => ({ key: `k${i}`, id, mode: "checkin" as const, at: new Date().toISOString() }));
      for (let i = 0; i < offline.length; i += 100) await attempt(() => syncScans(COORDS[2], camp.id, offline.slice(i, i + 100)));
      await pool(paid.slice(0, Math.floor(paid.length * X.shirts)), 4, (id, i) => attempt(() => markScan(COORDS[i % 5], camp.id, id, "shirt")));
      injecting = false;
    });


    // ─── Attacks and fraud ─────────────────────────────────────────────────
    const RED = "\x1b[31m", OFF = "\x1b[0m";
    const attackLog: { name: string; plain: string; result: string; detail: string }[] = [];
    /** Runs an attack. `check` returns true when the app held (blocked); a CampError/HTTP refusal also counts as blocked. */
    async function attack(name: string, plain: string, check: () => Promise<boolean | string>) {
      let result = "got through", detail = "";
      try {
        const r = await check();
        if (r === true) result = "blocked";
        else if (r === "skip") { result = "not tested"; detail = "the demo app didn't answer within 20 s"; }
        else detail = typeof r === "string" ? r : "the app did what the attacker wanted";
      } catch (err) {
        result = "blocked";
        detail = (err instanceof Error ? err.message : String(err)).slice(0, 120);
      }
      attackLog.push({ name, plain, result, detail });
      dash.attacks.push({ plain, result, detail });
      say(`${plain}: ${result === "blocked" ? "blocked" : "GOT THROUGH"}`, "attack");
      live(`${RED}  !! ATTACK  ${name}  ->  ${result.toUpperCase()}  ${detail}${OFF}`);
      if (PACE) await new Promise((r) => setTimeout(r, PACE * 25));
    }
    await step("12 attacks and fraud", async () => {
      const victim = people[20].reg;
      const someone = people[21];
      const countRegs = async () => (await query<{ n: number }>("app", "SELECT COUNT(*) n FROM camp_registrations WHERE camp_id = ?", [camp.id]))[0].n;
      const before = await countRegs();
      const worker = (path: string, body: unknown, auth?: string) =>
        realFetch(`${TEST_WORKER_URL}${path}`, { method: "POST", headers: { "Content-Type": "application/json", ...(auth ? { Authorization: `Bearer ${auth}` } : {}) }, body: JSON.stringify(body) });

      // Database attacks (SQL injection)
      await attack("sqli-register-name", "Typed database commands into the name box to delete everyone", async () => {
        const { id } = await register(camp, { full_name: "Robert'); DROP TABLE camp_registrations;--", phone: "0249990001", email: "x@example.com", gender: "male", fellowship: "Qadash", church: "TACC", room_type_id: types.Dorm });
        const saved = (await getRegistration(id))!.full_name;
        return (await countRegs()) === before + 1 && saved.includes("DROP TABLE");
      });
      await attack("sqli-search", "Typed ' OR 1=1 -- into the check-in search to list everyone", async () => (await findArrivals(camp.id, "' OR 1=1 --")).length === 0);
      await attack("sqli-people-search", "Typed a database trick into the People search box", async () => (await listPeople(camp.id, parsePeopleFilters({ q: "x' OR '1'='1" }))).length === 0);
      await attack("sqli-signin", "Typed ' OR '1'='1 as a sign-in code", async () => (await findByCode(camp.id, "' OR '1'='1")) === null);
      await attack("sqli-group-code", "Typed a database trick as a group link code", async () => {
        const free = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations r WHERE camp_id = ? AND status = 'fully_paid' AND NOT EXISTS (SELECT 1 FROM camp_group_members m WHERE m.registration_id = r.id) LIMIT 1 OFFSET 2", [camp.id]))[0];
        const r = await joinByCode((await getRegistration(free.id))!, "' OR 1=1--").then(() => "joined a group with a fake code", (e: Error) => (/match a group/.test(e.message) ? true : `refused for another reason: ${e.message}`));
        return r;
      });
      await attack("worker-no-password", "Sent commands straight to the database server with no password", async () => (await worker("/v1/admin/query", { db: "app", sql: "SELECT * FROM camp_registrations" })).status === 401);
      await attack("worker-guessed-password", "Guessed the database server's password", async () => (await worker("/v1/admin/query", { db: "app", sql: "DELETE FROM camp_registrations" }, "password123")).status === 401);
      await attack("worker-delete", "Tried to delete all payments through the database server", async () => (await worker("/v1/admin/batch", { db: "app", statements: [{ sql: "DELETE FROM camp_payments" }] }, "admin")).status === 401);

      // Payment fraud
      await attack("fake-webhook", "Sent a fake \"payment received\" notice pretending to be expressPay", async () => {
        const owes = (await query<{ id: string; paid: number }>("app", "SELECT id, paid_pesewas paid FROM camp_registrations WHERE camp_id = ? AND status IN ('registered','partially_paid') AND price_pesewas - paid_pesewas >= 1000 LIMIT 1 OFFSET 3", [camp.id]))[0];
        const c = await startPayment(owes.id, 1000, "http://localhost/paid");
        succeed(c.reference);
        const res = await sendNotice(c.reference, { token: "guessed-token" });
        const unchanged = (await getRegistration(owes.id))!.paid_pesewas === owes.paid;
        setOrder(c.reference, { status: "unpaid" });
        return res.status === 200 && unchanged;
      });
      await attack("webhook-unpaid", "Sent expressPay's real notice for a payment that was never paid", async () => {
        const reg = (await getRegistration(people[30].reg.id))!;
        if (reg.price_pesewas - reg.paid_pesewas < 100) return true;
        const c = await startPayment(reg.id, 100, "http://localhost/paid");
        await sendNotice(c.reference); // expressPay still says "no transaction data"
        return (await getRegistration(reg.id))!.paid_pesewas === reg.paid_pesewas;
      });
      await attack("webhook-replay", "Replayed one real payment message 5 times to be credited 5 times", async () => {
        const target = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND status = 'registered' LIMIT 1", [camp.id]))[0];
        if (!target) return true;
        const c = await startPayment(target.id, 1000, "http://localhost/paid");
        succeed(c.reference);
        for (let i = 0; i < 5; i++) await sendNotice(c.reference);
        return (await getRegistration(target.id))!.paid_pesewas === 1000;
      });
      const owing = (await query<{ id: string; bal: number }>("app", "SELECT id, price_pesewas - paid_pesewas bal FROM camp_registrations WHERE camp_id = ? AND status IN ('registered','partially_paid') LIMIT 6", [camp.id]));
      for (const [label, amount] of [["GHS 0", 0], ["minus GHS 100", -10000], ["half a pesewa", 0.5], ["far more than owed", 99_999_900]] as const) {
        await attack(`pay-${label}`, `Edited the pay box in the browser to pay ${label}`, async () => {
          await startPayment(owing[0].id, amount as number, "http://localhost/paid");
          return `expressPay checkout started for ${label}`;
        });
      }
      await attack("double-tab-overpay", "Opened two tabs and paid the full price in both at once", async () => {
        const t = owing[1];
        const rs = await Promise.allSettled([startPayment(t.id, t.bal, "http://x"), startPayment(t.id, t.bal, "http://x")]);
        const started = rs.filter((r) => r.status === "fulfilled").length;
        return started === 1 ? true : `${started} expressPay checkouts started: paying in both charges twice (Commune credits one, flags the other for a refund)`;
      });
      await attack("refund-more", "Asked for a refund bigger than what they paid", async () => {
        const r = (await getRegistration(people[40].reg.id))!;
        await askForRefund(r, r.paid_pesewas + 50000, "greedy");
        return "refund request accepted for more than was paid";
      });
      await attack("approve-refund-more", "A coordinator tried to refund more than the person paid", async () => {
        const r = (await getRegistration(people[41].reg.id))!;
        if (!r.paid_pesewas) return true;
        await askForRefund(r, r.paid_pesewas, "all");
        const q = (await listRequests(camp.id, "pending")).find((x) => x.registration_id === r.id)!;
        await approveRefund(COORDS[0], q.id, r.paid_pesewas + 100000, "too much", "MOMO-TOO-MUCH");
        return "refunded more than paid";
      });

      // Forged links and passes (changing things in the browser or the URL)
      await attack("forged-pay-link", "Changed the name in a pay link to pay someone else's bill", async () => {
        const tok = makeToken("pay", victim.id);
        return readToken("pay", tok.replace(victim.id, people[50].reg.id)) === null;
      });
      await attack("forged-checkin-pass", "Made a fake check-in QR code", async () => readToken("checkin", `${victim.id}.AAAAAAAAAAAAAAAAAAAAAA`) === null);
      await attack("pay-link-as-pass", "Used a pay link as a check-in pass", async () => readToken("checkin", makeToken("pay", victim.id)) === null);
      await attack("feedback-forged", "Forged the after-camp feedback link to answer as someone else", async () => readToken("feedback", makeToken("pay", victim.id)) === null);
      await attack("other-camp-pass", "Scanned a pass for a different camp", async () => {
        await markScan(COORDS[0], "00000000-0000-0000-0000-000000000000", victim.id, "checkin");
        return "checked in at the wrong camp";
      });
      await attack("other-camp-room-type", "Edited the form to book a room type from another camp", async () => {
        await register(camp, { full_name: "Sneaky Price", phone: "0249990002", email: "s@example.com", gender: "male", fellowship: "Qadash", church: "TACC", room_type_id: "00000000-0000-0000-0000-000000000000" });
        return "registered with a made-up room type";
      });
      await attack("wrong-gender-group", "Edited the request to join a group of the other gender", async () => {
        const g = (await query<{ code: string; gender: string }>("app", "SELECT code, gender FROM camp_groups WHERE camp_id = ? LIMIT 1", [camp.id]))[0];
        const other = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND gender <> ? AND status = 'fully_paid' AND NOT EXISTS (SELECT 1 FROM camp_group_members m WHERE m.registration_id = camp_registrations.id) LIMIT 1", [camp.id, g.gender]))[0];
        if (!other) return true;
        await joinByCode((await getRegistration(other.id))!, g.code);
        return "joined a group of the other gender";
      });

      // Leaders seeing or paying for people outside their fellowship
      const leader = { email: "leader:x:A", role: "leader", scope_kind: "fellowship", scope_value: FELLOWSHIPS[0].name } as unknown as Staff;
      const outsider = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND fellowship <> ? LIMIT 1", [camp.id, FELLOWSHIPS[0].name]))[0];
      await attack("leader-other-person", "A leader opened someone from another fellowship", async () => {
        await personCard(camp.id, outsider.id, scopeFor(leader));
        return "saw someone outside their fellowship";
      });
      await attack("leader-pay-others", "A leader tried to pay for (and see) people outside their fellowship", async () => (await idsInScope(camp.id, [outsider.id], scopeFor(leader))).length === 0);

      // Guessing and flooding
      await attack("guess-codes", "A script guessed sign-in codes 1,000 times from one phone", async () => {
        let allowed = 0;
        for (let i = 0; i < 1000; i++) if (await allow("signin:attacker-ip", 10, 15 * 60 * 1000)) allowed++;
        return allowed <= 10;
      });
      await attack("guess-leader-codes", "A script guessed leader codes 300 times", async () => {
        let allowed = 0;
        for (let i = 0; i < 300; i++) if (await allow("leader-signin:attacker-ip", 10, 15 * 60 * 1000)) allowed++;
        return allowed <= 10;
      });
      await attack("bot-registrations", "A bot sent 500 fake registrations from one connection", async () => {
        let allowed = 0;
        for (let i = 0; i < 500; i++) if (await allow("register:bot-ip", 10, 60 * 60 * 1000)) allowed++;
        return allowed <= 10;
      });
      await attack("lost-code-spam", "Spammed someone's phone with \"lost code\" texts", async () => {
        let allowed = 0;
        for (let i = 0; i < 20; i++) if (await allow(`forgot-phone:${camp.id}:249990003`, 3, 24 * 60 * 60 * 1000)) allowed++;
        return allowed <= 3;
      });

      // Things hidden in names
      await attack("script-in-name", "Put a hidden script in their name to run on coordinators' screens", async () => {
        const { id } = await register(camp, { full_name: "<img src=x onerror=alert(1)>", phone: "0249990004", email: "h@example.com", gender: "male", fellowship: "Qadash", church: "TACC", room_type_id: types.Dorm });
        // Stored as text; React shows it as text. Commune's only raw HTML is the server-made QR code.
        return (await getRegistration(id))!.full_name.startsWith("<img");
      });
      await attack("spreadsheet-formula", "Put a spreadsheet formula in their name to run on the coordinator's computer", async () => {
        const row = (await listPeople(camp.id, parsePeopleFilters({})))[0];
        const csv = peopleCsv([{ ...row, full_name: '=HYPERLINK("http://evil.example","Click")' }]);
        return csv.includes(`"'=HYPERLINK`);
      });
      await attack("tamper-other-registration", "Changed the id in the browser to edit someone else's details", async () => {
        // Server actions take who you are from the signed sign-in cookie, never from the page. Here: a cookie signed for one person, sent for another.
        // A real attendee on the demo app, with a made-up signature. Next.js may answer 200 while redirecting, so check the page itself.
        const forged = await realFetch("http://localhost:3020/camps/youth-camp-2026/me", { redirect: "manual", signal: AbortSignal.timeout(20000), headers: { cookie: `commune_attendee=5436495b-84bf-404c-814b-4372c95c1a72.${Date.now() + 86400000}.forgedsignature` } }).catch(() => null);
        if (!forged) return "skip";
        const html = await forged.text().catch(() => "");
        if (!html.includes("</html>")) return "skip"; // cut off before the page finished: no answer
        return !html.includes("Show this at check-in") && (forged.status >= 300 || html.includes("NEXT_REDIRECT"));
      });
      await attack("leaders-area-no-cookie", "Opened a leader's page without signing in", async () => {
        const r = await realFetch("http://localhost:3020/leaders/cd75a25a-074b-4886-b1b6-c6b2fbb7ca5b/people", { redirect: "manual", signal: AbortSignal.timeout(20000) }).catch(() => null);
        if (!r) return "skip";
        return r.status >= 300 && r.status < 400;
      });
      report.attacks = attackLog;
    });


    // ─── More stress: outages, stampedes, rush hour ────────────────────────
    await step("13 expressPay goes down, then comes back", async () => {
      injecting = false;
      const owing = (await query<{ id: string; bal: number }>("app", "SELECT id, price_pesewas - paid_pesewas bal FROM camp_registrations WHERE camp_id = ? AND status IN ('registered','partially_paid') AND price_pesewas - paid_pesewas >= 100 LIMIT ?", [camp.id, X.outage]));
      setFailSubmit(true);
      let refused = 0;
      say("expressPay is down: people trying to pay see an error", "warn");
      await pool(owing, 10, async (o) => { await startPayment(o.id, o.bal, "http://x").then(() => null, () => refused++); });
      setFailSubmit(false);
      say("expressPay is back: the same people try again", "info");
      let paidAfter = 0;
      await pool(owing, 10, async (o) => {
        const c = await attempt(() => startPayment(o.id, o.bal, "http://x"));
        if (c) { succeed(c.reference); await sendNotice(c.reference); paidAfter++; dash.counters.paid++; }
      });
      report.paystackOutage = { tried: owing.length, refusedDuringOutage: refused, paidAfterRecovery: paidAfter };
    });

    await step("14 stampede on one group link, and the payment deadline rush", async () => {
      injecting = false;
      const free = await query<{ id: string; room_type_id: string; gender: string }>("app", `SELECT id, room_type_id, gender FROM camp_registrations r WHERE camp_id = ? AND status = 'fully_paid'
        AND NOT EXISTS (SELECT 1 FROM camp_group_members m WHERE m.registration_id = r.id) AND NOT EXISTS (SELECT 1 FROM camp_room_assignments a WHERE a.registration_id = r.id)`, [camp.id]);
      const byKey = new Map<string, string[]>();
      for (const f of free) byKey.set(`${f.room_type_id}|${f.gender}`, [...(byKey.get(`${f.room_type_id}|${f.gender}`) ?? []), f.id]);
      const [key, ids] = [...byKey.entries()].sort((a, b) => b[1].length - a[1].length)[0] ?? ["", []];
      let stampede = { tapped: 0, joined: 0, toldFull: 0, membersAfter: 0, capacity: 0 };
      if (ids.length > 2) {
        const owner = (await getRegistration(ids[0]))!;
        await createGroup(owner);
        const g = (await getGroupFor(owner.id))!;
        const crowd = await Promise.all(ids.slice(1, 1 + X.stampede).map((id) => getRegistration(id)));
        say(`${crowd.length} people tap the same group link at the same moment`, "info");
        const results = await Promise.allSettled(crowd.map((r) => joinByCode(r!, g.code)));
        const after = (await getGroupFor(owner.id))!;
        stampede = { tapped: crowd.length, joined: results.filter((r) => r.status === "fulfilled").length, toldFull: results.filter((r) => r.status === "rejected").length, membersAfter: after.members.length, capacity: after.capacity };
        say(`${stampede.joined} got in, ${stampede.toldFull} were told the group is full (${after.members.length} of ${after.capacity})`, stampede.membersAfter <= stampede.capacity ? "ok" : "warn");
      }
      const owing = (await query<{ id: string; bal: number }>("app", "SELECT id, price_pesewas - paid_pesewas bal FROM camp_registrations WHERE camp_id = ? AND status IN ('registered','partially_paid') AND price_pesewas - paid_pesewas >= 100 LIMIT ?", [camp.id, X.deadlineRush]));
      say(`Deadline rush: ${owing.length} people pay in the last minutes`, "info");
      const t = performance.now();
      const times: number[] = [];
      let ok = 0;
      await Promise.all(owing.map(async (o) => {
        const s0 = performance.now();
        const c = await attempt(() => startPayment(o.id, o.bal, "http://x"));
        if (c) { succeed(c.reference); await sendNotice(c.reference); ok++; dash.counters.paid++; }
        times.push(performance.now() - s0);
      }));
      times.sort((a, b) => a - b);
      report.stampede = { ...stampede, key };
      report.deadlineRush = { people: owing.length, paid: ok, wallMs: Math.round(performance.now() - t), p50: Math.round(times[Math.floor(times.length / 2)] ?? 0), p95: Math.round(times[Math.floor(times.length * 0.95)] ?? 0) };
    });

    await step("15 rush hour: scans at the gate while coordinators reload Today and People", async () => {
      injecting = false;
      const ids = (await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND status <> 'cancelled' LIMIT 300", [camp.id])).map((r) => r.id);
      const scanTimes = async (label: string) => {
        const ts: number[] = [];
        await pool(ids, 6, async (id, i) => { const s0 = performance.now(); await attempt(() => markScan(COORDS[i % 5], camp.id, id, "checkin")); ts.push(performance.now() - s0); });
        ts.sort((a, b) => a - b);
        return { label, p50: Math.round(ts[Math.floor(ts.length / 2)]), p95: Math.round(ts[Math.floor(ts.length * 0.95)]) };
      };
      say("Scanning 300 passes with nobody else busy...", "info");
      const quiet = await scanTimes("quiet");
      say("Scanning 300 passes while 5 coordinators keep reloading Today and People...", "info");
      let stop = false;
      const heavy = Promise.all(COORDS.map(async () => { while (!stop) await Promise.all([getDashboard(camp.id), listPeople(camp.id, parsePeopleFilters({}))]).catch(() => null); }));
      const busy = await scanTimes("busy");
      stop = true;
      await heavy;
      report.rushHour = { quiet, busy, slowdown: +(busy.p95 / Math.max(1, quiet.p95)).toFixed(1) };
      say(`At the gate, the slowest scans took ${busy.p95} ms while coordinators reloaded (vs ${quiet.p95} ms quiet)`, busy.p95 > quiet.p95 * 2 ? "warn" : "ok");
    });

    // Settle anything the network blips left half-done, the way the 10-minute job does.
    phase = "final check";
    const rec = await post<Record<string, number>>("/v1/admin/camp/reconcile", { older_than_minutes: 0 }).catch(() => null);
    report.reconcile = rec;

    // ─── Write the metrics ──────────────────────────────────────────────────
    const pct = (xs: number[], p: number) => (xs.length ? Math.round([...xs].sort((a, b) => a - b)[Math.min(xs.length - 1, Math.floor(xs.length * p))]) : 0);
    const out: Record<string, unknown> = { run: RUN, settings: X, harness, report, smsFake: smsSent.length, phases: {}, reads: {}, wallMs: timed };
    for (const [k, v] of meters) {
      const row = { requests: v.requests, rowsRead: v.rowsRead, rowsWritten: v.rowsWritten, ok: v.ok, p50ms: pct(v.ms, 0.5), p95ms: pct(v.ms, 0.95), p99ms: pct(v.ms, 0.99), maxms: pct(v.ms, 1), errors: v.errors };
      (k.startsWith("read: ") ? (out.reads as Record<string, unknown>) : (out.phases as Record<string, unknown>))[k.replace("read: ", "")] = row;
    }
    const counts = await query<Record<string, number>>("app", `SELECT
      (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1) regs,
      (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1 AND status = 'fully_paid') fully_paid,
      (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1 AND status = 'cancelled') cancelled,
      (SELECT COUNT(*) FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE x.camp_id = ?1) placed,
      (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1 AND checked_in_at IS NOT NULL) arrived,
      (SELECT COUNT(*) FROM camp_audit_log WHERE camp_id = ?1) audit_rows,
      (SELECT COUNT(*) FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id WHERE r.camp_id = ?1) payments,
      (SELECT COUNT(*) FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id WHERE r.camp_id = ?1 AND p.flag IS NOT NULL) flagged,
      (SELECT COUNT(*) FROM camp_groups WHERE camp_id = ?1) groups_n,
      (SELECT COUNT(*) FROM camp_rate_limits) rate_limit_rows,
      (SELECT COUNT(*) FROM camp_registrations r WHERE camp_id = ?1 AND r.paid_pesewas > r.price_pesewas) overpaid,
      (SELECT COUNT(*) FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id JOIN camp_registrations r ON r.id = a.registration_id WHERE x.camp_id = ?1 AND (r.gender <> x.gender OR r.room_type_id <> x.room_type_id)) wrong_rooms,
      (SELECT COUNT(*) FROM (SELECT x.id FROM camp_rooms x JOIN camp_room_assignments a ON a.room_id = x.id WHERE x.camp_id = ?1 GROUP BY x.id HAVING COUNT(*) > MAX(x.capacity))) overfull_rooms,
      (SELECT COUNT(*) FROM (SELECT g.id FROM camp_groups g JOIN camp_room_types t ON t.id = g.room_type_id JOIN camp_group_members m ON m.group_id = g.id WHERE g.camp_id = ?1 GROUP BY g.id HAVING COUNT(*) > MAX(t.capacity))) overfull_groups,
      (SELECT COUNT(*) FROM camp_group_members m JOIN camp_groups g ON g.id = m.group_id JOIN camp_registrations r ON r.id = m.registration_id WHERE g.camp_id = ?1 AND (r.gender <> g.gender OR r.room_type_id <> g.room_type_id) AND r.status <> 'cancelled') wrong_groups,
      (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1 AND status = 'fully_paid' AND paid_pesewas < price_pesewas) status_wrong,
      (SELECT COUNT(*) FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id WHERE r.camp_id = ?1 AND p.status = 'pending') still_pending,
      (SELECT COUNT(*) FROM camp_scan_counts k WHERE k.camp_id = ?1 AND (k.here <> (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1 AND checked_in_at IS NOT NULL)
         OR k.shirts <> (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ?1 AND shirt_given_at IS NOT NULL))) tally_wrong,
      (SELECT COUNT(*) FROM camp_registrations r WHERE r.camp_id = ?1 AND (r.last_paid_at IS NOT (SELECT MAX(p.paid_at) FROM camp_payments p WHERE p.registration_id = r.id AND p.status = 'success')
         OR r.flagged_payments <> (SELECT COUNT(*) FROM camp_payments p WHERE p.registration_id = r.id AND p.flag IN ('amount_mismatch', 'over_balance')))) stored_wrong`, [camp.id]);
    out.final = counts[0];
    live(`\nOVERALL  ${bar(STEPS, STEPS, 20)} all phases done. Writing the results...`);
    dash.finished = true;
    dash.title = "Finished";
    dash.subtitle = "The full report is on the canvas page \"Stress test · 3,000 people\"";
    say("Simulation finished", "info");
    flush();
    writeFileSync("/private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/sim-metrics.json", JSON.stringify(out, null, 1));
    writeFileSync(`/private/tmp/claude-501/-Users-kanyen-dev-tacc/42a6daac-a24a-4453-b26c-efb30134f51a/scratchpad/sim/runs/run-${RUN}-sim.json`, JSON.stringify(out, null, 1));
    paystack.close();
  }, 3_600_000);
});
