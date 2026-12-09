import { batch, query } from "@/lib/cf";
import { auditStatement } from "./audit";
import { checkId } from "./camps";
import type { RegistrationStatus } from "./types";

/**
 * Possible duplicate registrations: the same person signed up twice. Found by
 * the same phone number, the same name (in any order or spelling of the
 * accents), or a very close name of the same gender. A coordinator looks at
 * each group and cancels the extra one; nothing here changes anything.
 */

export type DuplicateRow = {
  id: string;
  full_name: string;
  phone: string;
  gender: string;
  fellowship: string;
  status: RegistrationStatus;
  price_pesewas: number;
  paid_pesewas: number;
  created_at: string;
  room_type: string;
  room: string | null;
};

export type DuplicateReason = "phone" | "name" | "similar";
export type DuplicateGroup = { reason: DuplicateReason; people: DuplicateRow[] };

const tokens = (name: string) =>
  name
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, " ")
    .split(/\s+/)
    .filter(Boolean);

const lastNine = (phone: string) => phone.replace(/\D/g, "").slice(-9);

/** Edits to turn one into the other, giving up past `max`. */
function within(a: string, b: string, max: number) {
  if (Math.abs(a.length - b.length) > max) return false;
  let prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length] <= max;
}

/** Why two registrations look like one person, or null. Stronger reasons win. */
export function whyAlike(a: DuplicateRow, b: DuplicateRow): DuplicateReason | null {
  const pa = lastNine(a.phone);
  if (pa.length === 9 && pa === lastNine(b.phone)) return "phone";
  const ta = tokens(a.full_name);
  const tb = tokens(b.full_name);
  if (!ta.length || !tb.length) return null;
  const sa = [...ta].sort().join(" ");
  const sb = [...tb].sort().join(" ");
  if (sa === sb) return "name";
  if (a.gender !== b.gender) return null;
  // "Esi Mensah" and "Esi Ama Mensah": every word of the shorter name is in the longer one,
  // which has at most two more.
  const [short, long] = ta.length <= tb.length ? [ta, tb] : [tb, ta];
  if (short.length >= 2 && long.length - short.length <= 2 && short.every((t) => long.includes(t))) return "similar";
  // One slip in the spelling of a longer name.
  if (sa.length >= 8 && within(sa, sb, 1)) return "similar";
  return null;
}

const STRENGTH: Record<DuplicateReason, number> = { phone: 0, name: 1, similar: 2 };

/**
 * Same phone or same name chain into one group (three sign-ups of one person
 * are one group). Close names are only ever shown two at a time, because
 * "close" doesn't chain: Esi Mensah ≈ Esi Ama Mensah says nothing about Ama Mensah.
 */
export const pairKey = (x: string, y: string) => (x < y ? `${x}.${y}` : `${y}.${x}`);

export function findDuplicates(rows: DuplicateRow[], dismissed: Set<string> = new Set()): DuplicateGroup[] {
  const parent = rows.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i])));
  const exact = new Map<number, DuplicateReason>();
  const closePairs: [number, number][] = [];
  for (let i = 0; i < rows.length; i++) {
    for (let j = i + 1; j < rows.length; j++) {
      if (dismissed.has(pairKey(rows[i].id, rows[j].id))) continue;
      const why = whyAlike(rows[i], rows[j]);
      if (!why) continue;
      if (why === "similar") {
        closePairs.push([i, j]);
        continue;
      }
      const a = find(i);
      const b = find(j);
      const best = [exact.get(a), exact.get(b), why].filter((r): r is DuplicateReason => !!r).sort((x, y) => STRENGTH[x] - STRENGTH[y])[0];
      parent[b] = a;
      exact.set(a, best);
    }
  }
  const byRoot = new Map<number, DuplicateRow[]>();
  rows.forEach((r, i) => byRoot.set(find(i), [...(byRoot.get(find(i)) ?? []), r]));
  const oldestFirst = (people: DuplicateRow[]) => people.sort((x, y) => x.created_at.localeCompare(y.created_at));
  const groups: DuplicateGroup[] = [...byRoot.entries()]
    .filter(([, people]) => people.length > 1)
    .map(([root, people]) => ({ reason: exact.get(root)!, people: oldestFirst(people) }));
  for (const [i, j] of closePairs) {
    if (find(i) !== find(j)) groups.push({ reason: "similar", people: oldestFirst([rows[i], rows[j]]) });
  }
  return groups.sort((x, y) => STRENGTH[x.reason] - STRENGTH[y.reason] || x.people[0].full_name.localeCompare(y.people[0].full_name));
}

/** Everyone still registered in the camp, grouped where they look alike. */
export async function listDuplicates(campId: string): Promise<DuplicateGroup[]> {
  const rows = await query<DuplicateRow>(
    "app",
    `SELECT r.id, r.full_name, r.phone, r.gender, r.fellowship, r.status, r.price_pesewas, r.paid_pesewas, r.created_at,
       t.name AS room_type, x.label AS room
     FROM camp_registrations r
     JOIN camp_room_types t ON t.id = r.room_type_id
     LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
     LEFT JOIN camp_rooms x ON x.id = a.room_id
     WHERE r.camp_id = ? AND r.status <> 'cancelled' AND r.deleted_at IS NULL`,
    [checkId(campId, "camp")],
  );
  const gone = await query<{ a_id: string; b_id: string }>("app", "SELECT a_id, b_id FROM camp_duplicate_dismissals WHERE camp_id = ?", [campId]);
  return findDuplicates(rows, new Set(gone.map((d) => `${d.a_id}.${d.b_id}`)));
}

/** "These are different people": every pair in the group stops being flagged. */
export async function dismissDuplicates(actor: string, campId: string, ids: string[]) {
  checkId(campId, "camp");
  const unique = [...new Set(ids.map(String))].slice(0, 20);
  unique.forEach((id) => checkId(id, "registration"));
  const stmts = [];
  for (let i = 0; i < unique.length; i++) {
    for (let j = i + 1; j < unique.length; j++) {
      const [a, b] = unique[i] < unique[j] ? [unique[i], unique[j]] : [unique[j], unique[i]];
      stmts.push({
        sql: `INSERT OR IGNORE INTO camp_duplicate_dismissals (camp_id, a_id, b_id, dismissed_by)
              SELECT ?1, ?2, ?3, ?4 WHERE (SELECT count(*) FROM camp_registrations WHERE camp_id = ?1 AND id IN (?2, ?3)) = 2`,
        params: [campId, a, b, actor],
      });
    }
  }
  if (!stmts.length) return;
  await batch("app", [...stmts, auditStatement({ actor, campId, action: "duplicates.dismiss", entity: "camp", entityId: campId, after: { ids: unique } })]);
}
