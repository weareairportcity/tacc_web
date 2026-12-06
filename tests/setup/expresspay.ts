import { createServer, type Server } from "node:http";
import { TEST_EXPRESSPAY_KEY, TEST_EXPRESSPAY_MERCHANT, TEST_MOOLRE_ACCOUNT, TEST_MOOLRE_PUBKEY, TEST_MOOLRE_USER, TEST_PROVIDER_PORT, TEST_WORKER_URL } from "./constants";

/**
 * A stand-in for expressPay's Merchant API that the local Worker calls
 * instead (EXPRESSPAY_API_URL=http://127.0.0.1:<port>/expresspay). It answers
 * the way the real sandbox did on 10 Nov 2026: form posts in, JSON out, the
 * amount as a cedi string, and result 3 "No transaction data available" for a
 * checkout nobody has paid yet. Tests decide what query.php answers next.
 * The same server also stands in for mNotify (/mnotify/sms/quick).
 */

export type OrderStatus = "unpaid" | "approved" | "declined" | "waiting" | "error";
type Order = {
  reference: string;
  token: string;
  /** In pesewas, as asked; tests may change it to fake a mismatch. */
  amount: number;
  currency: string;
  /** Null when none was sent (Commune sends none). */
  email: string | null;
  firstname: string;
  phonenumber: string;
  redirect: string;
  status: OrderStatus;
  created_at: string;
};

export const orders = new Map<string, Order>();

/** The fake Moolre's payments, by our reference (externalref). */
export type MoolrePayment = { reference: string; amount: string; phone: string; channel: string; txstatus: 0 | 1 | 2; otpOk: boolean; calls: number; prompted?: boolean };
export const moolrePayments = new Map<string, MoolrePayment>();
/** Phones Moolre asks to verify by SMS code first (TP14). The right code is MOOLRE_CODE. */
export const moolreNeedsOtp = new Set<string>();
export const MOOLRE_CODE = "123456";
/** Phones Moolre has stopped sending codes to. `moolreAsks` counts the payment requests each phone caused. */
export const moolreThrottled = new Set<string>();
export const moolreAsks = new Map<string, number>();
export const setMoolre = (reference: string, patch: Partial<MoolrePayment>) => {
  const p = moolrePayments.get(reference);
  if (!p) throw new Error(`fake Moolre has no ${reference}`);
  moolrePayments.set(reference, { ...p, ...patch });
};
/** The fake Moolre's transfers out, by our reference. */
export type MoolreTransfer = { reference: string; amount: string; receiver: string; channel: string; txstatus: 0 | 1 | 2; sends: number };
export const moolreTransfers = new Map<string, MoolreTransfer>();
/** What the next transfer does: answer, refuse with a code, say nothing readable, or lose it before Moolre. */
export const transferNext: { result: "success" | "pending" | "silent" | "lost" | { refuse: string } } = { result: "success" };
/** How often the Worker asked the app to finish downgrades. */
export const moveCalls: string[] = [];
/** Texts the Worker sent through the fake mNotify. */
export const smsSent: { recipient: string[]; message: string }[] = [];
/** Telegram Bot API calls the Worker made: method and JSON body. */
export const telegramCalls: { method: string; body: Record<string, unknown> }[] = [];
/** Parts of emails the fake refuses, like the live API refusing one. */
export const refuseEmail = new Set<string>();
/** Web Push deliveries, by the endpoint's last path part. */
export const pushes: { id: string; authorization: string; encoding: string; body: Buffer }[] = [];
/** Endpoint ids that answer 410 Gone (the browser dropped them). */
export const gonePushIds = new Set<string>();
/** Every query.php call, by token, so tests can see what was asked. */
export const queried: string[] = [];

let failSubmit = false;
export const setFailSubmit = (fail: boolean) => {
  failSubmit = fail;
};

export function setOrder(reference: string, patch: Partial<Order>) {
  const current = orders.get(reference);
  if (!current) throw new Error(`fake expressPay has no ${reference}`);
  orders.set(reference, { ...current, ...patch });
}

/** expressPay says the customer paid exactly what was asked. */
export const succeed = (reference: string) => setOrder(reference, { status: "approved" });

const cedis = (pesewas: number) => `${Math.floor(pesewas / 100)}.${String(pesewas % 100).padStart(2, "0")}`;
const RESULT: Record<OrderStatus, [number, string]> = {
  approved: [1, "Approved"],
  declined: [2, "Declined"],
  error: [3, "Error in transaction data or system error"],
  unpaid: [3, "No transaction data available"],
  waiting: [4, "Pending"],
};

function answer(o: Order) {
  const [result, text] = RESULT[o.status];
  const paidSomehow = o.status !== "unpaid";
  return {
    result,
    "result-text": text,
    "order-id": o.reference,
    token: o.token,
    currency: o.currency,
    amount: cedis(o.amount),
    ...(paidSomehow ? { "transaction-id": `TX${o.token.slice(0, 8)}`, "date-processed": new Date().toISOString() } : {}),
  };
}

export function startFakeExpressPay(): Promise<Server> {
  const server = createServer((req, res) => {
    // Web Push bodies are binary: kept as bytes.
    if (req.method === "POST" && req.url?.startsWith("/push/")) {
      const chunks: Buffer[] = [];
      req.on("data", (c) => chunks.push(c));
      req.on("end", () => {
        const id = req.url!.slice("/push/".length);
        pushes.push({ id, authorization: String(req.headers.authorization ?? ""), encoding: String(req.headers["content-encoding"] ?? ""), body: Buffer.concat(chunks) });
        res.writeHead(gonePushIds.has(id) ? 410 : 201);
        res.end();
      });
      return;
    }
    let body = "";
    req.on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      const send = (status: number, data: unknown) => {
        res.writeHead(status, { "Content-Type": "application/json" });
        res.end(JSON.stringify(data));
      };
      if (req.method === "POST" && req.url === "/commune/api/camp/finish-moves") {
        moveCalls.push(String(req.headers.authorization ?? ""));
        return send(200, { moved: 0 });
      }
      if (req.method === "POST" && req.url?.startsWith("/mnotify/sms/quick")) {
        const { recipient, message } = JSON.parse(body);
        smsSent.push({ recipient, message });
        return send(200, { status: "success" });
      }
      if (req.method === "POST" && req.url?.startsWith("/telegram/bot")) {
        const method = req.url.split("/").pop() ?? "";
        telegramCalls.push({ method, body: body ? JSON.parse(body) : {} });
        return send(200, { ok: true, result: method === "getMe" ? { username: "commune_test_bot" } : method === "sendMessage" ? { message_id: telegramCalls.length } : true });
      }
      if (req.method === "POST" && req.url?.startsWith("/moolre/")) {
        const path = req.url.slice("/moolre".length);
        // Money going out uses the private key.
        if (req.headers["x-api-key"]) {
          if (req.headers["x-api-user"] !== TEST_MOOLRE_USER || req.headers["x-api-key"] !== "fake-moolre-private-key") return send(200, { status: 0, code: "AIN01", message: "Invalid credentials" });
          const b = JSON.parse(body || "{}");
          if (path === "/open/transact/validate") return send(200, b.receiver === "0200000000" ? { status: 0, code: "AVD02", message: "Not found" } : { status: 1, code: "AVD01", data: "AMA MENSAH" });
          if (path === "/open/transact/transfer") {
            const ref = String(b.externalref ?? "");
            const next = transferNext.result;
            if (typeof next === "object") return send(200, { status: 0, code: next.refuse, message: "Refused" });
            if (next === "lost") return send(502, "bad gateway");
            const known = moolreTransfers.get(ref);
            const t = known ?? { reference: ref, amount: b.amount, receiver: b.receiver, channel: b.channel, txstatus: next === "success" ? (1 as const) : (0 as const), sends: 0 };
            t.sends++;
            moolreTransfers.set(ref, t);
            if (next === "silent") return send(504, "timed out");
            return send(200, { status: "1", code: "OBGH01", data: { txstatus: t.txstatus, externalref: ref, transactionid: `PO${ref.slice(-8)}`, amount: t.amount, fee: "0.50" } });
          }
          if (path === "/open/transact/status") {
            const t = moolreTransfers.get(String(b.id ?? ""));
            if (!t) return send(200, { status: 0, code: "SS07", message: "Not found", data: { txstatus: 3 } });
            return send(200, { status: 1, data: { txstatus: t.txstatus, externalref: t.reference, transactionid: `PO${t.reference.slice(-8)}` } });
          }
          if (path === "/open/account/status" && Number(b.type) === 2) {
            return send(200, {
              status: 1,
              code: "ST08",
              data: {
                txcount: "1",
                transactions: [
                  {
                    txstatus: 1,
                    payer: "233241234567",
                    amount: "50.00",
                    externalref: "CAMP-TEST",
                    transactionid: "3400",
                    ts: "2026-12-02 12:00:00",
                  },
                ],
              },
            });
          }
          return send(404, {});
        }
        if (req.headers["x-api-user"] !== TEST_MOOLRE_USER || req.headers["x-api-pubkey"] !== TEST_MOOLRE_PUBKEY) return send(200, { status: 0, code: "AIN01", message: "Invalid credentials" });
        const b = JSON.parse(body || "{}");
        if (b.accountnumber !== TEST_MOOLRE_ACCOUNT) return send(200, { status: 0, code: "AIN02", message: "Unknown account" });
        if (path === "/open/transact/payment") {
          const ref = String(b.externalref ?? "");
          moolreAsks.set(b.payer, (moolreAsks.get(b.payer) ?? 0) + 1);
          if (moolreThrottled.has(b.payer)) return send(200, { status: 0, code: "TP16", message: "Too many OTP attempts. Try again later." });
          const known = moolrePayments.get(ref);
          if (!known) {
            if (!["MTN", "TELECEL", "AT"].includes(b.channel) || !/^0\d{9}$/.test(b.payer) || !/^\d+\.\d{2}$/.test(b.amount)) return send(400, { status: "0", code: "TP01", message: "Invalid request" });
            moolrePayments.set(ref, { reference: ref, amount: b.amount, phone: b.payer, channel: b.channel, txstatus: 0, otpOk: !moolreNeedsOtp.has(b.payer), calls: 0 });
          } else if (!b.otpcode && (known.prompted || !known.otpOk)) {
            // Re-sending after the number was verified is how the prompt goes out; otherwise it's a repeat.
            if (known.prompted) return send(400, { status: "0", code: "TP13", message: "Duplicate externalref" });
          }
          const p = moolrePayments.get(ref)!;
          p.calls++;
          if (!p.otpOk) {
            if (!b.otpcode) return send(200, { status: 1, code: "TP14", message: "Complete the verification sent by SMS", data: "all" });
            if (b.otpcode !== MOOLRE_CODE) return send(200, { status: 0, code: "TP15", message: "Wrong code" });
            p.otpOk = true;
            // Right code: verified only. The prompt goes out on the next request without a code (as the live API does).
            return send(200, { status: 1, code: "TP17", message: "Phone no. Verification Successful." });
          }
          p.prompted = true;
          return send(200, { status: 1, code: "TR099", message: "Prompt sent", data: crypto.randomUUID() });
        }
        if (path === "/open/transact/status") {
          const p = moolrePayments.get(String(b.id ?? ""));
          if (!p || !p.otpOk) return send(200, { status: 0, code: "TP05", message: "Transaction not found" });
          return send(200, { status: 1, code: "SS01", message: "Transaction Successful", data: { txstatus: p.txstatus, amount: p.amount, externalref: p.reference, transactionid: `MO${p.reference.slice(-8)}`, ts: new Date().toISOString() } });
        }
        return send(404, {});
      }
      if (req.method !== "POST" || !req.url?.startsWith("/expresspay/")) return send(404, {});
      const f = new URLSearchParams(body);
      const path = req.url.slice("/expresspay".length);
      const signedIn = f.get("merchant-id") === TEST_EXPRESSPAY_MERCHANT && f.get("api-key") === TEST_EXPRESSPAY_KEY;

      if (path === "/submit.php") {
        if (!signedIn) return send(200, { status: 2, message: "Invalid Credentials" });
        const reference = f.get("order-id") ?? "";
        const amount = (f.get("amount") ?? "").match(/^(\d+)\.(\d{2})$/);
        if (failSubmit || !reference || !amount || !f.get("post-url")?.startsWith("https://")) return send(200, { status: 3, message: "Invalid Request" });
        // The live API (not the sandbox) refuses a payment without an email.
        const email = f.get("email") ?? "";
        if (!email || [...refuseEmail].some((part) => email.includes(part))) return send(200, { status: 3, message: `Invalid Request - email (${email})` });
        const token = `${crypto.randomUUID().replace(/-/g, "")}.${Date.now()}`;
        orders.set(reference, {
          reference,
          token,
          amount: Number(amount[1]) * 100 + Number(amount[2]),
          currency: f.get("currency") ?? "",
          email: f.get("email"),
          firstname: f.get("firstname") ?? "",
          phonenumber: f.get("phonenumber") ?? "",
          redirect: f.get("redirect-url") ?? "",
          status: "unpaid",
          created_at: new Date().toISOString(),
        });
        return send(200, { status: 1, "order-id": reference, token, message: "Success" });
      }
      if (path === "/query.php") {
        if (f.get("merchant-id") !== TEST_EXPRESSPAY_MERCHANT) return send(200, { result: 3, "result-text": "Invalid Credentials" });
        const token = f.get("token") ?? "";
        queried.push(token);
        const o = [...orders.values()].find((x) => x.token === token);
        if (!o) return send(200, { result: 3, "result-text": "No transaction data available" });
        return send(200, answer(o));
      }
      send(404, {});
    });
  });
  return new Promise((resolve) => server.listen(TEST_PROVIDER_PORT, "127.0.0.1", () => resolve(server)));
}

/** expressPay's post-url call for a finished payment: order-id and token, unsigned. */
export async function sendNotice(reference: string, opts: { token?: string } = {}) {
  const token = opts.token ?? orders.get(reference)?.token ?? "";
  return fetch(`${TEST_WORKER_URL}/v1/camp/ep`, {
    method: "POST",
    headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ "order-id": reference, token }),
  });
}
