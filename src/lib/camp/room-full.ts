import { placesState, remainingBeds, placesLeft } from "@/components/camp/places";
import { query } from "@/lib/cf";
import { listRoomTypes } from "./rooms";
import type { Gender, RoomType } from "./types";
import { isReopened } from "./reopened-shared";

/**
 * A room type with a total is full once fully paid people fill it. From then
 * on nobody else can pay for it (unless already paid in full); they are shown
 * the room types that still have places. "Only a few left" mode is not
 * covered: there each registration already holds a place.
 */
export type RoomFullness = { full: boolean; options: RoomType[] };

type Who = { camp_id: string; room_type_id: string; gender: Gender; status: string };

export async function roomFullness(who: Who): Promise<RoomFullness> {
  if (who.status === "fully_paid" || who.status === "cancelled" || isReopened(who.room_type_id)) return { full: false, options: [] };
  const types = await listRoomTypes(who.camp_id);
  const mine = types.find((t) => t.id === who.room_type_id);
  if (!mine) return { full: false, options: [] };
  const total = placesLeft(who.gender === "male" ? mine.total_male : mine.total_female);
  const full = total != null && remainingBeds(mine, who.gender) === 0;
  if (!full) return { full: false, options: [] };
  const options = types.filter((t) => t.id !== mine.id && placesState(t, who.gender) !== "full");
  return { full: true, options };
}

export const fullMessage = (typeName: string, gender: Gender) =>
  `${typeName} is full for ${gender === "male" ? "men" : "women"}, so payments for it are closed.`;

/**
 * The last places can't be sold twice: payments already in progress (not yet answered,
 * started in the last 45 minutes) that would finish someone's balance count as taken.
 * Returns true when this payment would finish the balance and no place is left once
 * those in progress are counted.
 */
export async function lastPlacesBeingPaid(who: Who & { id: string; price_pesewas: number; paid_pesewas: number }, amountPesewas: number): Promise<boolean> {
  if (who.status === "fully_paid" || amountPesewas < who.price_pesewas - who.paid_pesewas || isReopened(who.room_type_id)) return false;
  const types = await listRoomTypes(who.camp_id);
  const mine = types.find((t) => t.id === who.room_type_id);
  if (!mine) return false;
  const total = placesLeft(who.gender === "male" ? mine.total_male : mine.total_female);
  const left = remainingBeds(mine, who.gender);
  if (total == null || left == null) return false;
  const [row] = await query<{ n: number }>(
    "app",
    `SELECT COUNT(DISTINCT p.registration_id) AS n
     FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id
     WHERE r.room_type_id = ? AND r.gender = ? AND r.id <> ? AND r.status <> 'fully_paid' AND r.deleted_at IS NULL
       AND p.status = 'pending' AND p.created_at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', '-45 minutes')
       AND p.amount_pesewas >= r.price_pesewas - r.paid_pesewas`,
    [who.room_type_id, who.gender, who.id],
  );
  return left - (Number(row?.n) || 0) <= 0;
}
