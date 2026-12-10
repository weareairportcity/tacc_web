import { newRegistration } from "./notify";
import { FULL_NAME_PROBLEM, isFullName, tidyName } from "./names";
import { batch, query } from "@/lib/cf";
import { CHURCHES, FELLOWSHIPS } from "@/lib/fellowships";
import { validateArrival } from "./arrival";
import { roomStatementsForRemoval } from "./assignments";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { CHILDREN_FELLOWSHIP, CHILD_PHONE_PREFIX, CONTACT_PHONE_SQL } from "./contact";
import { generateSignInCode, hashCode, looksLikeSignInCode, normalizeCode } from "./codes";
import { groupStatementsForRemoval } from "./groups";
import { getRoomType, listRoomTypes, placesFor } from "./rooms";
import {
  CampError,
  GENDERS,
  SHIRT_SIZES,
  type Camp,
  type Gender,
  type Payment,
  type Registration,
  type RegistrationInput,
  type RoomType,
} from "./types";

/**
 * Attendee registrations. Payments themselves are started and settled by the
 * Worker (src/lib/camp/payments.ts); paid_pesewas and status here are the
 * cache it keeps, never written by this file except on cancel.
 */

const COLUMNS = `r.id, r.created_at, r.camp_id, r.room_type_id, t.name AS room_type_name, r.full_name, ${CONTACT_PHONE_SQL} AS phone,
  r.email, r.gender, r.fellowship, r.pfcc, r.church, r.price_pesewas, r.full_price_pesewas, r.paid_pesewas, r.status, r.shirt_size,
  r.any_room, r.checked_in_at, r.arrival_day, r.arrival_time, r.transport`;
const FROM = "FROM camp_registrations r JOIN camp_room_types t ON t.id = r.room_type_id";

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Registering with a phone that's already registered: the page sends them to sign in instead. */
export class AlreadyRegistered extends CampError {
  constructor(readonly phone: string) {
    super("This phone number is already registered for this camp. Sign in with your code.");
  }
}

/** "" (not given) or one of SHIRT_SIZES; anything else is a mistake. */
export function checkShirtSize(raw: unknown, problems: string[]) {
  const size = String(raw ?? "").trim().toUpperCase();
  if (size && !(SHIRT_SIZES as readonly string[]).includes(size)) problems.push("Choose a T-shirt size from the list.");
  return (SHIRT_SIZES as readonly string[]).includes(size) ? (size as (typeof SHIRT_SIZES)[number]) : "";
}

/** Ghana is UTC+0, so the UTC date is Accra's. */
export const todayInGhana = () => new Date().toISOString().slice(0, 10);

/** 0551112222, +233 55 111 2222 → 233551112222. Same rule as soul winning. */
export function normalizePhone(raw: string): string | null {
  const digits = String(raw ?? "").replace(/\D/g, "");
  const full = digits.startsWith("233") ? digits : digits.startsWith("0") ? `233${digits.slice(1)}` : `233${digits}`;
  return /^233\d{9}$/.test(full) ? full : null;
}

export function registrationOpen(camp: Camp, today = todayInGhana()) {
  if (camp.status !== "open") return false;
  // A coordinator's switch (Settings) wins over the dates.
  if (camp.registration_switch) return camp.registration_switch === "open";
  return today >= camp.registration_opens_on && today <= camp.registration_closes_on;
}

/** Where a camp is in its registration window, for what attendees see. */
export function registrationPhase(camp: Camp, today = todayInGhana()): "upcoming" | "open" | "closed" {
  if (camp.status === "open" && !camp.registration_switch && today < camp.registration_opens_on) return "upcoming";
  return registrationOpen(camp, today) ? "open" : "closed";
}

/** Whole days from today to a YYYY-MM-DD date (0 if it's today or past). */
export function daysUntil(date: string, today = todayInGhana()) {
  return Math.max(0, Math.round((Date.parse(`${date}T00:00:00Z`) - Date.parse(`${today}T00:00:00Z`)) / 86_400_000));
}

/** Trims and checks the form. Throws CampError with every problem at once. */
export function validateRegistration(raw: RegistrationInput, roomTypes: RoomType[], campRequiresDetails = false) {
  const problems: string[] = [];
  const full_name = tidyName(raw.full_name);
  if (!isFullName(full_name)) problems.push(FULL_NAME_PROBLEM);
  if (full_name.length > 120) problems.push("Your name is too long.");
  // A child in Children's Church has no phone or email: the guardian's are the contact.
  const child = raw.no_contact === true;
  const phone = child ? "" : normalizePhone(raw.phone);
  if (!child && !phone) problems.push("Enter a Ghana phone number, e.g. 055 111 2222.");
  const email = String(raw.email ?? "").trim().toLowerCase();
  if (!EMAIL.test(email) || email.length > 254) problems.push(child ? "Enter your parent or guardian's email address." : "Enter a valid email address.");
  if (child && raw.fellowship !== CHILDREN_FELLOWSHIP) problems.push("Only Children's Church can register without their own phone.");
  if (!GENDERS.includes(raw.gender)) problems.push("Choose male or female.");
  const fellowship = FELLOWSHIPS.find((f) => f.name === raw.fellowship);
  if (!fellowship) problems.push("Choose your fellowship.");
  if (!(CHURCHES as readonly string[]).includes(raw.church)) problems.push("Choose your church.");
  const shirt_size = checkShirtSize(raw.shirt_size, problems);
  const is_minor = child || raw.is_minor === true;
  const guardian_name = is_minor ? String(raw.guardian_name ?? "").replace(/\s+/g, " ").trim().slice(0, 120) : "";
  const guardian_phone = is_minor ? normalizePhone(String(raw.guardian_phone ?? "")) : "";
  if (is_minor) {
    if (guardian_name.length < 2) problems.push("Enter your parent or guardian's name.");
    if (!guardian_phone) problems.push("Enter your parent or guardian's phone as a Ghana number, e.g. 024 555 0101.");
    if (raw.guardian_consent !== true) problems.push(child ? "Tick that you are the child's parent or guardian and agree to them coming." : "Tick that your parent or guardian agrees to you coming.");
  }
  const emergency_name = String(raw.emergency_name ?? "").replace(/\s+/g, " ").trim().slice(0, 120);
  const rawEmergency = String(raw.emergency_phone ?? "").trim();
  const emergency_phone = rawEmergency ? normalizePhone(rawEmergency) : "";
  const health_notes = String(raw.health_notes ?? "").trim().slice(0, 1000);
  const health_none = !health_notes && raw.health_none === true;
  if (campRequiresDetails) {
    if (!emergency_name) problems.push("Enter who we should call in an emergency, and how they're related to you.");
    if (!rawEmergency || emergency_phone === null) problems.push("Enter the emergency contact's phone as a Ghana number, e.g. 024 555 0101.");
    if (!health_notes && !health_none) problems.push("Tell us about your health, or tick that you have no health conditions.");
    if (health_notes && raw.health_consent !== true) problems.push("Tick that you agree to us keeping your health notes, or leave them empty.");
  } else if (emergency_phone === null) {
    problems.push("Enter the emergency contact's phone as a Ghana number, e.g. 024 555 0101.");
  }
  const roomType = roomTypes.find((t) => t.id === raw.room_type_id);
  if (!roomType) problems.push("Choose a room type.");
  else if (GENDERS.includes(raw.gender) && placesFor(roomType, raw.gender) === 0) {
    problems.push(`${roomType.name} is full for ${raw.gender === "male" ? "men" : "women"}. Pick another room type.`);
  }

  if (problems.length) throw new CampError(problems.join(" "));
  return {
    full_name,
    phone: child ? "" : phone!,
    child,
    email,
    gender: raw.gender,
    fellowship: fellowship!.name,
    pfcc: fellowship!.pfcc,
    church: raw.church,
    shirt_size,
    is_minor,
    guardian_name,
    guardian_phone: guardian_phone ?? "",
    emergency_name,
    emergency_phone: emergency_phone ?? "",
    health_notes: health_none ? "" : health_notes,
    health_none,
    roomType: roomType!,
  };
}

/**
 * Creates a registration and returns its sign-in code, which is shown once
 * and texted; only its hash is kept. The price is copied from the room type.
 */
export async function register(camp: Camp, raw: RegistrationInput, today = todayInGhana()) {
  if (!registrationOpen(camp, today)) throw new CampError("Registration for this camp is closed.");
  // Every problem at once, including how they'll get to camp.
  const arrivalProblems: string[] = [];
  const arrival = validateArrival(camp, raw, arrivalProblems);
  let input;
  try {
    input = validateRegistration(raw, await listRoomTypes(camp.id), camp.details_required === 1);
  } catch (err) {
    if (err instanceof CampError && arrivalProblems.length) throw new CampError(`${err.message} ${arrivalProblems.join(" ")}`);
    throw err;
  }
  if (arrivalProblems.length) throw new CampError(arrivalProblems.join(" "));

  if (input.child) {
    const [twin] = await query<{ id: string }>(
      "app",
      "SELECT id FROM camp_registrations WHERE camp_id = ? AND phone LIKE 'child:%' AND guardian_phone = ? AND lower(full_name) = lower(?) AND deleted_at IS NULL",
      [camp.id, input.guardian_phone, input.full_name],
    );
    if (twin) throw new CampError(`${input.full_name} is already registered. Use the sign-in code we texted, or choose "Forgot your code" on the sign-in page.`);
  } else {
    const [existing] = await query<{ id: string }>(
      "app",
      "SELECT id FROM camp_registrations WHERE camp_id = ? AND phone = ?",
      [camp.id, input.phone],
    );
    if (existing) throw new AlreadyRegistered(input.phone);
  }

  const id = crypto.randomUUID();
  const storedPhone = input.child ? `${CHILD_PHONE_PREFIX}${id}` : input.phone;
  const code = generateSignInCode();
  const price = input.roomType.price_pesewas;
  // Contact details stay out of the audit log.
  const after = { full_name: input.full_name, room_type_id: input.roomType.id, price_pesewas: price };
  const statements = [
    {
      sql: `INSERT INTO camp_registrations (id, camp_id, room_type_id, full_name, phone, email, gender, fellowship,
              pfcc, church, price_pesewas, status, code_hash, shirt_size, is_minor, guardian_name, guardian_phone, guardian_consent_at,
              emergency_name, emergency_phone, health_notes, health_none, health_consent_at, arrival_day, arrival_time, transport)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      params: [
        id,
        camp.id,
        input.roomType.id,
        input.full_name,
        storedPhone,
        input.email,
        input.gender,
        input.fellowship,
        input.pfcc,
        input.church,
        price,
        price === 0 ? "fully_paid" : "registered",
        hashCode(code),
        input.shirt_size,
        input.is_minor ? 1 : 0,
        input.guardian_name,
        input.guardian_phone,
        input.is_minor ? new Date().toISOString() : null,
        input.emergency_name,
        input.emergency_phone,
        input.health_notes,
        input.health_none ? 1 : 0,
        input.health_notes ? new Date().toISOString() : null,
        arrival.arrival_day,
        arrival.arrival_time,
        arrival.transport,
      ],
    },
    auditStatement({ actor: `attendee:${id}`, campId: camp.id, action: "registration.create", entity: "registration", entityId: id, after }),
  ];
  try {
    await batch("app", statements);
  } catch (err) {
    // The database refuses the last place twice over (migration 0009); say so kindly.
    if (await isFull(input.roomType.id, input.gender)) {
      throw new CampError(`${input.roomType.name} filled up while you were registering. Pick another room type.`);
    }
    throw err;
  }
  await newRegistration({
    id,
    camp_id: camp.id,
    full_name: input.full_name,
    camp_name: camp.name,
    room_type_name: input.roomType.name,
    price_pesewas: price,
    gender: input.gender,
    fellowship: input.fellowship,
    pfcc: input.pfcc,
    church: input.church,
  });
  return { id, code, child: input.child, guardianPhone: input.guardian_phone, guardianName: input.guardian_name };
}

/** True if the room type has no places left for this gender. */
export async function isFull(roomTypeId: string, gender: Gender) {
  const type = await getRoomType(roomTypeId);
  return !!type && placesFor(type, gender) === 0;
}

export async function getRegistration(id: string): Promise<Registration | null> {
  const [row] = await query<Registration>("app", `SELECT ${COLUMNS} ${FROM} WHERE r.id = ?`, [checkId(id, "registration")]);
  return row ?? null;
}

/** For session checks only: the registration plus its code hash. */
export async function getRegistrationWithCode(id: string) {
  const [row] = await query<Registration & { code_hash: string }>(
    "app",
    `SELECT ${COLUMNS}, r.code_hash ${FROM} WHERE r.id = ?`,
    [checkId(id, "registration")],
  );
  if (!row) return null;
  const { code_hash, ...registration } = row;
  return { registration: registration as Registration, codeHash: code_hash };
}

/** The registration a code opens in this camp, or null. */
export async function findByCode(campId: string, rawCode: string) {
  const code = normalizeCode(rawCode);
  if (!looksLikeSignInCode(code)) return null;
  const codeHash = hashCode(code);
  const [row] = await query<{ id: string }>(
    "app",
    "SELECT id FROM camp_registrations WHERE camp_id = ? AND code_hash = ?",
    [campId, codeHash],
  );
  return row ? { id: row.id, codeHash } : null;
}

/**
 * "Forgot your code?": issues a new code for each registration this phone
 * reaches (its own, and any children registered through it), which also signs
 * out their old sessions. Empty if there's none. Asking again within a couple
 * of minutes changes nothing: the text is still on its way, and a second code
 * would cancel it.
 */
export async function resetCode(campId: string, rawPhone: string) {
  const phone = normalizePhone(rawPhone);
  if (!phone) return [];
  const rows = await query<{ id: string; full_name: string; child: number }>(
    "app",
    `SELECT id, full_name, phone LIKE 'child:%' AS child FROM camp_registrations
     WHERE camp_id = ? AND deleted_at IS NULL AND ((phone = ?) OR (phone LIKE 'child:%' AND guardian_phone = ?))
       AND NOT EXISTS (SELECT 1 FROM camp_audit_log a WHERE a.camp_id = camp_registrations.camp_id AND a.entity_id = camp_registrations.id
         AND a.action = 'registration.code_reset' AND a.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-2 minutes'))
     ORDER BY child, created_at`,
    [campId, phone, phone],
  );
  const out: { id: string; name: string; phone: string; code: string; child: boolean }[] = [];
  for (const row of rows) {
    const code = generateSignInCode();
    await batch("app", [
      { sql: "UPDATE camp_registrations SET code_hash = ? WHERE id = ?", params: [hashCode(code), row.id] },
      auditStatement({ actor: `attendee:${row.id}`, campId, action: "registration.code_reset", entity: "registration", entityId: row.id }),
    ]);
    out.push({ id: row.id, name: row.full_name, phone, code, child: !!row.child });
  }
  return out;
}

export async function listPayments(registrationId: string): Promise<Payment[]> {
  return query<Payment>(
    "app",
    `SELECT id, created_at, registration_id, reference, amount_pesewas, fee_pesewas, charged_pesewas, status, flag, paid_at,
            bulk_id, payer_name, checkout_url
     FROM camp_payments WHERE registration_id = ? ORDER BY created_at DESC`,
    [checkId(registrationId, "registration")],
  );
}

export type FlaggedPayment = Payment & { full_name: string; phone: string };

export async function listFlaggedPayments(campId: string): Promise<FlaggedPayment[]> {
  return query<FlaggedPayment>(
    "app",
    `SELECT p.id, p.created_at, p.registration_id, p.reference, p.amount_pesewas, p.fee_pesewas, p.charged_pesewas,
            p.status, p.flag, p.paid_at, p.bulk_id, p.payer_name, r.full_name, r.phone
     FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id
     WHERE r.camp_id = ? AND p.flag IN ('amount_mismatch', 'over_balance', 'paystack_unchecked')
     ORDER BY p.created_at DESC`,
    [checkId(campId, "camp")],
  );
}

/**
 * Coordinator-only. Payments stay as they are; refunds are sent by hand and recorded.
 * Also takes the person out of their roommate group and their room. Returns a
 * warning when that group was already locked.
 */
export async function cancelRegistration(
  actor: string,
  id: string,
  extra: { sql: string; params: unknown[] }[] = [],
): Promise<{ warning: string | null }> {
  const before = await getRegistration(id);
  if (!before) throw new CampError("Unknown registration.");
  if (before.status === "cancelled") throw new CampError("This registration is already cancelled.");
  const group = await groupStatementsForRemoval(actor, before, "registration cancelled");
  await batch("app", [
    { sql: "UPDATE camp_registrations SET status = 'cancelled' WHERE id = ? AND status <> 'cancelled'", params: [id] },
    auditStatement({
      actor,
      campId: before.camp_id,
      action: "registration.cancel",
      entity: "registration",
      entityId: id,
      before: { status: before.status, paid_pesewas: before.paid_pesewas },
      after: { status: "cancelled" },
    }),
    // After the status change: the group trigger lets a cancelled person go even from a locked group.
    ...group.statements,
    ...roomStatementsForRemoval(actor, before, "registration cancelled"),
    // Pending room changes no longer apply.
    {
      sql: "UPDATE camp_requests SET status = 'withdrawn', decided_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE registration_id = ? AND kind = 'room_change' AND status = 'pending'",
      params: [id],
    },
    ...extra,
  ]);
  return { warning: group.warning };
}
