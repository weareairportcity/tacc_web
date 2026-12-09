import { fellowshipsInGroup, groupForFellowship } from "@/lib/fellowships";

/**
 * Who a leader looks after: one fellowship, one PFCC, or one group (PFCC →
 * group → fellowship). A group isn't stored on a registration; it comes from
 * the fellowship name (src/lib/fellowships.ts), so existing rows need no change.
 */
export type Scope = { kind: "all" } | { kind: "fellowship" | "pfcc" | "group"; value: string } | { kind: "room_type"; value: string; gender?: "male" | "female" | null; holder?: string; owned?: boolean };

/** The WHERE clause (on alias r) that keeps a query inside the scope. */
export function scopeSql(scope: Scope): { sql: string; params: unknown[] } {
  if (scope.kind === "all") return { sql: "", params: [] };
  // A key distributor: one room type (its id), and within it the rooms given to them (camp_key_owners).
  // Someone in a room nobody was given, or with no room yet, goes by their half (men's or women's), if any.
  if (scope.kind === "room_type") {
    // Sees every room but acts only on the rooms given to them: nobody else's, and nobody in a room no one owns.
    if (scope.owned) {
      return {
        sql: " AND COALESCE((SELECT o.holder_name = ? FROM camp_room_assignments ka JOIN camp_key_owners o ON o.room_id = ka.room_id WHERE ka.registration_id = r.id), 0)",
        params: [scope.holder ?? ""],
      };
    }
    const half = scope.gender ? { sql: "r.gender = ?", params: [scope.gender] } : { sql: "1", params: [] };
    if (!scope.holder) return { sql: ` AND r.room_type_id = ? AND ${half.sql}`, params: [scope.value, ...half.params] };
    return {
      sql: ` AND r.room_type_id = ? AND COALESCE((SELECT o.holder_name = ? FROM camp_room_assignments ka JOIN camp_key_owners o ON o.room_id = ka.room_id WHERE ka.registration_id = r.id), ${half.sql})`,
      params: [scope.value, scope.holder, ...half.params],
    };
  }
  if (scope.kind === "group") {
    const names = fellowshipsInGroup(scope.value);
    // An unknown group matches nobody, never everybody.
    if (!names.length) return { sql: " AND 0", params: [] };
    return { sql: ` AND r.fellowship IN (${names.map(() => "?").join(",")})`, params: names };
  }
  return { sql: ` AND r.${scope.kind === "fellowship" ? "fellowship" : "pfcc"} = ?`, params: [scope.value] };
}

/** The same rule, for one person already in hand. */
export function inScope(p: { fellowship: string; pfcc: string; room_type_id?: string; gender?: string; key_owner?: string | null }, scope: Scope) {
  if (scope.kind === "all") return true;
  if (scope.kind === "room_type") {
    if (scope.owned) return !!p.key_owner && p.key_owner === scope.holder;
    if (p.room_type_id !== scope.value) return false;
    if (scope.holder && p.key_owner) return p.key_owner === scope.holder;
    return !scope.gender || p.gender === scope.gender;
  }
  if (scope.kind === "group") return groupForFellowship(p.fellowship) === scope.value;
  return (scope.kind === "fellowship" ? p.fellowship : p.pfcc) === scope.value;
}
