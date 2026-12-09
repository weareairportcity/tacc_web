import { placesState, remainingBeds, placesLeft } from "@/components/camp/places";
import { listRoomTypes } from "./rooms";
import type { Gender, RoomType } from "./types";

/**
 * A room type with a total is full once fully paid people fill it. From then
 * on nobody else can pay for it (unless already paid in full); they are shown
 * the room types that still have places. "Only a few left" mode is not
 * covered: there each registration already holds a place.
 */
export type RoomFullness = { full: boolean; options: RoomType[] };

type Who = { camp_id: string; room_type_id: string; gender: Gender; status: string };

export async function roomFullness(who: Who): Promise<RoomFullness> {
  if (who.status === "fully_paid" || who.status === "cancelled") return { full: false, options: [] };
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
