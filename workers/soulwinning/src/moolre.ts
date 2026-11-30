import { HttpError, type AppEnv } from "./util";
import { toPesewas, type Answer } from "./expresspay";

/**
 * Moolre's collections API (docs.moolre.com). A mobile money prompt goes
 * straight to the payer's phone; there is no hosted page and no card.
 *
 *   POST /open/transact/payment → sends the prompt (or asks for an SMS code first, TP14)
 *   POST /open/transact/status  → where one payment stands, by our reference (externalref)
 *
 * Credentials go in headers: X-API-USER and X-API-PUBKEY. The private key
 * (MOOLRE_KEY) is kept for balances and webhook tools, which Commune doesn't use yet.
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
