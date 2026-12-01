/**
 * The order venue rooms are used in: men start on the ground floor and go up; women start on the
 * 2nd floor and go up, and only use the ground floor (highest number first) once their own floors
 * are full. Inside a floor it is room-number order. Shared by check-in and by roommate groups.
 */
export type OrderedRoom = { label: string; floor: number | null };

const byNumber = (a: OrderedRoom, b: OrderedRoom) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" });

export function fillOrder(gender: string, a: OrderedRoom, b: OrderedRoom) {
  const rank = (r: OrderedRoom) => (gender === "female" ? (r.floor === 1 ? 100 : (r.floor ?? 50)) : (r.floor ?? 50));
  const diff = rank(a) - rank(b);
  if (diff) return diff;
  // Women on the ground floor start from the far end; everyone else from the lowest number.
  return gender === "female" && a.floor === 1 ? byNumber(b, a) : byNumber(a, b);
}
