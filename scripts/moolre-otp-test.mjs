// Walks Moolre's SMS code step by step on one number and prints every raw reply.
// Sends a real text, and (after a right code) a real GHS 1.00 prompt you can decline.
// Keys are typed in and never saved.
//
//   node scripts/moolre-otp-test.mjs 0550000000 MTN
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

const [phone, channel = "MTN"] = process.argv.slice(2);
if (!/^0\d{9}$/.test(phone ?? "") || !["MTN", "TELECEL", "AT"].includes(channel)) {
  console.error("Usage: node scripts/moolre-otp-test.mjs 0XXXXXXXXX MTN|TELECEL|AT");
  process.exit(1);
}
if (!process.stdin.isTTY) {
  console.error("Run this in your own Terminal window, so you can type the keys.");
  process.exit(1);
}

let hidden = false;
const out = new Writable({
  write(chunk, _enc, done) {
    if (!hidden) process.stdout.write(chunk);
    done();
  },
});
const rl = createInterface({ input: process.stdin, output: out, terminal: true });
const ask = (question, secret = false) =>
  new Promise((resolve) => {
    hidden = false;
    rl.question(question, (answer) => {
      hidden = false;
      if (secret) process.stdout.write("\n");
      resolve(answer.trim());
    });
    hidden = secret;
  });

const user = await ask("Moolre API username: ");
const pubkey = await ask("Public API key (hidden): ", true);
const account = await ask("Wallet account number: ");

const newRef = () => `TEST-OTP-${Date.now().toString(36).toUpperCase()}`;

// The same request the app sends (workers/soulwinning/src/moolre.ts, collect).
async function send(ref, otp) {
  const res = await fetch("https://api.moolre.com/open/transact/payment", {
    method: "POST",
    headers: { "Content-Type": "application/json", Accept: "application/json", "X-API-USER": user, "X-API-PUBKEY": pubkey },
    body: JSON.stringify({
      type: 1,
      channel,
      currency: "GHS",
      payer: phone,
      amount: "1.00",
      externalref: ref,
      accountnumber: account,
      reference: "Camp payment",
      ...(otp ? { otpcode: otp } : {}),
    }),
    signal: AbortSignal.timeout(20_000),
  });
  const text = await res.text();
  console.log(`\n[${new Date().toLocaleTimeString()}] ref ${ref}${otp ? ` · code ${otp}` : " · no code"}\n  HTTP ${res.status} ${text.slice(0, 600)}`);
}

let ref = newRef();
await send(ref);
console.log(`
Type one of these, then Enter:
  a 6-digit code   send it with the current reference
  again            same reference, no code (does a new text arrive?)
  new              new reference, no code (what the app does on a second try)
  q                stop

To find the fault: type "new" once, wait for the second text, then enter the code from the FIRST text.`);

for (;;) {
  const cmd = await ask("\n> ");
  if (cmd === "q") break;
  if (cmd === "again") await send(ref);
  else if (cmd === "new") await send((ref = newRef()));
  else if (/^\d{4,8}$/.test(cmd)) await send(ref, cmd);
  else console.log("Type a code, again, new or q.");
}
rl.close();
