import { batch, query } from "@/lib/cf";
import { CONTACT_PHONE_SQL } from "./contact";
import { auditStatement } from "./audit";
import { checkId, getCamp } from "./camps";
import { complaintReceived, complaintResolved } from "./notify";
import { getRegistration, todayInGhana } from "./registrations";
import { inScope, scopeSql, type Scope } from "./scope";
import { CampError, type Camp, type Registration } from "./types";

/**
 * Complaints: an attendee reports a problem (words, and one small photo if
 * they like). The coordinators and the leaders of their fellowship, group and
 * PFCC are told in the app (never a text). A coordinator marks it resolved and
 * the person is thanked in the app. Everything has a time.
 */

/** Whether people can send a report: the coordinators' switch, otherwise from the first day of camp. */
export const reportingOpen = (camp: Pick<Camp, "starts_on" | "reporting">, today = todayInGhana()) => (camp.reporting === null ? today >= camp.starts_on : camp.reporting === 1);

export async function setReporting(actor: string, campId: string, on: boolean) {
  const camp = await getCamp(checkId(campId, "camp"));
  if (!camp) throw new CampError("Unknown camp.");
  await batch("app", [
    { sql: "UPDATE camps SET reporting = ? WHERE id = ?", params: [on ? 1 : 0, camp.id] },
    auditStatement({ actor, campId: camp.id, action: "camp.reporting", entity: "camp", entityId: camp.id, before: { reporting: camp.reporting }, after: { reporting: on ? 1 : 0 } }),
  ]);
}

export type Complaint = {
  /** This viewer hasn't opened it yet. Only set when a viewer was given. */
  unread?: boolean;
  id: string;
  created_at: string;
  registration_id: string;
  full_name: string;
  fellowship: string;
  pfcc: string;
  /** The room they're in now, if they have one. */
  room_label: string | null;
  /** The block that room is in, if the room has one. */
  block_name: string | null;
  /** What they booked, e.g. "8 in a room with fan". */
  room_type_name: string | null;
  phone: string;
  body: string;
  category: ComplaintCategory;
  photo_url: string;
  status: "open" | "resolved";
  resolved_at: string | null;
  resolved_by: string | null;
  resolution_note: string;
};

export { MAX_COMPLAINT } from "./complaints-shared";
import { COMPLAINT_CATEGORIES, MAX_COMPLAINT, type ComplaintCategory } from "./complaints-shared";
const PER_HOUR = 5;

const SELECT = `SELECT c.id, c.created_at, c.registration_id, r.full_name, r.fellowship, r.pfcc, ${CONTACT_PHONE_SQL} AS phone, c.body, c.category, c.photo_url, c.status, c.resolved_at, c.resolved_by, c.resolution_note,
  (SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = r.id) AS room_label,
  (SELECT bl.name FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id JOIN camp_room_blocks bl ON bl.id = x.block_id WHERE a.registration_id = r.id) AS block_name,
  (SELECT t.name FROM camp_room_types t WHERE t.id = r.room_type_id) AS room_type_name
  FROM camp_complaints c JOIN camp_registrations r ON r.id = c.registration_id`;

export async function createComplaint(me: Registration, rawBody: string, photoUrl = "", category: ComplaintCategory = "other") {
  const body = String(rawBody ?? "").trim();
  if (!COMPLAINT_CATEGORIES.includes(category)) throw new CampError("Say whether it's about your room or something else.");
  if (body.length < 3) throw new CampError("Tell us what the problem is.");
  if (body.length > MAX_COMPLAINT) throw new CampError(`Keep it to ${MAX_COMPLAINT} characters.`);
  if (me.status === "cancelled") throw new CampError("This registration is cancelled.");
  const [recent] = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_complaints WHERE registration_id = ? AND created_at > ?", [me.id, new Date(Date.now() - 3_600_000).toISOString()]);
  if ((recent?.n ?? 0) >= PER_HOUR) throw new CampError("You've sent a few already. Please wait a little before sending another.");
  const id = crypto.randomUUID();
  await batch("app", [
    { sql: "INSERT INTO camp_complaints (id, camp_id, registration_id, body, photo_url, category) VALUES (?, ?, ?, ?, ?, ?)", params: [id, me.camp_id, me.id, body, photoUrl, category] },
    auditStatement({ actor: `attendee:${me.id}`, campId: me.camp_id, action: "complaint.create", entity: "complaint", entityId: id, after: { note: body.slice(0, 100), photo: Boolean(photoUrl) } }),
  ]);
  await complaintReceived({ id, camp_id: me.camp_id, registration_id: me.id, full_name: me.full_name, fellowship: me.fellowship, body, photo: Boolean(photoUrl) });
  return id;
}

/** Newest first. Leaders see only their own people's. `viewer`: marks which this person hasn't opened. */
export async function listComplaints(campId: string, scope: Scope = { kind: "all" }, status?: "open" | "resolved", viewer?: string) {
  const s = scopeSql(scope);
  const rows = await query<Complaint>(
    "app",
    `${SELECT} WHERE c.camp_id = ?${s.sql}${status ? " AND c.status = ?" : ""} ORDER BY c.created_at DESC LIMIT 300`,
    [checkId(campId, "camp"), ...s.params, ...(status ? [status] : [])],
  );
  if (!viewer) return rows;
  const read = new Set((await query<{ complaint_id: string }>("app", "SELECT complaint_id FROM camp_complaint_reads WHERE viewer = ? AND complaint_id IN (SELECT c.id FROM camp_complaints c WHERE c.camp_id = ?)", [viewer, campId])).map((r) => r.complaint_id));
  return rows.map((r) => ({ ...r, unread: r.status === "open" && !read.has(r.id) }));
}

/** Open complaints this person hasn't opened: the badge. */
export async function unreadComplaints(campId: string, viewer: string, scope: Scope = { kind: "all" }) {
  const s = scopeSql(scope);
  const [row] = await query<{ n: number }>(
    "app",
    `SELECT COUNT(*) AS n FROM camp_complaints c JOIN camp_registrations r ON r.id = c.registration_id
     WHERE c.camp_id = ? AND c.status = 'open'${s.sql}
       AND NOT EXISTS (SELECT 1 FROM camp_complaint_reads x WHERE x.complaint_id = c.id AND x.viewer = ?)`,
    [checkId(campId, "camp"), ...s.params, viewer],
  );
  return row?.n ?? 0;
}

/** They opened it. Only for complaints they're allowed to see. */
export async function markComplaintRead(viewer: string, id: string, scope: Scope = { kind: "all" }) {
  const [c] = await query<Complaint>("app", `${SELECT} WHERE c.id = ?`, [checkId(id, "complaint")]);
  if (!c || !inScope(c, scope)) return;
  await query("app", "INSERT INTO camp_complaint_reads (viewer, complaint_id) VALUES (?, ?) ON CONFLICT DO NOTHING", [viewer, id]);
}

export function listMyComplaints(registrationId: string) {
  return query<Complaint>("app", `${SELECT} WHERE c.registration_id = ? ORDER BY c.created_at DESC LIMIT 50`, [checkId(registrationId, "registration")]);
}

export async function openComplaintCount(campId: string, scope: Scope = { kind: "all" }) {
  const s = scopeSql(scope);
  const [row] = await query<{ n: number }>(
    "app",
    `SELECT COUNT(*) AS n FROM camp_complaints c JOIN camp_registrations r ON r.id = c.registration_id WHERE c.camp_id = ? AND c.status = 'open'${s.sql}`,
    [checkId(campId, "camp"), ...s.params],
  );
  return row?.n ?? 0;
}

/** A coordinator (or the leader of their own people) marks it resolved; the person is thanked in the app. Once only. */
export async function resolveComplaint(actor: string, id: string, note = "", scope: Scope = { kind: "all" }) {
  const [c] = await query<Complaint & { camp_id: string }>("app", `${SELECT.replace("SELECT c.id,", "SELECT c.camp_id, c.id,")} WHERE c.id = ?`, [checkId(id, "complaint")]);
  if (!c || !inScope(c, scope)) throw new CampError("Unknown complaint.");
  const text = String(note ?? "").trim().slice(0, 500);
  const results = await batch("app", [
    {
      sql: "UPDATE camp_complaints SET status = 'resolved', resolved_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now'), resolved_by = ?, resolution_note = ? WHERE id = ? AND status = 'open' RETURNING id",
      params: [actor, text, c.id],
    },
    auditStatement({ actor, campId: c.camp_id, action: "complaint.resolve", entity: "complaint", entityId: c.id, after: { note: text ? `(${text})` : undefined }, ifChanged: true }),
  ]);
  if (!results[0].results.length) throw new CampError("That one is already resolved.");
  const reg = await getRegistration(c.registration_id);
  const camp = await getCamp(c.camp_id);
  if (reg && camp) await complaintResolved({ registration_id: reg.id, slug: camp.slug, full_name: reg.full_name });
}

/** Several at once (Complaints › select). Each person is thanked; ones already resolved are skipped. */
export async function resolveComplaints(actor: string, ids: string[], note = "", scope: Scope = { kind: "all" }) {
  let resolved = 0;
  let skipped = 0;
  for (const id of [...new Set((Array.isArray(ids) ? ids : []).map(String))].slice(0, 200)) {
    try {
      await resolveComplaint(actor, id, note, scope);
      resolved++;
    } catch (err) {
      if (!(err instanceof CampError)) throw err;
      skipped++;
    }
  }
  return { resolved, skipped };
}
