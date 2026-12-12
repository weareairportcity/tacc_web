import { batch, query } from "@/lib/cf";
import { roomStatementsForRemoval } from "./assignments";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { getGroupFor, groupStatementsForRemoval } from "./groups";
import { formatCedis } from "./money";
import { paymentMoved } from "./notify";
import { getRegistration, isFull } from "./registrations";
import { listRoomTypes, placesFor } from "./rooms";
import { fullMessage, roomFullness } from "./room-full";
import { isReopened } from "./reopened-shared";
import { paidSinceReopening } from "./reopened";
import { CampError, type Gender, type Registration, type RoomType } from "./types";

/**
 * Coordinator corrections the spec leaves manual: recording a refund sent by
 * hand (MoMo, bank or cash), and moving someone to another room type. Both are audited and
 * keep payments untouched. Callers must have checked the coordinator role.
 */

/**
 * Same rule as the Worker's refreshRegistration (workers/soulwinning/src/camp.ts):
 * paid is successful payments minus refunds, plus parts moved in, minus parts
 * moved out, and status follows from it.
 */
const NET_PAID = `((SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_payments
     WHERE registration_id = camp_registrations.id AND status = 'success')
   - (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_refunds WHERE registration_id = camp_registrations.id)
   + (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE to_registration_id = camp_registrations.id)
   - (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE from_registration_id = camp_registrations.id))`;
const refreshStatement = (registrationId: string) => ({
  sql: `UPDATE camp_registrations SET
          paid_pesewas = ${NET_PAID},
          status = CASE
            WHEN status = 'cancelled' THEN 'cancelled'
            WHEN ${NET_PAID} >= price_pesewas THEN 'fully_paid'
            WHEN ${NET_PAID} > 0 THEN 'partially_paid'
            ELSE 'registered'
          END,
          last_paid_at = (SELECT p.paid_at FROM camp_payments p WHERE p.registration_id = camp_registrations.id AND p.status = 'success' ORDER BY p.paid_at DESC LIMIT 1),
          last_paid_pesewas = (SELECT p.amount_pesewas FROM camp_payments p WHERE p.registration_id = camp_registrations.id AND p.status = 'success' ORDER BY p.paid_at DESC LIMIT 1),
          flagged_payments = (SELECT COUNT(*) FROM camp_payments p WHERE p.registration_id = camp_registrations.id AND p.flag IN ('amount_mismatch', 'over_balance'))
        WHERE id = ?`,
  params: [registrationId],
});

export async function placement(registrationId: string) {
  const [row] = await query<{ group_code: string | null; room_label: string | null }>(
    "app",
    `SELECT (SELECT g.code FROM camp_group_members m JOIN camp_groups g ON g.id = m.group_id WHERE m.registration_id = ?1) AS group_code,
            (SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = ?1) AS room_label`,
    [registrationId],
  );
  return row;
}

// ─── Refunds ─────────────────────────────────────────────────────────────────

export type Refund = {
  id: string;
  created_at: string;
  amount_pesewas: number;
  reference: string;
  note: string;
  recorded_by: string;
};

export type RefundInput = { amount_pesewas: number; reference: string; note: string };

export function listRefunds(registrationId: string): Promise<Refund[]> {
  return query<Refund>(
    "app",
    "SELECT id, created_at, amount_pesewas, reference, note, recorded_by FROM camp_refunds WHERE registration_id = ? ORDER BY created_at",
    [checkId(registrationId, "registration")],
  );
}

/** While a Moolre transfer is on the way, their money can't be refunded again or moved. */
async function assertNoTransfer(registrationId: string, name: string) {
  const [row] = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_payouts WHERE registration_id = ? AND status = 'pending'", [registrationId]);
  if (row?.n) throw new CampError(`A refund to ${name} is still on its way. Wait for Moolre to confirm it first.`);
}

/**
 * After money goes back or away from someone: says what became of their place. The database frees the
 * bed and group of anyone no longer fully paid, except someone already checked in.
 */
export async function heldAfterRefund(before: Registration, had?: Awaited<ReturnType<typeof placement>>) {
  const after = await getRegistration(before.id);
  if (!after || before.status !== "fully_paid" || after.status === "fully_paid") return null;
  const words = (p?: Awaited<ReturnType<typeof placement>>) => [p?.group_code && "a roommate group", p?.room_label && `room ${p.room_label}`].filter(Boolean).join(" and ");
  const holds = words(await placement(before.id));
  if (holds) return `${before.full_name} is no longer fully paid but still has ${holds}, because they've checked in. Remove them if they shouldn't keep it.`;
  const lost = words(had);
  return lost ? `${before.full_name} is no longer fully paid, so they've been taken out of ${lost}.` : null;
}

/**
 * Records money already sent back by hand. Lowers what the person has
 * paid; unless they're cancelled, their status follows (a Fully Paid person
 * refunded in part becomes Partially Paid). Returns a warning if they're no
 * longer fully paid but still hold a group place or a bed.
 */
export async function recordRefund(actor: string, registrationId: string, raw: RefundInput, requestId: string | null = null) {
  const before = await getRegistration(registrationId);
  if (!before) throw new CampError("Unknown registration.");
  const input = {
    amount_pesewas: raw.amount_pesewas,
    reference: String(raw.reference ?? "").trim().slice(0, 100),
    note: String(raw.note ?? "").trim().slice(0, 500),
  };
  if (!Number.isInteger(input.amount_pesewas) || input.amount_pesewas <= 0) throw new CampError("Enter the amount refunded.");
  if (input.amount_pesewas > before.paid_pesewas) {
    throw new CampError(`${before.full_name} has paid ${formatCedis(before.paid_pesewas)}, so the refund can't be more than that.`);
  }

  await assertNoTransfer(before.id, before.full_name);

  const had = await placement(before.id);
  const id = crypto.randomUUID();
  const results = await batch("app", [
    {
      // Guarded on what's actually been paid, so two coordinators can't refund the same money twice.
      sql: `INSERT INTO camp_refunds (id, registration_id, amount_pesewas, reference, note, recorded_by, request_id)
            SELECT ?, r.id, ?, ?, ?, ?, ? FROM camp_registrations r WHERE r.id = ? AND ? <= ${NET_PAID.replaceAll("camp_registrations.id", "r.id")}
            RETURNING id`,
      params: [id, input.amount_pesewas, input.reference, input.note, actor, requestId, before.id, input.amount_pesewas],
    },
    auditStatement({
      actor,
      campId: before.camp_id,
      action: "registration.refund",
      entity: "registration",
      entityId: before.id,
      before: { paid_pesewas: before.paid_pesewas, status: before.status },
      after: { refund_id: id, ...input },
      ifChanged: true,
    }),
    refreshStatement(before.id),
  ]);
  if (!results[0].results.length) throw new CampError("The amount paid changed. Please refresh and try again.");

  return { warning: await heldAfterRefund(before, had) };
}

// ─── Moving a payment ────────────────────────────────────────────────────────

/**
 * Moves a successful payment to another person in the same camp, for money
 * that went onto the wrong registration (someone paid into a friend's page).
 * The money isn't touched: only whose balance it counts towards. Both
 * registrations are recomputed in the same batch. Refused if the payment has
 * a refund against it, if the other person would end up overpaid, or if the
 * first would end up with less than their refunds.
 */
/** Money can't be moved onto someone whose room type is full (it could make them paid in full over the beds). */
async function assertNotFull(to: Registration) {
  if ((await roomFullness(to)).full) throw new CampError(`${fullMessage(to.room_type_name, to.gender)} ${to.full_name} needs to change room type before receiving money.`);
}

export async function movePayment(actor: string, paymentId: string, toRegistrationId: string) {
  const [pay] = await query<{ id: string; registration_id: string; amount_pesewas: number; status: string; reference: string }>(
    "app",
    "SELECT id, registration_id, amount_pesewas, status, reference FROM camp_payments WHERE id = ?",
    [checkId(paymentId, "payment")],
  );
  if (!pay) throw new CampError("Unknown payment.");
  if (pay.status !== "success") throw new CampError("Only a payment that went through can be moved.");
  if (pay.registration_id === toRegistrationId) throw new CampError("That payment is already on this person.");
  const [part] = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_part_moves WHERE payment_id = ?", [pay.id]);
  if (part?.n) throw new CampError("Part of this payment has already moved. Move an amount instead.");
  const [from, to] = await Promise.all([getRegistration(pay.registration_id), getRegistration(checkId(toRegistrationId, "registration"))]);
  if (!from || !to) throw new CampError("Unknown registration.");
  if (from.camp_id !== to.camp_id) throw new CampError("Both people must be in the same camp.");
  if (to.status === "cancelled") throw new CampError(`${to.full_name} has cancelled, so they can't receive a payment.`);
  await assertNotFull(to);
  if (to.paid_pesewas + pay.amount_pesewas > to.price_pesewas) {
    throw new CampError(`${to.full_name} has paid ${formatCedis(to.paid_pesewas)} of ${formatCedis(to.price_pesewas)}, so ${formatCedis(pay.amount_pesewas)} would be too much.`);
  }
  if (from.paid_pesewas - pay.amount_pesewas < 0) throw new CampError(`${from.full_name} has had a refund against this money, so it can't be moved.`);

  await assertNoTransfer(from.id, from.full_name);

  const had = await placement(from.id);
  const net = (col: string) => NET_PAID.replaceAll("camp_registrations.id", col);
  const results = await batch("app", [
    {
      // Guarded again here on what's actually paid, so a payment arriving at the same moment can't overpay.
      sql: `UPDATE camp_payments SET registration_id = ?1
            WHERE id = ?2 AND registration_id = ?3 AND status = 'success'
              AND NOT EXISTS (SELECT 1 FROM camp_refunds WHERE payment_id = ?2)
              AND NOT EXISTS (SELECT 1 FROM camp_part_moves WHERE payment_id = ?2)
              AND ${net("?1")} + amount_pesewas <= (SELECT price_pesewas FROM camp_registrations WHERE id = ?1)
              AND ${net("?3")} - amount_pesewas >= 0
            RETURNING id`,
      params: [to.id, pay.id, from.id],
    },
    auditStatement({
      actor,
      campId: from.camp_id,
      action: "payment.move",
      entity: "payment",
      entityId: pay.id,
      before: { registration_id: from.id },
      after: { registration_id: to.id, amount_pesewas: pay.amount_pesewas, reference: pay.reference },
      ifChanged: true,
    }),
    refreshStatement(from.id),
    refreshStatement(to.id),
  ]);
  if (!results[0].results.length) throw new CampError("The balances changed. Please refresh and try again.");

  await paymentMoved({ from_id: from.id, to_id: to.id, reference: pay.reference, amount_pesewas: pay.amount_pesewas, by: actor, camp_id: from.camp_id });
  return { from: from.full_name, to: to.full_name, warning: await heldAfterRefund(from, had) };
}

// ─── Moving part of a payment ────────────────────────────────────────────────

export type PartMove = {
  id: string;
  created_at: string;
  payment_id: string;
  amount_pesewas: number;
  /** "out": from this person to `other_name`. "in": the other way. */
  direction: "out" | "in";
  other_name: string;
};

/** The parts of payments moved to or from this person, oldest first. */
export function listPartMoves(registrationId: string): Promise<PartMove[]> {
  return query<PartMove>(
    "app",
    `SELECT m.id, m.created_at, m.payment_id, m.amount_pesewas,
            CASE WHEN m.from_registration_id = ?1 THEN 'out' ELSE 'in' END AS direction, o.full_name AS other_name
     FROM camp_part_moves m
     JOIN camp_registrations o ON o.id = CASE WHEN m.from_registration_id = ?1 THEN m.to_registration_id ELSE m.from_registration_id END
     WHERE m.from_registration_id = ?1 OR m.to_registration_id = ?1
     ORDER BY m.created_at, m.rowid`,
    [checkId(registrationId, "registration")],
  );
}

/** How much of payment ?pay now counts towards registration ?who. */
const HELD = (pay: string, who: string) =>
  `((SELECT CASE WHEN registration_id = ${who} THEN amount_pesewas ELSE 0 END FROM camp_payments WHERE id = ${pay})
   + (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE payment_id = ${pay} AND to_registration_id = ${who})
   - (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE payment_id = ${pay} AND from_registration_id = ${who}))`;

/**
 * Moves an amount of a payment from one person to another in the same camp. The
 * whole of an untouched payment moves as movePayment (its receipt goes too).
 * A part is recorded beside the payment, which stays as it was. No money is sent.
 * Refused if that much of the payment isn't on the first person, if refunds
 * have used it, or if the second would end up overpaid.
 */
export async function moveMoney(actor: string, paymentId: string, fromId: string, toId: string, amountPesewas: number) {
  if (!Number.isInteger(amountPesewas) || amountPesewas <= 0) throw new CampError("Enter the amount to move.");
  const [pay] = await query<{ id: string; registration_id: string; amount_pesewas: number; status: string; reference: string; parts: number; held: number }>(
    "app",
    `SELECT id, registration_id, amount_pesewas, status, reference,
            (SELECT COUNT(*) FROM camp_part_moves WHERE payment_id = ?1) AS parts, ${HELD("?1", "?2")} AS held
     FROM camp_payments WHERE id = ?1`,
    [checkId(paymentId, "payment"), checkId(fromId, "registration")],
  );
  if (!pay) throw new CampError("Unknown payment.");
  if (pay.status !== "success") throw new CampError("Only a payment that went through can be moved.");
  if (fromId === toId) throw new CampError("That money is already on this person.");
  if (pay.registration_id === fromId && !pay.parts && amountPesewas === pay.amount_pesewas) return movePayment(actor, pay.id, toId);

  const [from, to] = await Promise.all([getRegistration(fromId), getRegistration(checkId(toId, "registration"))]);
  if (!from || !to) throw new CampError("Unknown registration.");
  if (from.camp_id !== to.camp_id) throw new CampError("Both people must be in the same camp.");
  if (to.status === "cancelled") throw new CampError(`${to.full_name} has cancelled, so they can't receive money.`);
  await assertNotFull(to);
  if (pay.held <= 0) throw new CampError(`None of that payment is on ${from.full_name} any more.`);
  if (amountPesewas > pay.held) throw new CampError(`Only ${formatCedis(pay.held)} of that payment is on ${from.full_name}.`);
  if (amountPesewas > from.paid_pesewas) {
    throw new CampError(`${from.full_name} has had a refund against this money, so at most ${formatCedis(from.paid_pesewas)} can be moved.`);
  }
  if (to.paid_pesewas + amountPesewas > to.price_pesewas) {
    const room = to.price_pesewas - to.paid_pesewas;
    throw new CampError(room > 0 ? `${to.full_name} only has ${formatCedis(room)} left to pay.` : `${to.full_name} has already paid in full.`);
  }
  await assertNoTransfer(from.id, from.full_name);

  const net = (col: string) => NET_PAID.replaceAll("camp_registrations.id", col);
  const id = crypto.randomUUID();
  const had = await placement(from.id);
  const results = await batch("app", [
    {
      // Every rule again in the one statement, so two moves at once can't move the same money twice.
      sql: `INSERT INTO camp_part_moves (id, camp_id, payment_id, from_registration_id, to_registration_id, amount_pesewas, moved_by)
            SELECT ?1, f.camp_id, p.id, f.id, t.id, ?5, ?6
            FROM camp_payments p JOIN camp_registrations f ON f.id = ?3 JOIN camp_registrations t ON t.id = ?4
            WHERE p.id = ?2 AND p.status = 'success' AND f.camp_id = t.camp_id AND t.status <> 'cancelled'
              AND ?5 <= ${HELD("?2", "?3")}
              AND ?5 <= ${net("?3")}
              AND ${net("?4")} + ?5 <= t.price_pesewas
            RETURNING id`,
      params: [id, pay.id, from.id, to.id, amountPesewas, actor],
    },
    auditStatement({
      actor,
      campId: from.camp_id,
      action: "payment.move_part",
      entity: "payment",
      entityId: pay.id,
      before: { registration_id: from.id },
      after: { registration_id: to.id, amount_pesewas: amountPesewas, reference: pay.reference, move_id: id },
      ifChanged: true,
    }),
    refreshStatement(from.id),
    refreshStatement(to.id),
  ]);
  if (!results[0].results.length) throw new CampError("The balances changed. Please refresh and try again.");

  await paymentMoved({ from_id: from.id, to_id: to.id, reference: pay.reference, amount_pesewas: amountPesewas, by: actor, camp_id: from.camp_id, part: true });
  return { warning: await heldAfterRefund(from, had) };
}

// ─── Room type changes ───────────────────────────────────────────────────────

/**
 * Moves someone to another room type: the new price applies and their status
 * follows. Their group and bed belong to the old room type, so they leave
 * both. Blocked if they've paid more than the new price: record a refund of
 * the difference first.
 */
/** Runs a batch; if it failed because the room type just filled, says that instead. */
async function batchOrFull(type: RoomType, gender: Gender, statements: Parameters<typeof batch>[1]) {
  try {
    return await batch("app", statements);
  } catch (err) {
    if (await isFull(type.id, gender)) throw new CampError(`${type.name} just filled up for ${gender === "male" ? "men" : "women"}.`);
    throw err;
  }
}

/** Undoes someone's check-in, as Undo on the scanner does, for a reason. */
function checkOutStatements(actor: string, person: Registration, reason: string) {
  return [
    { sql: "UPDATE camp_registrations SET checked_in_at = NULL, checked_in_by = NULL WHERE id = ? AND checked_in_at IS NOT NULL", params: [person.id] },
    auditStatement({
      actor,
      campId: person.camp_id,
      action: "registration.check_in_undo",
      entity: "registration",
      entityId: person.id,
      before: { checked_in_at: person.checked_in_at },
      after: { reason },
      ifChanged: true,
    }),
    // The History line above is written only if the check-in was cleared, so this follows it.
    { sql: "UPDATE camp_scan_counts SET here = MAX(0, here - 1) WHERE camp_id = ? AND changes() > 0", params: [person.camp_id] },
  ];
}

export async function changeRoomType(actor: string, registrationId: string, roomTypeId: string) {
  const before = await getRegistration(registrationId);
  if (!before) throw new CampError("Unknown registration.");
  if (before.status === "cancelled") throw new CampError("This registration is cancelled.");
  const type = (await listRoomTypes(before.camp_id)).find((t) => t.id === checkId(roomTypeId, "room type"));
  if (!type) throw new CampError("Choose a room type from this camp.");
  if (type.id === before.room_type_id) throw new CampError(`${before.full_name} is already in ${type.name}.`);
  if (placesFor(type, before.gender) === 0 && !isReopened(type.id) && !(await paidSinceReopening(before.id))) {
    throw new CampError(`${type.name} is full for ${before.gender === "male" ? "men" : "women"}. Raise its places left on Rooms first if the venue has more.`);
  }
  if (before.paid_pesewas > type.price_pesewas) {
    throw new CampError(
      `${before.full_name} has paid ${formatCedis(before.paid_pesewas)}, more than ${type.name}'s price of ${formatCedis(type.price_pesewas)}. ` +
        `Send ${formatCedis(before.paid_pesewas - type.price_pesewas)} back and record the refund first.`,
    );
  }

  const reason = `room type changed to ${type.name}`;
  const moved = { ...before, room_type_id: type.id } as Registration;
  const [group, { room_label }] = await Promise.all([getGroupFor(before.id), placement(before.id)]);
  const groupRemoval = await groupStatementsForRemoval(actor, moved, reason);
  const results = await batchOrFull(type, before.gender, [
    {
      sql: `UPDATE camp_registrations SET room_type_id = ?, price_pesewas = ?
            WHERE id = ? AND status <> 'cancelled' AND room_type_id = ? AND paid_pesewas <= ?
            RETURNING id`,
      params: [type.id, type.price_pesewas, before.id, before.room_type_id, type.price_pesewas],
    },
    auditStatement({
      actor,
      campId: before.camp_id,
      action: "registration.room_type_change",
      entity: "registration",
      entityId: before.id,
      before: { room_type_id: before.room_type_id, price_pesewas: before.price_pesewas, status: before.status },
      after: { room_type_id: type.id, price_pesewas: type.price_pesewas },
      ifChanged: true,
    }),
    refreshStatement(before.id),
    // After the update: the group trigger lets them go because their room type no longer matches.
    ...groupRemoval.statements,
    ...roomStatementsForRemoval(actor, before, reason),
    // Checked in already: their bed was in the old room type, so they check in again for the new one.
    ...(before.checked_in_at ? checkOutStatements(actor, before, reason) : []),
  ]);
  if (!results[0].results.length) throw new CampError("This registration changed. Please refresh and try again.");

  const after = (await getRegistration(before.id))!;
  const notes = [
    group && `left their roommate group`,
    room_label && `left room ${room_label}`,
    before.checked_in_at && `is no longer checked in, so they need to check in again`,
    after.status !== before.status && `is now ${after.status.replace("_", " ")}`,
  ].filter(Boolean);
  return {
    checkedOut: Boolean(before.checked_in_at),
    warning: notes.length ? `${before.full_name} ${notes.join(", ")}.${groupRemoval.warning ? ` ${groupRemoval.warning}` : ""}` : null,
  };
}
