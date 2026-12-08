import { cache } from "react";
import { query } from "@/lib/cf";
import { personCard } from "./checkin";
import { listLeaderCodes } from "./leaders";
import { listRoomTypes } from "./rooms";
import { inScope, type Scope } from "./scope";
import type { Camp, Gender, RegistrationStatus } from "./types";

/**
 * Practice passes: what a key distributor scans while rehearsing the day.
 * Only in a draft camp, and only for made-up people (their numbers start
 * 233000, which no real number does), so a real person's pass can't be shown.
 */

export type PracticeDistributor = { id: string; name: string; room_type_id: string; room_type_name: string; gender: Gender | null };

type Person = { id: string; full_name: string; status: RegistrationStatus; gender: Gender; fellowship: string; pfcc: string; room_type_id: string; checked_in_at: string | null; room: string | null; key_owner: string | null };

export type PracticePass = {
  key: "new" | "noroom" | "here" | "cancelled" | "type" | "half";
  title: string;
  /** Null when practice has used up everyone who fits. */
  person: { id: string; full_name: string; room: string | null } | null;
  /** What the distributor's phone should show. */
  expect: string;
};

// Asked once per request: the page and the pass screen share it.
export const practiceDistributors = cache(async (camp: Camp): Promise<PracticeDistributor[]> => {
  if (camp.status !== "draft") return [];
  const [codes, types] = await Promise.all([listLeaderCodes(), listRoomTypes(camp.id)]);
  const order = [...types].sort((a, b) => a.capacity - b.capacity || a.name.localeCompare(b.name));
  return order.flatMap((t) =>
    codes
      .filter((c) => c.scope_kind === "keys" && c.scope_value === t.id && c.holder_name)
      .map((c) => ({ id: c.id, name: c.holder_name!, room_type_id: t.id, room_type_name: t.name, gender: c.scope_gender ?? null })),
  );
});

export async function practicePasses(camp: Camp, who: PracticeDistributor): Promise<PracticePass[]> {
  if (camp.status !== "draft") return [];
  const people = await query<Person>(
    "app",
    `SELECT r.id, r.full_name, r.status, r.gender, r.fellowship, r.pfcc, r.room_type_id, r.checked_in_at, x.label AS room,
       (SELECT o.holder_name FROM camp_key_owners o WHERE o.room_id = x.id) AS key_owner
     FROM camp_registrations r
     LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
     LEFT JOIN camp_rooms x ON x.id = a.room_id
     WHERE r.camp_id = ? AND r.phone LIKE '233000%' AND r.deleted_at IS NULL
     ORDER BY x.label IS NULL, x.label, r.full_name`,
    [camp.id],
  );
  const scope: Scope = { kind: "room_type", value: who.room_type_id, gender: who.gender, holder: who.name };
  const mine = people.filter((p) => inScope(p, scope));
  const due = (p: Person) => p.status === "fully_paid" && !p.checked_in_at;
  const placed = (p: Person) => p.status === "fully_paid" && !!p.room;
  // The words the scanner itself would use for someone it turns away.
  const refusal = async (p: Person | undefined) => {
    if (!p) return "";
    try {
      await personCard(camp.id, p.id, scope);
      return "";
    } catch (err) {
      return err instanceof Error ? err.message : "";
    }
  };
  const pass = (key: PracticePass["key"], title: string, p: Person | undefined, expect: string): PracticePass => ({
    key,
    title,
    person: p ? { id: p.id, full_name: p.full_name, room: p.room } : null,
    expect,
  });

  const arriving = mine.find((p) => due(p) && p.room);
  const roomless = mine.find((p) => due(p) && !p.room);
  const here = mine.find((p) => p.checked_in_at);
  const cancelled = mine.find((p) => p.status === "cancelled");
  const otherType = people.find((p) => p.room_type_id !== who.room_type_id && placed(p));
  const otherHalf = people.find((p) => p.room_type_id === who.room_type_id && placed(p) && !inScope(p, scope));

  return [
    pass("new", "Arriving, has a room", arriving, `Checks them in and shows room ${arriving?.room ?? ""}.`),
    pass("noroom", "Arriving, no room yet", roomless, "Checks them in and gives them a bed by itself."),
    pass("here", "Scanned a second time", here, "Says they're already checked in. Nothing changes."),
    pass("cancelled", "Cancelled", cancelled, cancelled ? `Refuses: ${cancelled.full_name}'s registration is cancelled.` : ""),
    pass("type", "Another room type", otherType, `Refuses: ${await refusal(otherType)}`),
    ...(otherHalf ? [pass("half", "Your room type, someone else's room", otherHalf, `Refuses: ${await refusal(otherHalf)}`)] : []),
  ];
}
