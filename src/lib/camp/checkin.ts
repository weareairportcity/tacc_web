import { batch, query, querySoon } from "@/lib/cf";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import { inScope as personInScope, scopeSql, type Scope } from "./scope";
import { earlyBalance, earlyNote } from "./half-day";
import { foodRefusal, shirtRefusal } from "./shirts";
import { roomOnCheckIn } from "./checkin-room";
import { giveKey } from "./room-keys";
import { daysUntil } from "./registrations";
import { APP_STATE_SQL, type AppState } from "./app-first";
import { CampError, type RegistrationStatus } from "./types";

/**
 * Arriving at camp, and collecting the camp T-shirt. Someone scans the QR on
 * the attendee's pass (a signed link, see tokens.ts) or finds them by name.
 * Coordinators can do it for anyone; a fellowship or PFCC leader only for
 * their own people. Doing it twice is harmless; Undo clears it. With no
 * signal, the scanning phone keeps scans and sends them later with the time
 * they happened (syncScans), checking against its copy of the list (scanRoster).
 *
 * Food: the same pass, once per person per day (the date in Ghana, which is
 * UTC). Anyone scanning food can feed anyone in the camp. Someone not yet
 * checked in is checked in by a coordinator's scan, or a key distributor's for
 * their own room type; a leader's or the food team's scan only says where to send them.
 */

/** attendance: marked present by a leader or the food team. No room: only check-in gives one. */
export type ScanMode = "checkin" | "shirt" | "food" | "attendance";

export type Arrival = {
  /** The key distributor their room was given to, if one. */
  key_owner?: string | null;
  room_id?: string | null;
  /** Who holds their room's key now, if anyone. */
  key_bearer_id?: string | null;
  key_bearer_name?: string | null;
  id: string;
  camp_id: string;
  full_name: string;
  fellowship: string;
  pfcc: string;
  status: RegistrationStatus;
  price_pesewas: number;
  paid_pesewas: number;
  room_type_id: string;
  gender: string;
  room_type_name: string;
  room_label: string | null;
  room_block: string | null;
  roommates: string | null;
  health_notes: string;
  checked_in_at: string | null;
  checked_in_by: string | null;
  shirt_size: string;
  shirt_given_at: string | null;
  shirt_given_by: string | null;
  arrival_day: string;
  full_price_pesewas: number | null;
  /** Today's food scan, if they've had it. */
  fed_at?: string | null;
  fed_by?: string | null;
  /** Marked present (attendance), which isn't checking in. */
  attended_at?: string | null;
  attended_by?: string | null;
  /** Extra attendance scans of the same pass: a flag (someone else may be holding it). */
  attended_repeats?: number | null;
};

const SELECT = `SELECT r.id, r.camp_id, r.full_name, r.fellowship, r.pfcc, r.status, r.price_pesewas, r.paid_pesewas, r.room_type_id, r.gender, t.name AS room_type_name,
    x.label AS room_label, bl.name AS room_block, r.health_notes, r.checked_in_at, r.checked_in_by, r.shirt_size, r.shirt_given_at, r.shirt_given_by, r.arrival_day, r.full_price_pesewas,
    (SELECT group_concat(o.full_name, ', ') FROM camp_room_assignments b JOIN camp_registrations o ON o.id = b.registration_id
       WHERE b.room_id = a.room_id AND b.registration_id <> r.id) AS roommates,
    (SELECT ko.holder_name FROM camp_key_owners ko WHERE ko.room_id = a.room_id) AS key_owner,
    a.room_id,
    (SELECT kb.bearer_id FROM camp_room_keys kb WHERE kb.room_id = a.room_id) AS key_bearer_id,
    (SELECT o.full_name FROM camp_room_keys kb JOIN camp_registrations o ON o.id = kb.bearer_id WHERE kb.room_id = a.room_id) AS key_bearer_name,
    fm.given_at AS fed_at, fm.given_by AS fed_by, av.marked_at AS attended_at, av.marked_by AS attended_by, av.repeats AS attended_repeats
  FROM camp_registrations r
  JOIN camp_room_types t ON t.id = r.room_type_id
  LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
  LEFT JOIN camp_rooms x ON x.id = a.room_id
  LEFT JOIN camp_room_blocks bl ON bl.id = x.block_id
  LEFT JOIN camp_meals fm ON fm.registration_id = r.id AND fm.day = strftime('%Y-%m-%d', 'now')
  LEFT JOIN camp_attendance av ON av.registration_id = r.id`;

const ALL: Scope = { kind: "all" };

const inScope = (p: Arrival, scope: Scope) => personInScope(p, scope);

/** Leaders see who someone is and what they owe, never health notes or who they share with. */
export function forViewer(p: Arrival, scope: Scope): Arrival {
  return scope.kind === "all" ? p : { ...p, health_notes: "", roommates: null };
}

export async function getArrival(registrationId: string): Promise<Arrival | null> {
  const [row] = await query<Arrival>("app", `${SELECT} WHERE r.id = ?`, [checkId(registrationId, "registration")]);
  return row ?? null;
}

async function personFor(campId: string, registrationId: string, scope: Scope) {
  const person = await getArrival(registrationId);
  if (!person || person.camp_id !== campId) throw new CampError("That pass isn't for this camp.");
  if (scope.kind === "room_type" && !inScope(person, scope)) throw new CampError(await otherRoomType(person, scope.value));
  if (scope.kind !== "all" && !inScope(person, scope)) throw new CampError(`${person.full_name} isn't in ${scope.value}.`);
  return person;
}

/** A key distributor scanned someone of another room type (or the other half of a shared one): who to direct them to. */
async function otherRoomType(person: Arrival, mine: string) {
  // Their room was given to one distributor: that's who.
  if (person.key_owner) {
    const where = person.room_type_id === mine ? `room ${person.room_label}, which is ${person.key_owner}'s` : person.room_type_name;
    return `${person.full_name} is in ${where}. Direct them to ${person.key_owner}.`;
  }
  const who = await distributorsFor(person);
  const to = who.length ? `Direct them to ${orList(who)}.` : "Direct them to a coordinator.";
  const where = person.room_type_id === mine ? `${person.room_type_name}, ${person.gender === "male" ? "men's" : "women's"} rooms` : person.room_type_name;
  return `${person.full_name} is in ${where}. ${to}`;
}

/** The key distributors for someone's room type and half, by name. */
async function distributorsFor(person: Arrival) {
  const names = await query<{ holder_name: string }>(
    "app",
    `SELECT holder_name FROM camp_leader_codes WHERE scope_kind = 'keys' AND scope_value = ? AND (scope_gender IS NULL OR scope_gender = ?)
       AND revoked_at IS NULL AND holder_name IS NOT NULL ORDER BY holder_name COLLATE NOCASE`,
    [person.room_type_id, person.gender],
  );
  return names.map((n) => n.holder_name);
}

const orList = (who: string[]) => (who.length > 1 ? `${who.slice(0, -1).join(", ")} or ${who[who.length - 1]}` : who[0]);

/** Fed by someone who can't check them in: where to send them. */
async function goCheckIn(person: Arrival) {
  const first = person.full_name.trim().split(/\s+/)[0];
  const who = person.key_owner ? [person.key_owner] : await distributorsFor(person);
  const to = who.length ? `the key distributors (${orList(who)})` : "the key distributors";
  return `${first} hasn't checked in yet. Send them to ${to} to check in.`;
}

/** One person's details when a name is tapped: on Check-in, and on a leader's People. */
export type PersonCard = Arrival & {
  phone: string;
  emergency_name: string;
  emergency_phone: string;
  /** Under 18, with a parent or guardian to call. Empty for leaders. */
  guardian: string;
  any_room: number;
  /** People in their roommate group, or null if they're in none. */
  group_size: number | null;
  /** So leaders know whether they can message this person in the app. */
  app: AppState;
};

/** Leaders get phone, money, room, arrival and T-shirt; health notes, emergency contacts and roommates stay with coordinators. */
export async function personCard(campId: string, registrationId: string, scope: Scope = ALL): Promise<PersonCard> {
  const person = forViewer(await personFor(checkId(campId, "camp"), registrationId, scope), scope);
  const [extra] = await query<
    Pick<PersonCard, "phone" | "emergency_name" | "emergency_phone" | "any_room" | "group_size" | "app"> & { is_minor: number; guardian_name: string; guardian_phone: string }
  >(
    "app",
    `SELECT r.phone, r.emergency_name, r.emergency_phone, r.any_room, r.is_minor, r.guardian_name, r.guardian_phone, ${APP_STATE_SQL} AS app,
       (SELECT COUNT(*) FROM camp_group_members m WHERE m.group_id = (SELECT group_id FROM camp_group_members WHERE registration_id = r.id)) AS group_size
     FROM camp_registrations r WHERE r.id = ?`,
    [person.id],
  );
  const leader = scope.kind !== "all";
  return {
    ...person,
    phone: extra?.phone ?? "",
    emergency_name: leader ? "" : (extra?.emergency_name ?? ""),
    emergency_phone: leader ? "" : (extra?.emergency_phone ?? ""),
    guardian: leader || !extra?.is_minor ? "" : [extra.guardian_name, extra.guardian_phone ? `0${extra.guardian_phone.slice(3)}` : ""].filter(Boolean).join(" · "),
    any_room: extra?.any_room ?? 0,
    group_size: extra?.group_size || null,
    app: extra?.app ?? "none",
  };
}

export const ARRIVALS_PAGE = 50;
export type ArrivalTab = "here" | "notYet";

/**
 * One page of the lists: who's arrived (or collected a T-shirt), newest first, or who's still
 * to come, A to Z. The page reads only the rows it shows, not the whole camp.
 */
export async function arrivalPage(campId: string, mode: ScanMode, tab: ArrivalTab, scope: Scope = ALL, offset = 0, limit = ARRIVALS_PAGE) {
  const s = scopeSql(scope);
  const at = AT[mode];
  const id = checkId(campId, "camp");
  const page = [Math.max(1, Math.min(200, Math.floor(limit))), Math.max(0, Math.floor(offset))];
  const rows =
    tab === "here"
      ? await query<Arrival>("app", `${SELECT} WHERE r.camp_id = ?${s.sql} AND ${at} IS NOT NULL ORDER BY ${at} DESC LIMIT ? OFFSET ?`, [id, ...s.params, ...page])
      : await query<Arrival>("app", `${SELECT} WHERE r.camp_id = ?${s.sql} AND ${at} IS NULL AND r.status <> 'cancelled' ORDER BY r.full_name LIMIT ? OFFSET ?`, [id, ...s.params, ...page]);
  return rows.map((p) => forViewer(p, scope));
}

/** The first page of both lists. */
export async function arrivalLists(campId: string, mode: ScanMode = "checkin", scope: Scope = ALL) {
  const [here, notYet] = await Promise.all([arrivalPage(campId, mode, "here", scope), arrivalPage(campId, mode, "notYet", scope)]);
  return { here, notYet };
}

const COLUMNS = { checkin: ["checked_in_at", "checked_in_by"], shirt: ["shirt_given_at", "shirt_given_by"] } as const;
/** When it was done, for the lists: for food, today's scan. */
const AT = { checkin: "r.checked_in_at", shirt: "r.shirt_given_at", food: "fm.given_at", attendance: "COALESCE(av.marked_at, r.checked_in_at)" } as const;
const TALLY = { checkin: "here", shirt: "shirts" } as const;
const ACTIONS = { checkin: "registration.check_in", shirt: "registration.shirt_given" } as const;

const DAY = 24 * 60 * 60 * 1000;

/** When a scan kept on a phone really happened: not in the future, and no older than a week. */
export function scanTime(at: unknown, now = Date.now()): string | null {
  const t = typeof at === "string" ? Date.parse(at) : NaN;
  if (!Number.isFinite(t) || t > now || t < now - 7 * DAY) return null;
  return new Date(t).toISOString();
}

/** Who a refused scan was, for the scanner's card: only someone this phone may see. */
export async function refusedPerson(campId: string, registrationId: string, scope: Scope = ALL, anyone = false) {
  const person = await getArrival(registrationId);
  if (!person || person.camp_id !== campId || (!anyone && scope.kind !== "all" && !inScope(person, scope))) return null;
  return forViewer(person, scope);
}

/** Checks someone in, or marks their T-shirt given. `already` when it was done before. `at`: when, for a scan sent late. */
export async function markScan(actor: string, campId: string, registrationId: string, mode: ScanMode, scope: Scope = ALL, at: string | null = null, owner: string | null = null): Promise<Scanned> {
  if (mode === "food") return markFood(actor, campId, registrationId, scope, at, owner);
  if (mode === "attendance") return markAttendance(actor, campId, registrationId, scope, at);
  let person = await personFor(campId, registrationId, scope);
  if (person.status === "cancelled") throw new CampError(`${person.full_name}'s registration is cancelled.`);
  const done = mode === "checkin" ? person.checked_in_at : person.shirt_given_at;
  if (done) return { person: forViewer(person, scope), already: true, room: null, keyable: mode === "checkin" && keyable(person, scope), keyGiven: false };
  // Check-in opens the night before camp.
  let early: string | null = null;
  if (mode === "checkin") {
    const [camp] = await query<{ starts_on: string; half_price_day: string }>("app", "SELECT starts_on, half_price_day FROM camps WHERE id = ?", [campId]);
    if (camp && daysUntil(camp.starts_on) > 1) throw new CampError("Check-in opens the night before camp.");
    if (camp && (early = await chargeEarly(actor, campId, person, camp, (at ?? new Date().toISOString()).slice(0, 10)))) person = (await getArrival(person.id))!;
  }
  // Anyone can check in; only people who've paid in full get a bed (roomOnCheckIn), and they get one the moment they finish paying (paid-later.ts).
  if (mode === "shirt" && person.status !== "fully_paid") {
    const [camp] = await query<{ shirt_paid_only: number }>("app", "SELECT shirt_paid_only FROM camps WHERE id = ?", [campId]);
    if (camp?.shirt_paid_only) throw new CampError(shirtRefusal(person.full_name, person.price_pesewas - person.paid_pesewas));
  }
  const [column, by] = COLUMNS[mode];
  await batch("app", [
    {
      sql: `UPDATE camp_registrations SET ${column} = COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ${by} = ? WHERE id = ? AND ${column} IS NULL`,
      params: [at, actor, person.id],
    },
    // The running total moves only when the scan above changed something (camp_scan_counts).
    {
      sql: `INSERT INTO camp_scan_counts (camp_id, ${TALLY[mode]}) SELECT ?, 1 WHERE changes() = 1
            ON CONFLICT (camp_id) DO UPDATE SET ${TALLY[mode]} = ${TALLY[mode]} + 1`,
      params: [campId],
    },
    auditStatement({
      actor,
      campId,
      action: ACTIONS[mode],
      entity: "registration",
      entityId: person.id,
      after: mode === "shirt" || at ? { ...(mode === "shirt" ? { size: person.shirt_size } : {}), ...(at ? { scanned_at: at, sent_late: true } : {}) } : undefined,
      ifChanged: true,
    }),
  ]);
  // Checking in gives a bed: their own room if they have one, else one is found or opened for them.
  const room = mode === "checkin" ? await roomOnCheckIn(actor, person.id) : null;
  let after = (await getArrival(person.id))!;
  // The first one checked in to a room holds its key.
  const firstKey = mode === "checkin" && owner && (await firstIn(after, scope));
  if (firstKey) {
    try {
      await giveKey(actor, owner, campId, after.room_id!, after.id, scope, { auto: true });
      after = (await getArrival(person.id))!;
    } catch (err) {
      // Someone else got it at the same moment, or the room isn't this phone's: the card offers it instead.
      if (!(err instanceof CampError)) console.error("first key", err);
    }
  }
  // A distributor checked in someone whose new bed is in another distributor's room: say who has that key.
  const elsewhere = room && scope.kind === "room_type" && scope.holder && after.key_owner && after.key_owner !== scope.holder;
  const told = elsewhere ? { ...room, warning: [room.warning, `Room ${after.room_label} is ${after.key_owner}'s. Direct them to ${after.key_owner} for the key.`].filter(Boolean).join(" ") } : room;
  // Came before the half-price day: say why they now owe.
  if (told && early) told.warning = [early, told.warning].filter(Boolean).join(" ");
  return {
    person: forViewer(after, scope),
    already: false,
    room: told,
    keyable: mode === "checkin" && keyable(after, scope),
    keyGiven: Boolean(firstKey && after.key_bearer_id === after.id),
  };
}

export type Scanned = {
  person: Arrival;
  /** Done before: for food, already fed today. */
  already: boolean;
  room: Awaited<ReturnType<typeof roomOnCheckIn>> | null;
  keyable: boolean;
  keyGiven: boolean;
  /** Food: this scan checked them in too. */
  checkedIn?: boolean;
  /** Food: not checked in, and this phone can't do it. */
  warning?: string | null;
};

/**
 * Food for today. Refused if the camp hasn't opened, they're cancelled or not
 * paid in full, or they came early on the half price. Not checked in yet: a
 * coordinator's scan checks them in (and a key distributor's, for their room
 * type); anyone else is told where to send them. They still get the food.
 */
async function markFood(actor: string, campId: string, registrationId: string, scope: Scope, at: string | null, owner: string | null): Promise<Scanned> {
  const person = await getArrival(registrationId);
  if (!person || person.camp_id !== campId) throw new CampError("That pass isn't for this camp.");
  if (person.status === "cancelled") throw new CampError(`${person.full_name}'s registration is cancelled.`);
  const day = (at ?? new Date().toISOString()).slice(0, 10);
  const mealOf = async () =>
    (await query<{ given_at: string; given_by: string }>("app", "SELECT given_at, given_by FROM camp_meals WHERE registration_id = ? AND day = ?", [person.id, day]))[0] ?? null;
  const fed = (p: Arrival, meal: { given_at: string; given_by: string }) => forViewer({ ...p, fed_at: meal.given_at, fed_by: meal.given_by }, scope);
  const before = await mealOf();
  if (before) return { person: fed(person, before), already: true, room: null, keyable: false, keyGiven: false };
  const [camp] = await query<{ starts_on: string; half_price_day: string; coordinator_food: number }>(
    "app",
    "SELECT starts_on, half_price_day, coordinator_food FROM camps WHERE id = ?",
    [campId],
  );
  // Settings can turn food scanning off for everyone (the column's name is from when it was coordinators only).
  if (camp?.coordinator_food === 0) throw new CampError("Food scanning is off for now. A coordinator can turn it back on in Settings.");
  if (camp && daysUntil(camp.starts_on) > 1) throw new CampError("Food scanning opens the night before camp.");
  // The food team (leader:food:…) sees everyone but checks nobody in: like a leader, they say where to go.
  const checksIn = !actor.startsWith("leader:food:") && (scope.kind === "all" || (scope.kind === "room_type" && inScope(person, scope)));
  // Checked in, or marked present, is enough for food, paid or not. Anyone else who still owes waits till they are.
  if (!person.checked_in_at && !person.attended_at && !checksIn && person.status !== "fully_paid") throw new CampError(foodRefusal(person.full_name, person.price_pesewas - person.paid_pesewas));

  // Here but not checked in: whoever can, checks them in now.
  let checked: Scanned | null = null;
  let warning: string | null = null;
  if (!person.checked_in_at) {
    if (checksIn) checked = await markScan(actor, campId, person.id, "checkin", scope, at, owner);
    else if (scope.kind === "room_type") warning = `Not checked in yet. ${await otherRoomType(person, scope.value)}`;
    else warning = await goCheckIn(person);
  }
  await batch("app", [
    {
      sql: `INSERT INTO camp_meals (registration_id, day, camp_id, given_at, given_by) VALUES (?, ?, ?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ?)
            ON CONFLICT (registration_id, day) DO NOTHING`,
      params: [person.id, day, campId, at, actor],
    },
    {
      sql: `INSERT INTO camp_meal_counts (camp_id, day, n) SELECT ?, ?, 1 WHERE changes() = 1
            ON CONFLICT (camp_id, day) DO UPDATE SET n = n + 1`,
      params: [campId, day],
    },
    auditStatement({
      actor,
      campId,
      action: "registration.meal",
      entity: "registration",
      entityId: person.id,
      after: { day, ...(at ? { scanned_at: at, sent_late: true } : {}) },
      ifChanged: true,
    }),
  ]);
  const meal = await mealOf();
  const after = (await getArrival(person.id)) ?? person;
  // Another phone fed them at the same moment.
  if (!meal || meal.given_by !== actor) return { person: meal ? fed(after, meal) : forViewer(after, scope), already: true, room: null, keyable: false, keyGiven: false };
  return {
    person: fed(after, meal),
    already: false,
    room: checked?.room ?? null,
    keyable: checked?.keyable ?? false,
    keyGiven: checked?.keyGiven ?? false,
    checkedIn: Boolean(checked && !checked.already),
    warning: warning ?? checked?.room?.warning ?? null,
  };
}

/**
 * Attendance: a leader (their own people) or the food team marks someone as here. Once per
 * person. It gives no room and doesn't check them in: they're told to go to the key
 * distributors for that. Someone already checked in is already present.
 */
async function markAttendance(actor: string, campId: string, registrationId: string, scope: Scope, at: string | null): Promise<Scanned> {
  const person = await personFor(campId, registrationId, scope);
  if (person.status === "cancelled") throw new CampError(`${person.full_name}'s registration is cancelled.`);
  const none = { room: null, keyable: false, keyGiven: false };
  if (person.attended_at) {
    // Scanned twice: flagged, and kept in History, since someone else may be holding the pass.
    await batch("app", [
      { sql: "UPDATE camp_attendance SET repeats = repeats + 1 WHERE registration_id = ?", params: [person.id] },
      auditStatement({ actor, campId, action: "registration.attendance_again", entity: "registration", entityId: person.id, after: at ? { scanned_at: at, sent_late: true } : {} }),
    ]);
    const again = (await getArrival(person.id)) ?? person;
    return { person: forViewer(again, scope), already: true, ...none, warning: "Scanned twice: this pass was already marked present." };
  }
  if (person.checked_in_at) return { person: forViewer(person, scope), already: true, ...none };
  const [camp] = await query<{ starts_on: string }>("app", "SELECT starts_on FROM camps WHERE id = ?", [campId]);
  if (camp && daysUntil(camp.starts_on) > 1) throw new CampError("Attendance opens the night before camp.");
  await batch("app", [
    {
      sql: `INSERT INTO camp_attendance (registration_id, camp_id, marked_at, marked_by) VALUES (?, ?, COALESCE(?, strftime('%Y-%m-%dT%H:%M:%fZ', 'now')), ?)
            ON CONFLICT (registration_id) DO NOTHING`,
      params: [person.id, campId, at, actor],
    },
    auditStatement({
      actor,
      campId,
      action: "registration.attendance",
      entity: "registration",
      entityId: person.id,
      after: at ? { scanned_at: at, sent_late: true } : {},
      ifChanged: true,
    }),
  ]);
  const after = (await getArrival(person.id)) ?? person;
  if (after.attended_by !== actor) return { person: forViewer(after, scope), already: true, ...none };
  const first = after.full_name.trim().split(/\s+/)[0];
  const who = after.key_owner ? [after.key_owner] : await distributorsFor(after);
  const to = who.length ? `the key distributors (${orList(who)})` : "the key distributors";
  return { person: forViewer(after, scope), already: false, ...none, warning: `Not checked in yet. Send ${first} to ${to} to check in and get their room.` };
}

async function undoAttendance(actor: string, campId: string, registrationId: string, scope: Scope, anyone: boolean) {
  const person = await personFor(campId, registrationId, scope);
  if (person.attended_by && !anyone && person.attended_by !== actor) throw new CampError("Only whoever marked them, or a coordinator, can take that back.");
  await batch("app", [
    { sql: "DELETE FROM camp_attendance WHERE registration_id = ?", params: [person.id] },
    auditStatement({ actor, campId, action: "registration.attendance_undo", entity: "registration", entityId: person.id, ifChanged: true }),
  ]);
}

/** No key holder yet, and nobody else in the room has checked in: they're the first in. */
async function firstIn(p: Arrival, scope: Scope) {
  if (!keyable(p, scope)) return false;
  const [row] = await query<{ n: number }>(
    "app",
    `SELECT COUNT(*) AS n FROM camp_room_assignments a JOIN camp_registrations r ON r.id = a.registration_id
     WHERE a.room_id = ? AND r.id <> ? AND r.checked_in_at IS NOT NULL`,
    [p.room_id, p.id],
  );
  return (row?.n ?? 0) === 0;
}

/**
 * The scanner can offer to hand them their room's key: they're checked in and paid, the room has
 * no key holder yet, and the room is this phone's to give (a coordinator's, or this distributor's).
 */
function keyable(p: Arrival, scope: Scope) {
  if (!p.room_id || p.key_bearer_id || !p.checked_in_at || p.status !== "fully_paid") return false;
  return !(scope.kind === "room_type" && scope.holder && p.key_owner && p.key_owner !== scope.holder);
}

/**
 * They took the half price for the late day and are here before it: their
 * arrival day moves to today, so the full price applies. They still check in,
 * with no room until it's paid. Ghana is on UTC, so the date of the scan is the
 * day. Returns why they now owe, or null.
 */
async function chargeEarly(actor: string, campId: string, person: Arrival, camp: { starts_on: string; half_price_day: string }, today: string) {
  const balance = earlyBalance(camp.half_price_day, person);
  if (!balance || today >= camp.half_price_day) return null;
  const day = today < camp.starts_on ? camp.starts_on : today;
  await batch("app", [
    { sql: "UPDATE camp_registrations SET arrival_day = ? WHERE id = ? AND arrival_day = ?", params: [day, person.id, person.arrival_day] },
    auditStatement({
      actor,
      campId,
      action: "registration.arrival",
      entity: "registration",
      entityId: person.id,
      before: { arrival_day: person.arrival_day },
      after: { arrival_day: day, note: "Arrived early: full price applies" },
      ifChanged: true,
    }),
  ]);
  return earlyNote(person.full_name, camp.half_price_day);
}

export async function undoScan(actor: string, campId: string, registrationId: string, mode: ScanMode, scope: Scope = ALL, day: string | null = null, anyone = scope.kind === "all") {
  if (mode === "food") return undoFood(actor, campId, registrationId, day, anyone);
  if (mode === "attendance") return undoAttendance(actor, campId, registrationId, scope, anyone);
  const person = await personFor(campId, registrationId, scope);
  const [at, by] = COLUMNS[mode];
  await batch("app", [
    { sql: `UPDATE camp_registrations SET ${at} = NULL, ${by} = NULL WHERE id = ? AND ${at} IS NOT NULL`, params: [person.id] },
    { sql: `UPDATE camp_scan_counts SET ${TALLY[mode]} = MAX(0, ${TALLY[mode]} - 1) WHERE camp_id = ? AND changes() = 1`, params: [campId] },
    auditStatement({ actor, campId, action: `${ACTIONS[mode]}_undo`, entity: "registration", entityId: person.id, ifChanged: true }),
    // Not checked in means not holding a key: it goes back to the distributors (they took it as first in).
    ...(mode === "checkin" && person.key_bearer_id === person.id && person.room_id
      ? [
          { sql: "UPDATE camp_room_keys SET bearer_id = NULL, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE room_id = ? AND bearer_id = ?", params: [person.room_id, person.id] },
          auditStatement({
            actor,
            campId,
            action: "key.take",
            entity: "room",
            entityId: person.room_id,
            before: { bearer_id: person.id, bearer_name: person.full_name, room: person.room_label },
            after: { reason: "check-in undone" },
            ifChanged: true,
          }),
        ]
      : []),
  ]);
}

/** Takes back a food scan (today's, or the day given). Coordinators can take back anyone's; everyone else only their own. History keeps both. */
async function undoFood(actor: string, campId: string, registrationId: string, on: string | null, anyone: boolean) {
  const person = await getArrival(registrationId);
  if (!person || person.camp_id !== campId) throw new CampError("That pass isn't for this camp.");
  const day = on && /^\d{4}-\d{2}-\d{2}$/.test(on) ? on : new Date().toISOString().slice(0, 10);
  const mine = anyone ? "" : " AND given_by = ?";
  const [meal] = await query<{ given_by: string }>("app", `SELECT given_by FROM camp_meals WHERE registration_id = ? AND day = ?`, [person.id, day]);
  if (meal && !anyone && meal.given_by !== actor) throw new CampError("Only whoever scanned it, or a coordinator, can take that back.");
  await batch("app", [
    { sql: `DELETE FROM camp_meals WHERE registration_id = ? AND day = ?${mine}`, params: [person.id, day, ...(mine ? [actor] : [])] },
    { sql: "UPDATE camp_meal_counts SET n = MAX(0, n - 1) WHERE camp_id = ? AND day = ? AND changes() = 1", params: [campId, day] },
    auditStatement({ actor, campId, action: "registration.meal_undo", entity: "registration", entityId: person.id, after: { day }, ifChanged: true }),
  ]);
}

/** The days with food scans, and today: the Food list's tabs, newest last. */
export async function foodDays(campId: string) {
  const rows = await query<{ day: string }>("app", "SELECT DISTINCT day FROM camp_meal_counts WHERE camp_id = ? AND n > 0", [checkId(campId, "camp")]);
  const today = new Date().toISOString().slice(0, 10);
  return [...new Set([...rows.map((r) => r.day), today])].sort();
}

/** Who had food on one day, newest first, 50 at a time. `fed_at`/`fed_by` are that day's scan. */
export async function foodOn(campId: string, day: string, scope: Scope = ALL, offset = 0, limit = ARRIVALS_PAGE) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) throw new CampError("Pick a day.");
  const s = scopeSql(scope);
  const rows = await query<Arrival & { meal_at: string; meal_by: string }>(
    "app",
    `${SELECT.replace("SELECT ", "SELECT m.given_at AS meal_at, m.given_by AS meal_by, ")}
     JOIN camp_meals m ON m.registration_id = r.id AND m.day = ?
     WHERE r.camp_id = ?${s.sql} ORDER BY m.given_at DESC LIMIT ? OFFSET ?`,
    [day, checkId(campId, "camp"), ...s.params, Math.max(1, Math.min(200, Math.floor(limit))), Math.max(0, Math.floor(offset))],
  );
  return rows.map(({ meal_at, meal_by, ...p }) => forViewer({ ...p, fed_at: meal_at, fed_by: meal_by }, scope));
}

export type FoodEvent = { at: string; day: string; actor: string; undone: boolean };

/** Someone's food: each day's scan that stands, and every scan and take-back as it happened. */
export async function foodHistory(campId: string, registrationId: string) {
  const person = await getArrival(registrationId);
  if (!person || person.camp_id !== campId) throw new CampError("That pass isn't for this camp.");
  const [meals, log] = await Promise.all([
    query<{ day: string; given_at: string; given_by: string }>("app", "SELECT day, given_at, given_by FROM camp_meals WHERE registration_id = ? ORDER BY day DESC", [person.id]),
    query<{ created_at: string; actor: string; action: string; after_json: string | null }>(
      "app",
      `SELECT created_at, actor, action, after_json FROM camp_audit_log
       WHERE action IN ('registration.meal', 'registration.meal_undo') AND entity_id = ? ORDER BY id DESC LIMIT 100`,
      [person.id],
    ),
  ]);
  const events: FoodEvent[] = log.map((l) => {
    const after = l.after_json ? (JSON.parse(l.after_json) as { day?: string; scanned_at?: string }) : {};
    return { at: after.scanned_at ?? l.created_at, day: after.day ?? l.created_at.slice(0, 10), actor: l.actor, undone: l.action === "registration.meal_undo" };
  });
  return { id: person.id, full_name: person.full_name, fellowship: person.fellowship, room_label: person.room_label, meals, events };
}

// The names the rest of the app already uses.
export const checkIn = (actor: string, campId: string, id: string, scope: Scope = ALL) => markScan(actor, campId, id, "checkin", scope);
export const undoCheckIn = (actor: string, campId: string, id: string, scope: Scope = ALL) => undoScan(actor, campId, id, "checkin", scope);

export type ScanCounts = {
  here: number;
  expected: number;
  shirts: number;
  /** Fed today. */
  fed: number;
  /** Checked in but not paid in full: here, with no room yet. */
  owing: number;
  /** Checked in or marked present. */
  present: number;
  /** Per T-shirt size: how many given, of how many asked for. "" is no size given. */
  sizes: { size: string; given: number; total: number }[];
};

/**
 * Every scanning phone asks every 20 s. For the whole camp, who's here and how many T-shirts
 * are out come from running totals (one row); how many are expected and the sizes change
 * slowly, so one answer is shared for a few minutes. A leader's own people are few, so theirs
 * are counted directly, shared for a few seconds.
 */
export async function arrivalCounts(campId: string, scope: Scope = ALL): Promise<ScanCounts> {
  const s = scopeSql(scope);
  const id = checkId(campId, "camp");
  const all = scope.kind === "all";
  // A leader's or distributor's own people are few: today's food is counted along with the rest.
  const fedSql = all ? "0" : "COALESCE(SUM(EXISTS (SELECT 1 FROM camp_meals m WHERE m.registration_id = r.id AND m.day = strftime('%Y-%m-%d', 'now'))), 0)";
  const [[row], [tally], [meals], sizes] = await Promise.all([
    querySoon<{ here: number; expected: number; shirts: number; fed: number; owing: number; present: number }>(
      "app",
      `SELECT COALESCE(SUM(r.checked_in_at IS NOT NULL), 0) AS here, COALESCE(SUM(r.status <> 'cancelled'), 0) AS expected,
              COALESCE(SUM(r.shirt_given_at IS NOT NULL), 0) AS shirts, ${fedSql} AS fed,
              COALESCE(SUM(r.checked_in_at IS NOT NULL AND r.status <> 'fully_paid' AND r.status <> 'cancelled'), 0) AS owing,
              COALESCE(SUM(r.status <> 'cancelled' AND (r.checked_in_at IS NOT NULL OR EXISTS (SELECT 1 FROM camp_attendance v WHERE v.registration_id = r.id))), 0) AS present
       FROM camp_registrations r WHERE r.camp_id = ?${s.sql}`,
      [id, ...s.params],
      all ? 300 : 5,
    ),
    all
      ? query<{ here: number; shirts: number }>("app", "SELECT here, shirts FROM camp_scan_counts WHERE camp_id = ?", [id])
      : Promise.resolve([] as { here: number; shirts: number }[]),
    all
      ? query<{ fed: number }>("app", "SELECT n AS fed FROM camp_meal_counts WHERE camp_id = ? AND day = strftime('%Y-%m-%d', 'now')", [id])
      : Promise.resolve([] as { fed: number }[]),
    querySoon<{ size: string; given: number; total: number }>(
      "app",
      `SELECT r.shirt_size AS size, SUM(r.shirt_given_at IS NOT NULL) AS given, COUNT(*) AS total
       FROM camp_registrations r WHERE r.camp_id = ?${s.sql} AND r.status <> 'cancelled' GROUP BY r.shirt_size`,
      [id, ...s.params],
      scope.kind === "all" ? 300 : 5,
    ),
  ]);
  const order = ["S", "M", "L", "XL", "2XL", "3XL", "4XL", ""];
  const counts = { ...(row ?? { here: 0, expected: 0, shirts: 0, fed: 0, owing: 0, present: 0 }), ...(tally ?? {}), ...(all ? { fed: meals?.fed ?? 0 } : {}) };
  return { ...counts, sizes: sizes.sort((a, b) => order.indexOf(a.size) - order.indexOf(b.size)) };
}

export type FellowshipAttendance = { fellowship: string; pfcc: string; total: number; present: number };

/** Coordinators: every fellowship ranked by the share of its people who've arrived (checked in or marked present). */
export async function attendanceByFellowship(campId: string) {
  return query<FellowshipAttendance>(
    "app",
    `SELECT r.fellowship, MAX(r.pfcc) AS pfcc, COUNT(*) AS total,
       SUM(r.checked_in_at IS NOT NULL OR EXISTS (SELECT 1 FROM camp_attendance v WHERE v.registration_id = r.id)) AS present
     FROM camp_registrations r WHERE r.camp_id = ? AND r.status <> 'cancelled' AND r.fellowship <> ''
     GROUP BY r.fellowship
     ORDER BY CAST(present AS REAL) / total DESC, present DESC, r.fellowship`,
    [checkId(campId, "camp")],
  );
}

/** Here (marked present or checked in) and not paid in full: the Attendance page's "still owing" list, A to Z. */
export async function presentOwing(campId: string, scope: Scope = ALL) {
  const s = scopeSql(scope);
  const rows = await query<Arrival>(
    "app",
    `${SELECT} WHERE r.camp_id = ?${s.sql} AND (av.marked_at IS NOT NULL OR r.checked_in_at IS NOT NULL)
       AND r.status IN ('registered', 'partially_paid') ORDER BY r.full_name LIMIT 500`,
    [checkId(campId, "camp"), ...s.params],
  );
  return rows.map((p) => forViewer(p, scope));
}

export async function recentArrivals(campId: string, mode: ScanMode = "checkin", scope: Scope = ALL, limit = 12) {
  const s = scopeSql(scope);
  const at = AT[mode];
  const rows = await query<Arrival>("app", `${SELECT} WHERE r.camp_id = ?${s.sql} AND ${at} IS NOT NULL ORDER BY ${at} DESC LIMIT ?`, [
    checkId(campId, "camp"),
    ...s.params,
    limit,
  ]);
  return rows.map((p) => forViewer(p, scope));
}

/** "Find them by name" when there's no QR. */
export async function findArrivals(campId: string, term: string, scope: Scope = ALL, anyone = false) {
  const q = String(term ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  if (q.length < 2) return [] as Arrival[];
  const s = scopeSql(anyone ? ALL : scope);
  const rows = await query<Arrival>(
    "app",
    `${SELECT} WHERE r.camp_id = ?${s.sql} AND r.status <> 'cancelled' AND r.full_name LIKE ? ESCAPE '\\' ORDER BY r.full_name LIMIT 8`,
    [checkId(campId, "camp"), ...s.params, `%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`],
  );
  return rows.map((p) => forViewer(p, scope));
}

/** What a scanning phone keeps, so it can check people in with no signal. No phones, health notes or roommates; amounts, as leaders see. */
export type RosterPerson = {
  id: string;
  full_name: string;
  fellowship: string;
  status: RegistrationStatus;
  price_pesewas: number;
  paid_pesewas: number;
  room_label: string | null;
  shirt_size: string;
  checked_in_at: string | null;
  shirt_given_at: string | null;
  /** Today's food scan, if any. */
  fed_at: string | null;
  /** Marked present (attendance). */
  attended_at: string | null;
  /** Someone this phone checks in (a distributor's room type). Food is for anyone. */
  mine: number;
  /** Took the half price: what they'd still owe if they came before `half_price_day`. */
  early_pesewas?: number;
  half_price_day?: string;
};

/** The whole camp, since food is for anyone; `mine` marks who this phone may check in. */
export async function scanRoster(campId: string, scope: Scope = ALL) {
  const s = scopeSql(scope);
  return query<RosterPerson>(
    "app",
    `SELECT r.id, r.full_name, r.fellowship, r.status, r.price_pesewas, r.paid_pesewas, x.label AS room_label, r.shirt_size, r.checked_in_at, r.shirt_given_at,
       fm.given_at AS fed_at, (SELECT v.marked_at FROM camp_attendance v WHERE v.registration_id = r.id) AS attended_at, (1${s.sql}) AS mine,
       CASE WHEN r.arrival_day = c.half_price_day THEN MAX(0, r.full_price_pesewas - r.paid_pesewas) ELSE 0 END AS early_pesewas, c.half_price_day
     FROM camp_registrations r
     JOIN camps c ON c.id = r.camp_id
     LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
     LEFT JOIN camp_rooms x ON x.id = a.room_id
     LEFT JOIN camp_meals fm ON fm.registration_id = r.id AND fm.day = strftime('%Y-%m-%d', 'now')
     WHERE r.camp_id = ? ORDER BY r.full_name LIMIT 5000`,
    [...s.params, checkId(campId, "camp")],
  );
}

export type QueuedScan = { key: string; id: string; mode: ScanMode; at: string };
export type SyncedScan = { key: string; ok: true; name: string; already: boolean } | { key: string; ok: false; error: string };

/** Scans a phone kept while it had no signal, in the order they happened. Each one stands alone. */
export async function syncScans(actor: string, campId: string, scans: QueuedScan[], scope: Scope = ALL, owner: string | null = null): Promise<SyncedScan[]> {
  const out: SyncedScan[] = [];
  for (const scan of [...scans].sort((a, b) => String(a.at).localeCompare(String(b.at)))) {
    try {
      const r = await markScan(actor, campId, scan.id, scan.mode, scope, scanTime(scan.at), owner);
      out.push({ key: scan.key, ok: true, name: r.person.full_name, already: r.already });
    } catch (err) {
      if (!(err instanceof CampError)) throw err;
      out.push({ key: scan.key, ok: false, error: err.message });
    }
  }
  return out;
}
