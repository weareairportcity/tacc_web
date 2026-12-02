// A small relay for Moolre transfers, for a server with a fixed IP address that
// can be put on Moolre's disbursement whitelist (a Cloudflare Worker has none).
// It only passes the three transfer calls through, and only with the shared secret.
//
//   RELAY_SECRET=<long random> PORT=8080 node moolre-relay.mjs
//
// Put it behind HTTPS (Caddy or the host's own TLS), then on the Worker:
//   wrangler secret put MOOLRE_PAYOUT_URL    (https://relay.example.com)
//   wrangler secret put MOOLRE_RELAY_SECRET  (the same RELAY_SECRET)
// The relay stores nothing and logs only the path and the status.
import { createServer } from "node:http";
import { timingSafeEqual } from "node:crypto";

const secret = process.env.RELAY_SECRET ?? "";
if (secret.length < 24) throw new Error("Set RELAY_SECRET to at least 24 characters.");
const target = process.env.MOOLRE_API_URL || "https://api.moolre.com";
const PATHS = new Set(["/open/transact/validate", "/open/transact/transfer", "/open/transact/status"]);
const PASS = ["content-type", "accept", "x-api-user", "x-api-key", "idempotency-key"];

const allowed = (given) => {
  const a = Buffer.from(String(given ?? ""));
  const b = Buffer.from(secret);
  return a.length === b.length && timingSafeEqual(a, b);
};

createServer(async (req, res) => {
  const reply = (status, body) => {
    res.writeHead(status, { "Content-Type": "application/json" });
    res.end(body);
    console.log(new Date().toISOString(), req.url, status);
  };
  if (req.method !== "POST" || !PATHS.has(req.url) || !allowed(req.headers["x-relay-secret"])) return reply(404, "{}");
  try {
    const chunks = [];
    let size = 0;
    for await (const c of req) {
      if ((size += c.length) > 16_384) return reply(413, "{}");
      chunks.push(c);
    }
    const headers = Object.fromEntries(PASS.filter((h) => req.headers[h]).map((h) => [h, req.headers[h]]));
    const out = await fetch(`${target}${req.url}`, { method: "POST", headers, body: Buffer.concat(chunks), signal: AbortSignal.timeout(18_000) });
    reply(out.status, await out.text());
  } catch (err) {
    console.error(err);
    // Not JSON on purpose: the Worker treats it as "no answer", never as a failed transfer.
    reply(502, "relay error");
  }
}).listen(Number(process.env.PORT || 8080), () => console.log("Moolre relay listening"));
