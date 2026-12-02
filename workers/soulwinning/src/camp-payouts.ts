import { netPaid, refreshRegistration } from "./camp";
import * as mo from "./moolre";
import { cedis, communeOrigin, toAttendee, toStaff } from "./notify";
import { logCampSms, sendSms, smsParts } from "./sms";
import { HttpError, UUID, json, nowIso, readJson, type AppEnv } from "./util";

/**
 * Refunds sent through Moolre. The rules that stop money going out twice:
 *
 *   - the payout row is written first, only if they've paid that much and no
 *     other transfer to them is on the way (a unique index backs this up);
 *   - the transfer is sent once, under our reference, and never resent;
 *   - only Moolre saying "failed" (or refusing it outright) releases the money.
 *     No answer means pending, settled by asking again;
 *   - only success writes the camp_refunds row, in the same batch.
 *
 * The Next server has already checked that the caller is a coordinator.
 */

type Payout = {
  id: string;
  created_at: string;
  camp_id: string;
  registration_id: string;
  request_id: string | null;
  reference: string;
  amount_pesewas: number;
  phone: string;
  channel: mo.Channel;
  note: string;
  status: "pending" | "success" | "failed" | "reversed";
  problem: string;
  requested_by: string;
};

/** "Moolre has no record" is only believed enough to release after this long. */
const RELEASE_AFTER_MS = 60 * 60 * 1000;

const audit = (env: AppEnv, p: Payout, actor: string, action: string, after: Record<string, unknown>) =>
  env.APP_DB.prepare(
    `INSERT INTO camp_audit_log (camp_id, actor, action, entity, entity_id, after_json)
     SELECT ?, ?, ?, 'registration', ?, ? WHERE changes() = 1`,
  ).bind(p.camp_id, actor, action, p.registration_id, JSON.stringify({ payout_id: p.id, reference: p.reference, amount_pesewas: p.amount_pesewas, ...after }));

/** A refund request this transfer was approving goes back to waiting. A room move that's done stays done. */
const reopenRequest = (env: AppEnv, p: Payout) =>
  env.APP_DB.prepare("UPDATE camp_requests SET status = 'pending', decided_by = NULL, decided_at = NULL WHERE id = ? AND kind = 'refund' AND status = 'approved'").bind(p.request_id ?? "");

export const payoutByReference = (env: AppEnv, reference: string) =>
  env.APP_DB.prepare("SELECT * FROM camp_payouts WHERE reference = ?").bind(reference).first<Payout>();

const payoutById = (env: AppEnv, id: string) => env.APP_DB.prepare("SELECT * FROM camp_payouts WHERE id = ?").bind(id).first<Payout>();

const campSlug = async (env: AppEnv, campId: string) =>
  (await env.APP_DB.prepare("SELECT slug FROM camps WHERE id = ?").bind(campId).first<{ slug: string }>())?.slug ?? "";

async function succeed(env: AppEnv, p: Payout, t: mo.Transfer) {
  const refundId = crypto.randomUUID();
  const now = nowIso();
  const [updated] = await env.APP_DB.batch([
    env.APP_DB.prepare(
      `UPDATE camp_payouts SET status = 'success', refund_id = ?, problem = '', transaction_id = ?, fee_pesewas = ?, checked_at = ?, completed_at = ?, raw_json = ?
       WHERE id = ? AND status = 'pending'`,
    ).bind(refundId, t.transactionId, t.feePesewas, now, now, t.raw, p.id),
    audit(env, p, p.requested_by, "registration.refund", { refund_id: refundId, phone: p.phone }),
    // Only the call that just marked it success has this refund id, so a repeat adds nothing.
    env.APP_DB.prepare(
      `INSERT INTO camp_refunds (id, registration_id, amount_pesewas, reference, note, recorded_by, request_id)
       SELECT refund_id, registration_id, amount_pesewas, COALESCE(transaction_id, reference), note, requested_by, request_id
       FROM camp_payouts WHERE id = ? AND refund_id = ?`,
    ).bind(p.id, refundId),
    refreshRegistration(env, p.registration_id),
  ]);
  if (updated.meta.changes !== 1) return;
  await toAttendee(env, p.registration_id, "request_answered", {
    title: "Your refund was sent",
    body: `${cedis(p.amount_pesewas)} was sent to ${p.phone} by mobile money.`,
    url: `/camps/${await campSlug(env, p.camp_id)}/me`,
  }).catch((err) => console.error("notify refund", err));
}

async function fail(env: AppEnv, p: Payout, problem: string, raw: string) {
  const now = nowIso();
  await env.APP_DB.batch([
    env.APP_DB.prepare("UPDATE camp_payouts SET status = 'failed', problem = ?, checked_at = ?, completed_at = ?, raw_json = ? WHERE id = ? AND status = 'pending'").bind(problem, now, now, raw, p.id),
    audit(env, p, "moolre", "registration.refund_failed", { problem }),
    reopenRequest(env, p),
  ]);
}

/**
 * Moolre took back a transfer it had called successful. The money counts as paid
 * again, unless that would be more than their price (they've since moved to a
 * cheaper room, or paid again): then the refund stays recorded and a coordinator
 * is told to send it by hand.
 */
async function reverse(env: AppEnv, p: Payout, raw: string) {
  const fits = `?1 + ${netPaid("r.id")} <= r.price_pesewas`;
  const [updated] = await env.APP_DB.batch([
    env.APP_DB.prepare(
      `UPDATE camp_payouts SET status = 'reversed', checked_at = ?2, raw_json = ?3,
         problem = CASE WHEN EXISTS (SELECT 1 FROM camp_registrations r WHERE r.id = camp_payouts.registration_id AND ${fits})
           THEN 'Moolre reversed this transfer, so they didn''t get the money.'
           ELSE 'Moolre reversed this transfer. Send them the money by hand: Commune still counts it as refunded.' END
       WHERE id = ?4 AND status = 'success'`,
    ).bind(p.amount_pesewas, nowIso(), raw, p.id),
    audit(env, p, "moolre", "registration.refund_reversed", {}),
    env.APP_DB.prepare(
      `DELETE FROM camp_refunds WHERE id = (SELECT o.refund_id FROM camp_payouts o JOIN camp_registrations r ON r.id = o.registration_id
         WHERE o.id = ?2 AND o.status = 'reversed' AND ${fits})`,
    ).bind(p.amount_pesewas, p.id),
    refreshRegistration(env, p.registration_id),
    reopenRequest(env, p),
  ]);
  if (updated.meta.changes !== 1) return;
  const { problem } = (await payoutById(env, p.id))!;
  const text = `Commune: Moolre reversed a refund of ${cedis(p.amount_pesewas)}. Reference: ${p.reference}. Please check Commune. - The Airport City Church`;
  if (env.ALERT_PHONE && (await sendSms(env, env.ALERT_PHONE, text, "Commune"))) await logCampSms(env, p.camp_id, "alert", 1, smsParts(text));
  await toStaff(env, "payment_problem", {
    title: "A refund was reversed",
    body: `${cedis(p.amount_pesewas)}: ${problem}`,
    url: `/admin/camp/${p.camp_id}/people?person=${p.registration_id}`,
  }).catch((err) => console.error("notify reversal", err));
}

/** Asks Moolre where a transfer stands and applies the answer. */
export async function settlePayout(env: AppEnv, p: Payout): Promise<mo.Transfer["outcome"] | Payout["status"]> {
  if (p.status === "failed" || p.status === "reversed" || !mo.payoutsReady(env)) return p.status;
  const t = await mo.transferStatus(env, p.reference);
  if (p.status === "success") {
    if (t.outcome === "failed") await reverse(env, p, t.raw);
  } else if (t.outcome === "success") await succeed(env, p, t);
  else if (t.outcome === "failed") await fail(env, p, t.problem, t.raw);
  else await env.APP_DB.prepare("UPDATE camp_payouts SET checked_at = ? WHERE id = ?").bind(nowIso(), p.id).run();
  return t.outcome;
}

export async function reconcilePayouts(env: AppEnv) {
  if (!mo.payoutsReady(env)) return 0;
  const { results } = await env.APP_DB.prepare("SELECT * FROM camp_payouts WHERE status = 'pending' ORDER BY checked_at LIMIT 10").all<Payout>();
  for (const p of results ?? []) await settlePayout(env, p).catch((err) => console.error("reconcile payout", p.reference, err));
  return results?.length ?? 0;
}

/**
 * Downgrades whose difference has arrived still need the move, which lives in the
 * app (it also frees their group and bed). Asks the app to do it; tried again on
 * the next run if it can't be reached.
 */
export async function finishMoves(env: AppEnv) {
  const waiting = await env.APP_DB.prepare(
    `SELECT 1 FROM camp_payouts o JOIN camp_requests q ON q.id = o.request_id
     WHERE o.status = 'success' AND q.kind = 'room_change' AND q.status = 'pending' LIMIT 1`,
  ).first();
  if (!waiting) return;
  const res = await fetch(`${env.MOVES_URL || communeOrigin(env)}/api/camp/finish-moves`, {
    method: "POST",
    headers: { Authorization: `Bearer ${env.ADMIN_SECRET}` },
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) console.error("finish moves", res.status);
}

// ─── Endpoints ───────────────────────────────────────────────────────────────

export const payoutReady = (env: AppEnv) => json({ ready: mo.payoutsReady(env) });

function readReceiver(body: { phone?: unknown; channel?: unknown }) {
  const phone = mo.localPhone(body.phone);
  const channel = typeof body.channel === "string" ? (body.channel.toUpperCase() as mo.Channel) : null;
  if (!phone) throw new HttpError(400, "Enter the mobile money number to send to, like 0241234567.");
  if (!channel || !mo.CHANNELS.includes(channel)) throw new HttpError(400, "Choose the mobile money network.");
  return { phone, channel };
}

export async function payoutName(request: Request, env: AppEnv) {
  const { phone, channel } = readReceiver(await readJson(request));
  const name = await mo.accountName(env, phone, channel);
  if (!name) throw new HttpError(400, "Moolre couldn't find a name for that number. Check the number and network.");
  return json({ name, phone, channel });
}

export async function payoutSend(request: Request, env: AppEnv) {
  const body = await readJson<Record<string, unknown>>(request);
  if (!mo.payoutsReady(env)) throw new HttpError(503, "Sending refunds through Moolre isn't switched on.");
  const { phone, channel } = readReceiver(body);
  const campId = String(body.camp_id ?? "");
  const registrationId = String(body.registration_id ?? "");
  const requestId = typeof body.request_id === "string" && UUID.test(body.request_id) ? body.request_id : null;
  const amount = Number(body.amount_pesewas);
  const actor = String(body.actor ?? "").slice(0, 200);
  const note = String(body.note ?? "").trim().slice(0, 500);
  if (!UUID.test(campId) || !UUID.test(registrationId) || !actor) throw new HttpError(400, "camp, person and sender required");
  if (!Number.isInteger(amount) || amount <= 0) throw new HttpError(400, "Enter the amount to send.");

  const id = crypto.randomUUID();
  const bytes = crypto.getRandomValues(new Uint8Array(8));
  const reference = `REFUND-${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("").toUpperCase()}`;
  // A request, when there is one, must still be waiting. A refund request is approved as the money
  // is held. A downgrade stays waiting (the app moves them once the money arrives), and only the
  // exact difference can be sent against it.
  const [inserted] = await env.APP_DB.batch([
    env.APP_DB.prepare(
      `INSERT INTO camp_payouts (id, camp_id, registration_id, request_id, reference, amount_pesewas, phone, channel, receiver_name, note, requested_by)
       SELECT ?1, r.camp_id, r.id, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9 FROM camp_registrations r
       WHERE r.id = ?10 AND r.camp_id = ?11 AND ?4 <= ${netPaid("r.id")}
         AND NOT EXISTS (SELECT 1 FROM camp_payouts WHERE registration_id = ?10 AND status = 'pending')
         AND (?2 IS NULL OR EXISTS (SELECT 1 FROM camp_requests q LEFT JOIN camp_room_types t ON t.id = q.to_room_type_id
               WHERE q.id = ?2 AND q.registration_id = ?10 AND q.status = 'pending'
                 AND (q.kind = 'refund' OR ?4 = r.paid_pesewas - t.price_pesewas)))`,
    ).bind(id, requestId, reference, amount, phone, channel, String(body.receiver_name ?? "").slice(0, 100), note, actor, registrationId, campId),
    env.APP_DB.prepare(
      `UPDATE camp_requests SET status = 'approved', decided_by = ?, decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), decision_note = ?
       WHERE id = ? AND kind = 'refund' AND status = 'pending' AND EXISTS (SELECT 1 FROM camp_payouts WHERE id = ?)`,
    ).bind(actor, note, requestId ?? "", id),
  ]);
  if (inserted.meta.changes < 1) {
    const waiting = await env.APP_DB.prepare("SELECT 1 FROM camp_payouts WHERE registration_id = ? AND status = 'pending'").bind(registrationId).first();
    throw new HttpError(409, waiting ? "A refund to them is already on its way." : "What they've paid or their request changed. Refresh and try again.");
  }
  const p = (await payoutById(env, id))!;
  await env.APP_DB.prepare(
    `INSERT INTO camp_audit_log (camp_id, actor, action, entity, entity_id, after_json) VALUES (?, ?, 'registration.refund_send', 'registration', ?, ?)`,
  )
    .bind(campId, actor, registrationId, JSON.stringify({ payout_id: id, reference, amount_pesewas: amount, phone, channel }))
    .run();

  const t = await mo.transfer(env, { externalRef: reference, phone, channel, amountPesewas: amount });
  if (t.outcome === "success") await succeed(env, p, t);
  else if (t.outcome === "failed") await fail(env, p, t.problem, t.raw);
  else await env.APP_DB.prepare("UPDATE camp_payouts SET checked_at = ?, raw_json = ? WHERE id = ? AND status = 'pending'").bind(nowIso(), t.raw, id).run();
  const now = (await payoutById(env, id))!;
  return json({ id, reference, status: now.status, problem: now.problem });
}

const pendingFor = async (env: AppEnv, request: Request) => {
  const body = await readJson<{ camp_id?: unknown; payout_id?: unknown; actor?: unknown }>(request);
  const p = await payoutById(env, String(body.payout_id ?? ""));
  if (!p || p.camp_id !== body.camp_id) throw new HttpError(404, "That transfer wasn't found.");
  return { p, actor: String(body.actor ?? "").slice(0, 200) };
};

export async function payoutCheck(request: Request, env: AppEnv) {
  const { p } = await pendingFor(env, request);
  const outcome = await settlePayout(env, p);
  const now = (await payoutById(env, p.id))!;
  return json({ status: now.status, problem: now.problem, missing: outcome === "missing" });
}

/** A coordinator giving up on a transfer Moolre has no record of. Asks again first. */
export async function payoutRelease(request: Request, env: AppEnv) {
  const { p, actor } = await pendingFor(env, request);
  if (p.status !== "pending") return json({ status: p.status });
  if (Date.now() - Date.parse(p.created_at) < RELEASE_AFTER_MS) throw new HttpError(409, "Give it an hour from when it was sent, then try again.");
  const outcome = await settlePayout(env, p);
  if (outcome === "missing") await fail(env, p, `Moolre had no record of it. Released by ${actor.split("@")[0]}.`, "");
  else if (outcome === "pending") throw new HttpError(409, "Moolre hasn't confirmed either way, so it stays held. Check the Moolre app.");
  return json({ status: (await payoutById(env, p.id))!.status });
}
