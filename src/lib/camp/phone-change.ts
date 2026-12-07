import { createHmac, timingSafeEqual } from "node:crypto";
import { batch, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { campSecret } from "./codes";
import { allow } from "./rate-limit";
import { normalizePhone } from "./registrations";
import { sendCampText } from "./sms-log";
import { firstName, SIGN_OFF } from "./sms";
import { CampError, type Registration } from "./types";

/**
 * An attendee changes their own phone number (Your details), so a new number
 * doesn't mean registering again. The number is how "Forgot your code" reaches
 * them, so it's confirmed first: a 6-digit code is texted to the new number and
 * typed back within 15 minutes. A number already registered for the camp (by
 * anyone, cancelled included) is refused; the database's UNIQUE (camp_id, phone)
 * is the real guard. The old number gets a text saying it changed. Children
 * registered with this number as their guardian's move to the new one too.
 * Nothing is stored until it's confirmed: the pending change travels as a
 * signed token.
 */

const TTL_MS = 15 * 60_000;
const local = (p: string) => `0${p.slice(3)}`;
const masked = (p: string) => `${local(p).slice(0, 3)}…${p.slice(-3)}`;
const sign = (id: string, phone: string, code: string, expires: number) =>
  createHmac("sha256", campSecret()).update(`phone-change:${id}:${phone}:${code}:${expires}`).digest("base64url");

const TAKEN = "That number is already registered for this camp. Each person needs their own number; if it's yours, sign in with it instead.";

async function checkNew(me: Registration, raw: string) {
  if (me.phone.startsWith("child:")) throw new CampError("Your number is your parent or guardian's. Ask a coordinator to change it.");
  const phone = normalizePhone(raw);
  if (!phone) throw new CampError("Enter a Ghana mobile number, e.g. 024 555 0101.");
  if (phone === me.phone) throw new CampError("That's already your number.");
  const [taken] = await query<{ id: string }>("app", "SELECT id FROM camp_registrations WHERE camp_id = ? AND phone = ? LIMIT 1", [me.camp_id, phone]);
  if (taken) throw new CampError(TAKEN);
  return phone;
}

/** Texts a code to the new number. Returns the token to send back with the code. */
export async function startPhoneChange(me: Registration, campName: string, raw: string) {
  const phone = await checkNew(me, raw);
  if (!(await allow(`phone-change:${me.id}`, 3, 60 * 60_000))) throw new CampError("You've asked for 3 codes in the last hour. Try again later.");
  const code = String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, "0");
  const expires = Date.now() + TTL_MS;
  const sent = await sendCampText(me.camp_id, "code", phone, `${code} is your code to use this number for ${campName} in Commune. It expires in 15 minutes. ${SIGN_OFF}`);
  if (!sent) throw new CampError("We couldn't text that number. Check it and try again.");
  return { token: `${phone}.${expires}.${sign(me.id, phone, code, expires)}`, to: masked(phone) };
}

/** Checks the code and switches the number. */
export async function confirmPhoneChange(me: Registration, campName: string, token: string, rawCode: string) {
  const [phone, exp, sig] = String(token ?? "").split(".");
  const expires = Number(exp);
  const code = String(rawCode ?? "").replace(/\D/g, "");
  if (!/^233\d{9}$/.test(phone ?? "") || !Number.isFinite(expires) || !sig) throw new CampError("Ask for a new code.");
  if (!(await allow(`phone-confirm:${me.id}`, 5, TTL_MS))) throw new CampError("Too many tries. Ask for a new code in a few minutes.");
  if (Date.now() > expires) throw new CampError("That code has expired. Ask for a new one.");
  const want = Buffer.from(sign(me.id, phone, code, expires));
  const got = Buffer.from(sig);
  if (code.length !== 6 || want.length !== got.length || !timingSafeEqual(want, got)) throw new CampError("That code isn't right. Check the text and try again.");
  await checkNew(me, phone);
  const old = me.phone;
  try {
    await batch("app", [
      { sql: "UPDATE camp_registrations SET phone = ? WHERE id = ? AND phone = ?", params: [phone, me.id, old] },
      // Children registered with this number as their guardian's: "Forgot your code" should reach them through the new one.
      {
        sql: "UPDATE camp_registrations SET guardian_phone = ? WHERE camp_id = ? AND phone LIKE 'child:%' AND guardian_phone = ?",
        params: [phone, me.camp_id, old],
      },
      auditStatement({
        actor: `attendee:${me.id}`,
        campId: me.camp_id,
        action: "registration.phone_change",
        entity: "registration",
        entityId: me.id,
        before: { phone: masked(old) },
        after: { phone: masked(phone) },
      }),
    ]);
  } catch (err) {
    if (/UNIQUE/i.test(String(err))) throw new CampError(TAKEN);
    throw err;
  }
  // The old number hears about it, in case it wasn't them.
  await sendCampText(
    me.camp_id,
    "code",
    old,
    `Hi ${firstName(me.full_name)}, the phone number on your ${campName} registration in Commune was changed to ${masked(phone)}. If this wasn't you, call the church office. ${SIGN_OFF}`,
  ).catch(() => false);
  return { phone };
}
