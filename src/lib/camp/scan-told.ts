import { batch } from "@/lib/cf";
import { COMMUNE_SENDER, sendSMS } from "@/lib/mnotify";
import { smsPartsOf } from "@/lib/sms-plain";
import { getCamp } from "./camps";
import { getArrival, type ScanMode } from "./checkin";
import { pushMany } from "./notify";
import { getRegistration } from "./registrations";
import { inScope, type Scope } from "./scope";
import { logCampSms } from "./sms-log";
import { formatCedis } from "./money";

const CHURCH = "- The Airport City Church";

/** What they're told after a scan: the app notification, and the text for anyone the app doesn't reach. No link. */
export function scanWords(mode: Exclude<ScanMode, "food">, first: string, p: { room_label: string | null; shirt_size: string; status?: string; price_pesewas?: number; paid_pesewas?: number }) {
  if (mode === "shirt") {
    const size = p.shirt_size ? ` (size ${p.shirt_size})` : "";
    return {
      title: "T-shirt collected",
      body: `You've collected your T-shirt${size}.`,
      text: `Hi ${first}, you've collected your T-shirt${size}. ${CHURCH}`,
    };
  }
  // Checked in before paying in full: no room until it's paid.
  const owing = p.status && p.status !== "fully_paid" ? Math.max(0, (p.price_pesewas ?? 0) - (p.paid_pesewas ?? 0)) : 0;
  if (owing > 0) {
    const pay = `Pay the ${formatCedis(owing)} still outstanding to get your room. You'll be told your room as soon as it's paid.`;
    return { title: "You're checked in", body: pay, text: `Hi ${first}, you're checked in. ${pay} ${CHURCH}` };
  }
  const room = p.room_label
    ? { body: "Your room is ready. Open Commune on your home page to see your room and roommates.", text: "you're checked in and your room is ready. Open Commune on your home page to see your room and roommates." }
    : { body: "A coordinator will give you your room.", text: "you're checked in. A coordinator will give you your room." };
  return { title: "You're checked in", body: room.body, text: `Hi ${first}, ${room.text} ${CHURCH}` };
}

/**
 * Tells someone their scan went through, once the scanning phone moves on (so
 * Undo can still stop it): the app first (free), a text only if the app didn't
 * reach them. Once per person for check-in and once for the T-shirt, however
 * often it's asked. Nothing is sent if the scan was undone.
 */
export async function tellScan(campId: string, registrationId: string, mode: ScanMode, scope: Scope = { kind: "all" }): Promise<"app" | "text" | null> {
  // Food and attendance aren't told: they're standing right there.
  if (mode === "food" || mode === "attendance") return null;
  const arrival = await getArrival(registrationId);
  if (!arrival || arrival.camp_id !== campId || arrival.status === "cancelled") return null;
  if (scope.kind !== "all" && !inScope(arrival, scope)) return null;
  if (!(mode === "checkin" ? arrival.checked_in_at : arrival.shirt_given_at)) return null;
  const [camp, person] = await Promise.all([getCamp(campId), getRegistration(registrationId)]);
  if (!camp || !person) return null;
  const words = scanWords(mode, person.full_name.trim().split(/\s+/)[0], arrival);
  const { delivered, skipped } = await pushMany([
    {
      registration_id: person.id,
      kind: mode === "checkin" ? "room_ready" : "messages",
      title: words.title,
      body: words.body,
      url: `/camps/${camp.slug}/me`,
      once: `scan:${mode}:${person.id}`,
    },
  ]);
  // Already told: the Worker has this one down.
  if (skipped.has(person.id)) return null;
  let told: "app" | "text" | null = null;
  if (delivered.has(person.id)) {
    told = "app";
    await logCampSms({ campId, kind: "room", texts: 0, credits: 0, pushed: 1 });
  } else if (/^233\d{9}$/.test(person.phone) && (await sendSMS(person.phone, words.text, COMMUNE_SENDER).catch(() => false))) {
    told = "text";
    await logCampSms({ campId, kind: "room", texts: 1, credits: smsPartsOf(words.text) });
  }
  // So "Tell everyone their room" skips them.
  if (told && mode === "checkin" && arrival.room_label) {
    await batch("app", [
      {
        sql: `INSERT INTO camp_room_sms (registration_id, room_id) SELECT registration_id, room_id FROM camp_room_assignments WHERE registration_id = ?
              ON CONFLICT (registration_id) DO UPDATE SET room_id = excluded.room_id, sent_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
        params: [person.id],
      },
    ]);
  }
  return told;
}
