import { query } from "@/lib/cf";
import { assignPerson } from "./assignments";
import { getRegistration } from "./registrations";
import { fillOrder } from "./room-order";
import { REOPENED } from "./reopened-shared";
import { paidSinceReopening } from "./reopened";

/**
 * Checking someone in gives them a bed. Someone already in a room (they made
 * one, or a friend's group link put them in one) just keeps it. Someone in a
 * roommate group is kept with it: they join their group's room, or else the
 * whole group gets beds together at once (see groupRoom). Everyone else
 * goes into a venue room for their room type and gender with a free bed.
 * Rooms that already have people are filled before an empty one is opened,
 * the fullest first, so no room is left with only a few people in it. Between
 * empty rooms (and equally full ones) the floor order applies: the ground floor is men's, so men go there first, then up
 * the floors; women start on the 2nd floor and go up, and only use the
 * ground floor once their own floors are full. Inside a floor it is room
 * number order, except that women on the ground floor take the highest
 * numbers first, so the two meet in the middle. When every room of their kind is
 * full, nothing is created: they're checked in with a warning and a
 * coordinator places them.
 */

type Open = { id: string; label: string; floor: number | null; capacity: number; taken: number };

async function placedRoom(registrationId: string) {
  const [row] = await query<{ label: string }>(
    "app",
    "SELECT x.label FROM camp_room_assignments a JOIN camp_rooms x ON x.id = a.room_id WHERE a.registration_id = ?",
    [registrationId],
  );
  return row?.label ?? null;
}

/** Rooms with a free bed for this room type and gender, in the order above. */
async function openRooms(campId: string, roomTypeId: string, gender: string): Promise<Open[]> {
  const rooms = await query<Open>(
    "app",
    `SELECT x.id, x.label, x.floor, x.capacity, (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = x.id) AS taken FROM camp_rooms x
     WHERE x.camp_id = ? AND x.room_type_id = ? AND x.gender = ? AND x.reserved_at IS NULL
       AND x.capacity > (SELECT COUNT(*) FROM camp_room_assignments a WHERE a.room_id = x.id)`,
    [campId, roomTypeId, gender],
  );
  // Rooms in use first, fewest free beds first; then empty rooms. Floor order breaks ties.
  const free = (r: Open) => (r.taken > 0 ? r.capacity - r.taken : Number.MAX_SAFE_INTEGER);
  return rooms.sort((a, b) => free(a) - free(b) || fillOrder(gender, a, b));
}

/** The next room with a free bed for this room type and gender, in the order above. */
export async function fillingRoom(campId: string, roomTypeId: string, gender: string): Promise<Open | null> {
  return (await openRooms(campId, roomTypeId, gender))[0] ?? null;
}

/** Their group's paid members who have no bed yet (them first), and the rooms the others are in. */
async function groupOf(registrationId: string) {
  const members = await query<{ id: string; room_id: string | null }>(
    "app",
    `SELECT r.id, a.room_id FROM camp_group_members me
     JOIN camp_group_members m ON m.group_id = me.group_id
     JOIN camp_registrations r ON r.id = m.registration_id
     LEFT JOIN camp_room_assignments a ON a.registration_id = r.id
     WHERE me.registration_id = ? AND (r.status = 'fully_paid' OR a.room_id IS NOT NULL)
     ORDER BY r.id <> me.registration_id, m.joined_at`,
    [registrationId],
  );
  return { waiting: members.filter((m) => !m.room_id).map((m) => m.id), used: members.flatMap((m) => (m.room_id ? [m.room_id] : [])) };
}

/**
 * Where a group goes: the room its members are already in, else the first room
 * (in the order above) that fits everyone still waiting, else the one with the
 * most free beds so as many as possible stay together.
 */
function groupRoom(rooms: Open[], need: number, used: string[]): Open | null {
  const free = (r: Open) => r.capacity - r.taken;
  const mates = (r: Open) => used.filter((id) => id === r.id).length;
  const theirs = rooms.filter((r) => mates(r) > 0).sort((a, b) => mates(b) - mates(a))[0];
  return theirs ?? rooms.find((r) => free(r) >= need) ?? [...rooms].sort((a, b) => free(b) - free(a))[0] ?? null;
}

/**
 * The room to show when someone checks in: theirs already, or one found or
 * opened for them (they're told when the scanner moves on, scan-told.ts). Never throws: a person who can't be
 * placed is still checked in, with a warning for the desk.
 */
export async function roomOnCheckIn(actor: string, registrationId: string): Promise<{ label: string | null; placed: boolean; warning: string | null }> {
  try {
    const person = await getRegistration(registrationId);
    if (!person) return { label: null, placed: false, warning: null };
    const already = await placedRoom(person.id);
    if (already) return { label: already, placed: false, warning: null };
    if (person.status !== "fully_paid") return { label: null, placed: false, warning: null };
    if (await paidSinceReopening(person.id)) {
      return { label: null, placed: false, warning: `Paid after ${REOPENED.name} reopened, so no bed yet. A coordinator will place them.` };
    }

    for (let attempt = 0; attempt < 3; attempt++) {
      const group = await groupOf(person.id);
      const rooms = await openRooms(person.camp_id, person.room_type_id, person.gender);
      const room = group.waiting.length ? groupRoom(rooms, group.waiting.length, group.used) : (rooms[0] ?? null);
      if (!room) return { label: null, placed: false, warning: "Checked in, but every room for this type is full. A coordinator can place them." };
      try {
        await assignPerson(actor, room.id, person.id);
        // Hold the rest of the group's beds now, before other check-ins take them.
        for (const mate of group.waiting.filter((id) => id !== person.id).slice(0, room.capacity - room.taken - 1)) {
          await assignPerson(actor, room.id, mate).catch((err) => console.error("check-in group", err));
        }
        return { label: room.label, placed: true, warning: null };
      } catch (err) {
        // It filled up meanwhile (another check-in at the same moment): look again for the first room with a bed.
        if (attempt === 2) throw err;
      }
    }
    return { label: null, placed: false, warning: "No room could be found" };
  } catch (err) {
    console.error("check-in room", err);
    return { label: null, placed: false, warning: "Checked in, but no room could be given yet. A coordinator can place them." };
  }
}
