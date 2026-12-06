import { HttpError, type AppEnv } from "./util";
import { toPesewas, type Answer } from "./expresspay";

/**
 * Moolre's collections API (docs.moolre.com). A mobile money prompt goes
 * straight to the payer's phone; there is no hosted page and no card.
 *
 *   POST /open/transact/payment → sends the prompt (or asks for an SMS code first, TP14)
 *   POST /open/transact/status  → where one payment stands, by our reference (externalref)
 *
 * Credentials go in headers: X-API-USER and X-API-PUBKEY. Sending money out
 * (refunds, src/camp-payouts.ts) needs the private key (MOOLRE_KEY) instead:
 *
 *   POST /open/transact/validate → whose number it is
 *   POST /open/transact/transfer → sends money from the wallet
 *   POST /open/transact/status   → where that transfer stands
 * Payments are always confirmed by asking status, never by trusting a callback body.
 */

const LIVE = "https://api.moolre.com";
export const apiBase = (env: AppEnv) => (env.MOOLRE_API_URL || LIVE).replace(/\/+$/, "");
export const configured = (env: AppEnv) => Boolean(env.MOOLRE_USER && env.MOOLRE_PUBKEY && env.MOOLRE_ACCOUNT);

export type Channel = "MTN" | "TELECEL" | "AT";
export const CHANNELS: Channel[] = ["MTN", "TELECEL", "AT"];

/** "+233 24 123 4567", "233241234567" or "0241234567" → "0241234567", or null. */
export function localPhone(input: unknown): string | null {
  if (typeof input !== "string") return null;
  let d = input.replace(/[\s\-().]/g, "");
  if (d.startsWith("+")) d = d.slice(1);
  if (d.startsWith("233") && d.length === 12) d = `0${d.slice(3)}`;
  return /^0\d{9}$/.test(d) ? d : null;
}

async function call(env: AppEnv, path: string, body: Record<string, unknown>) {
  if (!configured(env)) throw new HttpError(503, "payments are not set up");
  const res = await fetch(`${apiBase(env)}${path}`, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      Accept: "application/json",
      "X-API-USER": env.MOOLRE_USER!,
      "X-API-PUBKEY": env.MOOLRE_PUBKEY!,
    },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  try {
    data = JSON.parse(text);
  } catch {
    // Not JSON: treated as no answer by the callers.
  }
  return { httpOk: res.ok, data, raw: text.slice(0, 20_000) };
}

/** Codes Moolre documents as "not known yet": never treated as a failure. */
const UNKNOWN = new Set(["PY01", "PY02", "TR01", "TR02", "TP11", "TP18", "APY10", "APY16", "ASL06", "IS30", "SYS500"]);

export type Collect = { state: "sent" } | { state: "otp"; message: string } | { state: "verified" } | { state: "error"; message: string };

/**
 * Sends the MoMo prompt. `otp` is the SMS code, when Moolre asked for one (TP14)
 * and the payer has typed it; the same externalref is used both times.
 */
export async function collect(
  env: AppEnv,
  input: { externalRef: string; phone: string; channel: Channel; amountPesewas: number; otp?: string },
): Promise<Collect> {
  const amount = `${Math.floor(input.amountPesewas / 100)}.${String(input.amountPesewas % 100).padStart(2, "0")}`;
  const { data } = await call(env, "/open/transact/payment", {
    type: 1,
    channel: input.channel,
    currency: "GHS",
    payer: input.phone,
    amount,
    externalref: input.externalRef,
    accountnumber: env.MOOLRE_ACCOUNT,
    reference: "Camp payment",
    ...(input.otp ? { otpcode: input.otp } : {}),
  });
  const status = Number(data.status);
  const code = String(data.code ?? "");
  const message = typeof data.message === "string" ? data.message : "";
  if (status === 1 && code === "TP14") return { state: "otp", message };
  // The code was right and the number is verified, but no prompt has gone out yet: the same request is sent again.
  if (status === 1 && code === "TP17") return { state: "verified" };
  if (status === 1) return { state: "sent" };
  // The same reference sent twice: the first prompt is already out.
  if (code === "TP13") return { state: "sent" };
  if (UNKNOWN.has(code)) return { state: "sent" };
  return { state: "error", message: message || "Moolre didn't accept the payment" };
}

/** Where one payment stands, by our reference. Null when Moolre couldn't be asked. */
export async function status(env: AppEnv, externalRef: string): Promise<Answer | null> {
  try {
    const { httpOk, data, raw } = await call(env, "/open/transact/status", {
      type: 1,
      idtype: 1,
      id: externalRef,
      accountnumber: env.MOOLRE_ACCOUNT,
    });
    if (!httpOk && !("status" in data)) return null;
    const d = (data.data && typeof data.data === "object" ? data.data : null) as Record<string, unknown> | null;
    const tx = d ? Number(d.txstatus) : NaN;
    const outcome: Answer["outcome"] = tx === 1 ? "approved" : tx === 2 ? "declined" : tx === 0 ? "waiting" : "unknown";
    return {
      outcome,
      amountPesewas: d ? toPesewas(d.amount) : null,
      currency: "GHS",
      text: typeof data.message === "string" ? data.message : "",
      transactionId: d && d.transactionid ? String(d.transactionid) : null,
      processedAt: d && typeof d.ts === "string" && !Number.isNaN(Date.parse(d.ts)) ? new Date(d.ts).toISOString() : null,
      raw,
    };
  } catch (err) {
    if (err instanceof HttpError) throw err;
    console.error("Moolre status", err);
    return null;
  }
}

// ─── Sending money out (refunds) ─────────────────────────────────────────────

/** Switched on by hand: Moolre must first enable transfers and whitelist our IP. */
export const payoutsReady = (env: AppEnv) => Boolean(env.MOOLRE_PAYOUTS === "on" && env.MOOLRE_USER && env.MOOLRE_KEY && env.MOOLRE_ACCOUNT);

/** Wallet statements (type 2 on /open/account/status): user, private key, account — no payout switch. */
export const statementsReady = (env: AppEnv) => Boolean(env.MOOLRE_USER && env.MOOLRE_KEY && env.MOOLRE_ACCOUNT);

const money = (pesewas: number) => `${Math.floor(pesewas / 100)}.${String(pesewas % 100).padStart(2, "0")}`;

export type StatementTx = {
  externalRef: string;
  amountPesewas: number;
  payer: string;
  transactionId: string;
  at: string;
  rawStatus: number;
};

/** Null when no readable answer came back, which never means the request failed. */
async function statementCall(env: AppEnv, path: string, body: Record<string, unknown>) {
  if (!statementsReady(env)) throw new HttpError(503, "Moolre statements aren't set up.");
  const base = apiBase(env).replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-USER": env.MOOLRE_USER!,
        "X-API-KEY": env.MOOLRE_KEY!,
      },
      body: JSON.stringify({ ...body, accountnumber: env.MOOLRE_ACCOUNT }),
      signal: AbortSignal.timeout(20_000),
    });
    const raw = (await res.text()).slice(0, 20_000);
    const data = JSON.parse(raw) as Record<string, unknown>;
    const d = (data.data && typeof data.data === "object" ? data.data : {}) as Record<string, unknown>;
    return { data, d, raw, status: Number(data.status), code: String(data.code ?? ""), message: typeof data.message === "string" ? data.message : "" };
  } catch (err) {
    console.error("Moolre", path, err);
    return null;
  }
}

const statementWhen = (t: Record<string, unknown>) => {
  const raw = typeof t.ts === "string" ? t.ts : typeof t.created_at === "string" ? t.created_at : "";
  if (!raw) return new Date().toISOString();
  const iso = raw.includes("T") ? raw : raw.replace(" ", "T") + (raw.includes("+") ? "" : "Z");
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? new Date().toISOString() : new Date(ms).toISOString();
};

/** Recent successful wallet credits, newest first. Empty when Moolre couldn't be asked. */
export async function listTransactions(env: AppEnv, input?: { limit?: number }): Promise<StatementTx[]> {
  const limit = Math.min(50, Math.max(1, input?.limit ?? 20));
  const a = await statementCall(env, "/open/account/status", { type: 2, limit, status: 1 });
  if (!a || a.status !== 1) return [];
  const list = Array.isArray(a.d.transactions) ? a.d.transactions : [];
  return list
    .filter((row): row is Record<string, unknown> => row && typeof row === "object")
    .map((t) => ({
      externalRef: String(t.externalref ?? ""),
      amountPesewas: toPesewas(t.amount) ?? 0,
      payer: String(t.payer ?? ""),
      transactionId: String(t.transactionid ?? ""),
      at: statementWhen(t),
      rawStatus: Number(t.txstatus),
    }))
    .filter((t) => t.externalRef || t.transactionId);
}

/** Null when no readable answer came back, which never means the request failed. */
async function privateCall(env: AppEnv, path: string, body: Record<string, unknown>, idempotencyKey?: string) {
  if (!payoutsReady(env)) throw new HttpError(503, "Sending refunds through Moolre isn't switched on.");
  const base = (env.MOOLRE_PAYOUT_URL || apiBase(env)).replace(/\/+$/, "");
  try {
    const res = await fetch(`${base}${path}`, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        "X-API-USER": env.MOOLRE_USER!,
        "X-API-KEY": env.MOOLRE_KEY!,
        ...(idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {}),
        ...(env.MOOLRE_PAYOUT_URL && env.MOOLRE_RELAY_SECRET ? { "X-Relay-Secret": env.MOOLRE_RELAY_SECRET } : {}),
      },
      body: JSON.stringify({ ...body, accountnumber: env.MOOLRE_ACCOUNT }),
      signal: AbortSignal.timeout(20_000),
    });
    const raw = (await res.text()).slice(0, 20_000);
    const data = JSON.parse(raw) as Record<string, unknown>;
    const d = (data.data && typeof data.data === "object" ? data.data : {}) as Record<string, unknown>;
    return { data, d, raw, status: Number(data.status), code: String(data.code ?? ""), message: typeof data.message === "string" ? data.message : "" };
  } catch (err) {
    console.error("Moolre", path, err);
    return null;
  }
}

/** The name the number is registered to, or null when Moolre couldn't say. */
export async function accountName(env: AppEnv, phone: string, channel: Channel): Promise<string | null> {
  const a = await privateCall(env, "/open/transact/validate", { type: 1, receiver: phone, channel, currency: "GHS" });
  return a && a.status === 1 && typeof a.data.data === "string" && a.data.data.trim() ? a.data.data.trim().slice(0, 100) : null;
}

/**
 * Codes that mean no money left. Anything else that isn't a success is treated
 * as still on its way, and settled by asking: a wrong "failed" could pay twice.
 */
const REFUSED: Record<string, string> = {
  TK01: "Moolre doesn't allow transfers from our server's address yet.",
  APY21: "There isn't enough money in the Moolre wallet.",
  "400_INSUFFICIENT_BALANCE": "There isn't enough money in the Moolre wallet.",
  "400_INVALID_ACCOUNT": "Moolre couldn't find that number on that network.",
  APY22: "Moolre refused the sender name.",
  APY20: "Moolre refused that channel.",
  APY08: "Moolre doesn't send to that network.",
  AIN01: "Moolre didn't accept our key.",
  AIN04: "Moolre hasn't switched on transfers for our wallet.",
  AIN12: "Moolre didn't accept our key.",
  PY05: "Moolre already failed this transfer.",
};

export type Transfer = { outcome: "success" | "failed" | "pending" | "missing"; problem: string; transactionId: string | null; feePesewas: number | null; raw: string };

const transferAnswer = (a: NonNullable<Awaited<ReturnType<typeof privateCall>>>, outcome: Transfer["outcome"], problem = ""): Transfer => ({
  outcome,
  problem,
  transactionId: a.d.transactionid ? String(a.d.transactionid) : null,
  feePesewas: a.d.fee != null || a.d.amountfee != null ? toPesewas(a.d.fee ?? a.d.amountfee) : null,
  raw: a.raw,
});

const UNANSWERED: Transfer = { outcome: "pending", problem: "", transactionId: null, feePesewas: null, raw: "" };

export async function transfer(env: AppEnv, input: { externalRef: string; phone: string; channel: Channel; amountPesewas: number }): Promise<Transfer> {
  const a = await privateCall(
    env,
    "/open/transact/transfer",
    { type: 1, channel: input.channel, currency: "GHS", amount: money(input.amountPesewas), receiver: input.phone, externalref: input.externalRef, reference: "Camp refund" },
    input.externalRef,
  );
  if (!a) return UNANSWERED;
  const tx = Number(a.d.txstatus);
  if (tx === 2) return transferAnswer(a, "failed", a.message || "The transfer failed.");
  if (tx === 1 && a.status === 1) return transferAnswer(a, "success");
  if (a.status !== 1 && REFUSED[a.code]) return transferAnswer(a, "failed", REFUSED[a.code]);
  return transferAnswer(a, "pending");
}

export async function transferStatus(env: AppEnv, externalRef: string): Promise<Transfer> {
  const a = await privateCall(env, "/open/transact/status", { type: 1, idtype: "1", id: externalRef });
  if (!a) return UNANSWERED;
  const tx = Number(a.d.txstatus);
  if (tx === 1) return transferAnswer(a, "success");
  if (tx === 2) return transferAnswer(a, "failed", "Moolre says the transfer failed.");
  if (tx === 3 || a.code === "SS07") return transferAnswer(a, "missing");
  return transferAnswer(a, "pending");
}
