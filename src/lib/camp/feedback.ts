import { randomUUID } from "node:crypto";
import { CONTACT_PHONE_SQL } from "./contact";
import { batch, query } from "@/lib/cf";
import { COMMUNE_SENDER, sendSMS } from "@/lib/mnotify";
import { auditStatement } from "./audit";
import { HAS_PUSH_SQL } from "./app-first";
import { pushMany } from "./notify";
import { logCampSms } from "./sms-log";
import { smsPartsOf } from "@/lib/sms-plain";
import { checkId } from "./camps";
import { todayInGhana } from "./registrations";
import { makeToken, readToken } from "./tokens";
import { CampError, type Camp } from "./types";

/**
 * After camp: a coordinator thanks everyone who arrived, with their own
 * feedback link (an app notification if they have the app, else a text), and
 * reads the answers. Answers are anonymous:
 * camp_feedback has no registration id. camp_feedback_invites only says who
 * was texted and who has answered, so nobody gets two texts or answers twice.
 */

export const MAX_PER_SEND = 250;
const PARALLEL = 5;
const NOW = "strftime('%Y-%m-%dT%H:%M:%fZ', 'now')";

/** Feedback opens on the camp's last day, or as soon as the camp is closed. */
export const feedbackOpen = (camp: Pick<Camp, "ends_on"> & Partial<Pick<Camp, "status">>, today = todayInGhana()) => camp.status === "closed" || today >= camp.ends_on;

export const feedbackLink = (origin: string, camp: Pick<Camp, "slug">, registrationId: string) =>
  `${origin}/camps/${camp.slug}/feedback/${makeToken("feedback", registrationId)}`;

export const thanksText = (camp: Pick<Camp, "name">, firstName: string, link: string) =>
  `Hi ${firstName}, thank you for coming to ${camp.name}! Tell us how it went (2 minutes, no name needed): ${link} - The Airport City Church`;

type Pending = { id: string; full_name: string; phone: string; has_push: number };

/** Arrived, not cancelled, can be texted, and not yet texted or answered. */
export function listThanksPending(campId: string): Promise<Pending[]> {
  return query<Pending>(
    "app",
    `SELECT r.id, r.full_name, ${CONTACT_PHONE_SQL} AS phone, ${HAS_PUSH_SQL} AS has_push FROM camp_registrations r
     WHERE r.camp_id = ? AND r.checked_in_at IS NOT NULL AND r.status <> 'cancelled' AND ${CONTACT_PHONE_SQL} GLOB '233[0-9]*' AND length(${CONTACT_PHONE_SQL}) = 12
       AND NOT EXISTS (SELECT 1 FROM camp_feedback_invites i WHERE i.registration_id = r.id AND (i.texted_at IS NOT NULL OR i.answered = 1))
     ORDER BY r.full_name`,
    [checkId(campId, "camp")],
  );
}

/**
 * Texts up to MAX_PER_SEND people their thank-you. Each person is claimed
 * first, so two coordinators pressing at once can't text anyone twice; a text
 * that fails is released for the next press. `send` is mNotify by default.
 */
export async function sendThanks(actor: string, camp: Camp, origin: string, send = (to: string, text: string) => sendSMS(to, text, COMMUNE_SENDER)) {
  if (!feedbackOpen(camp)) throw new CampError("Thank-you texts open on the camp's last day.");
  const pending = (await listThanksPending(camp.id)).slice(0, MAX_PER_SEND);
  if (!pending.length) throw new CampError("Everyone who arrived has had their thank-you.");
  const claims = await batch(
    "app",
    pending.map((p) => ({
      sql: `INSERT INTO camp_feedback_invites (camp_id, registration_id, texted_at, texted_by) VALUES (?, ?, ${NOW}, ?)
            ON CONFLICT (camp_id, registration_id) DO UPDATE SET texted_at = excluded.texted_at, texted_by = excluded.texted_by
            WHERE camp_feedback_invites.texted_at IS NULL AND camp_feedback_invites.answered = 0
            RETURNING registration_id`,
      params: [camp.id, p.id, actor],
    })),
  );
  const mine = pending.filter((_, i) => (claims[i]?.results?.length ?? 0) > 0);

  // The app first (free); a text for anyone it didn't reach.
  const { delivered } = await pushMany(
    mine
      .filter((p) => p.has_push)
      .map((p) => ({
        registration_id: p.id,
        kind: "messages" as const,
        title: `Thank you for coming to ${camp.name}!`,
        body: "Tell us how it went. It takes 2 minutes, and no name is needed.",
        url: `/camps/${camp.slug}/feedback/${makeToken("feedback", p.id)}`,
      })),
  );
  let sent = 0;
  let credits = 0;
  const failed: string[] = [];
  const toText = mine.filter((p) => !delivered.has(p.id));
  for (let i = 0; i < toText.length; i += PARALLEL) {
    await Promise.all(
      toText.slice(i, i + PARALLEL).map(async (p) => {
        const text = thanksText(camp, p.full_name.split(" ")[0], feedbackLink(origin, camp, p.id));
        const ok = await send(p.phone, text).catch(() => false);
        if (ok) {
          sent++;
          credits += smsPartsOf(text);
        } else failed.push(p.id);
      }),
    );
  }
  await logCampSms({ campId: camp.id, kind: "thanks", texts: sent, credits, pushed: delivered.size, actor });
  await batch("app", [
    ...failed.map((id) => ({ sql: "UPDATE camp_feedback_invites SET texted_at = NULL, texted_by = NULL WHERE camp_id = ? AND registration_id = ?", params: [camp.id, id] })),
    auditStatement({ actor, campId: camp.id, action: "feedback.text", entity: "camp", entityId: camp.id, after: { sent, app: delivered.size, failed: failed.length } }),
  ]);
  return { sent, app: delivered.size, failed: failed.length, remaining: (await listThanksPending(camp.id)).length };
}

/** Who a feedback link is for, if it may still be used. */
export async function feedbackPerson(camp: Camp, token: string) {
  const id = readToken("feedback", token);
  if (!id) return null;
  const [row] = await query<{ id: string; full_name: string; camp_id: string; status: string; answered: number | null }>(
    "app",
    `SELECT r.id, r.full_name, r.camp_id, r.status, i.answered FROM camp_registrations r
     LEFT JOIN camp_feedback_invites i ON i.registration_id = r.id AND i.camp_id = r.camp_id WHERE r.id = ?`,
    [id],
  );
  if (!row || row.camp_id !== camp.id || row.status === "cancelled") return null;
  return { id: row.id, firstName: row.full_name.split(" ")[0], answered: row.answered === 1 };
}

/** rating: camp. appRating: the Commune app. */
export type FeedbackInput = { rating: number; appRating?: number; best: string; change: string };

const clean = (s: unknown) => String(s ?? "").replace(/\s+/g, " ").trim().slice(0, 1000);

/** Saves an answer, without who gave it. Once per person. */
export async function submitFeedback(camp: Camp, token: string, input: FeedbackInput) {
  if (!feedbackOpen(camp)) throw new CampError("Feedback opens on the camp's last day.");
  const person = await feedbackPerson(camp, token);
  if (!person) throw new CampError("This link isn't for this camp.");
  if (person.answered) throw new CampError("You've already told us. Thank you!");
  const rating = Math.round(Number(input.rating));
  if (!(rating >= 1 && rating <= 5)) throw new CampError("Choose how camp was, from 1 to 5.");
  const appRating = input.appRating === undefined ? null : Math.round(Number(input.appRating));
  if (appRating !== null && !(appRating >= 1 && appRating <= 5)) throw new CampError("Choose how Commune was, from 1 to 5.");
  await batch("app", [
    {
      sql: `INSERT INTO camp_feedback_invites (camp_id, registration_id, answered) VALUES (?, ?, 1)
            ON CONFLICT (camp_id, registration_id) DO UPDATE SET answered = 1 WHERE camp_feedback_invites.answered = 0`,
      params: [camp.id, person.id],
    },
    // Only if the line above marked them answered just now.
    { sql: "INSERT INTO camp_feedback (id, camp_id, rating, app_rating, best, change) SELECT ?, ?, ?, ?, ?, ? WHERE changes() > 0", params: [randomUUID(), camp.id, rating, appRating, clean(input.best), clean(input.change)] },
  ]);
}

export type FeedbackAnswer = { id: string; created_on: string; rating: number; app_rating: number | null; best: string; change: string };
export type FeedbackSummary = {
  answers: number;
  average: number | null;
  /** How many gave each rating, 1 to 5. */
  ratings: number[];
  /** The Commune app's ratings (older answers have none). */
  app: { answers: number; average: number | null; ratings: number[] };
  texted: number;
  arrived: number;
  pending: number;
};

export async function feedbackSummary(campId: string): Promise<FeedbackSummary> {
  checkId(campId, "camp");
  const [ratings, appRatings, [counts], pending] = await Promise.all([
    query<{ rating: number; n: number }>("app", "SELECT rating, COUNT(*) AS n FROM camp_feedback WHERE camp_id = ? GROUP BY rating", [campId]),
    query<{ rating: number; n: number }>("app", "SELECT app_rating AS rating, COUNT(*) AS n FROM camp_feedback WHERE camp_id = ? AND app_rating IS NOT NULL GROUP BY app_rating", [campId]),
    query<{ texted: number; arrived: number }>(
      "app",
      `SELECT (SELECT COUNT(*) FROM camp_feedback_invites WHERE camp_id = ? AND texted_at IS NOT NULL) AS texted,
              (SELECT COUNT(*) FROM camp_registrations WHERE camp_id = ? AND checked_in_at IS NOT NULL AND status <> 'cancelled') AS arrived`,
      [campId, campId],
    ),
    listThanksPending(campId),
  ]);
  const tally = (rows: { rating: number; n: number }[]) => {
    const by = [1, 2, 3, 4, 5].map((n) => rows.find((r) => r.rating === n)?.n ?? 0);
    const answers = by.reduce((a, b) => a + b, 0);
    return { answers, average: answers ? by.reduce((sum, n, i) => sum + n * (i + 1), 0) / answers : null, ratings: by };
  };
  return {
    ...tally(ratings),
    app: tally(appRatings),
    texted: counts?.texted ?? 0,
    arrived: counts?.arrived ?? 0,
    pending: pending.length,
  };
}

/** Answers with something written, newest first. */
export function listFeedback(campId: string, limit = 500) {
  return query<FeedbackAnswer>(
    "app",
    "SELECT id, created_on, rating, app_rating, best, change FROM camp_feedback WHERE camp_id = ? AND (best <> '' OR change <> '') ORDER BY created_on DESC, rowid DESC LIMIT ?",
    [checkId(campId, "camp"), limit],
  );
}

/** Whether this person has given feedback (for the "How was camp?" card on their page). */
export async function hasAnswered(campId: string, registrationId: string) {
  const [row] = await query<{ answered: number }>("app", "SELECT answered FROM camp_feedback_invites WHERE camp_id = ? AND registration_id = ?", [campId, registrationId]);
  return row?.answered === 1;
}
