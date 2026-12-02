// Does Moolre accept our private key? Read-only: asks for the wallet's status and
// balance, and sends no money. The key is typed hidden and never saved.
//
//   node scripts/moolre-check.mjs
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

if (!process.stdin.isTTY) {
  console.error("Run this in your own Terminal window, so you can type the key.");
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
const key = await ask("Private API key (hidden): ", true);
const account = await ask("Wallet account number: ");
rl.close();

const res = await fetch("https://api.moolre.com/open/account/status", {
  method: "POST",
  headers: { "Content-Type": "application/json", "X-API-USER": user, "X-API-KEY": key },
  body: JSON.stringify({ type: 1, accountnumber: account }),
  signal: AbortSignal.timeout(20_000),
});
const body = await res.json().catch(() => ({}));
if (Number(body.status) === 1) {
  console.log("\nThe private key works.");
  console.log("Wallet balance: GHS", body.data?.balance ?? "not given");
  console.log("Webhook address:", body.data?.webhook_url || "none set");
} else {
  console.log("\nMoolre did not accept it.");
  console.log("Code:", body.code ?? res.status, "·", [body.message].flat().join(" ") || "no message");
}
