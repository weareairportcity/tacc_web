/** Who did a check-in or gave a T-shirt, from what was recorded: a distributor's or leader's name, or the account. */
export function scannedBy(actor: string | null | undefined) {
  if (!actor) return "";
  if (actor.startsWith("attendee:")) return "themselves";
  if (actor.startsWith("leader:")) return actor.split(":").pop()!.trim();
  return actor.split("@")[0];
}
