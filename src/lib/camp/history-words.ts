import { WIPED_NAME } from "./names";
import { leaderName } from "./leader-name";
/** Plain words for the audit log's action codes, for History. */
export const ACTION_WORDS: Record<string, string> = {
  "camp.create": "created the camp",
  "camp.update": "edited the camp",
  "camp.photo": "changed a camp photo",
  "camp.shirt_rule": "changed who can get a T-shirt",
  "camp.shirts": "turned T-shirts on or off",
  "camp.help_phone": "changed the help number",
  "camp.app_required": "changed whether attendees must set up the app",
  "camp.leader_reminders": "changed whether leaders can send payment reminders",
  "camp.details_required": "changed whether emergency and health details are required",
  "staff.remove": "removed a coordinator",
  "pay.experience": "rated Commune after paying in full",
  "registration.create": "registered",
  "registration.cancel": "cancelled a registration",
  "registration.code_reset": "asked for a new sign-in code",
  "registration.refund": "refunded",
  "registration.refund_send": "sent a refund through Moolre to",
  "registration.refund_failed": "had a refund transfer fail for",
  "registration.refund_reversed": "had a refund reversed for",
  "registration.room_type_change": "changed room type",
  "registration.gender_change": "changed gender",
  "registration.profile": "updated details",
  "registration.arrival": "set how they get to camp",
  "registration.any_room": "chose any room",
  "registration.choose_room": "chose to pick roommates",
  "registration.check_in": "checked in",
  "registration.check_in_undo": "undid a check-in",
  "registration.shirt_given": "gave out a T-shirt",
  "registration.shirt_given_undo": "took back a T-shirt",
  "registration.meal": "gave food to",
  "registration.meal_undo": "took back food given to",
  "registration.attendance": "marked present",
  "registration.attendance_undo": "took back marking present",
  "registration.attendance_again": "scanned again for attendance (flagged)",
  "registration.fully_paid_sms": "texted them their room is fully paid for",
  "medical.view": "looked at their health details",
  "medical.search": "searched for",
  "medical.call": "called",
  "leader.sign_in": "signed in",
  "leader.name": "gave their name",
  "leader.sign_out": "signed out",
  "leader_code.create": "made a leader code",
  "leader_code.off": "turned off a leader code",
  "people.export": "downloaded the people list",
  "people.summary": "downloaded the camp summary",
  "arrivals.export": "downloaded an Arrivals list",
  "complaints.export": "downloaded the complaints as a PDF",
  "registration.phone_change": "changed their phone number",
  "keys.add_distributor": "added a key distributor",
  "keys.move_rooms": "moved rooms between key distributors",
  "health.cleared": "cleared everyone's health notes and emergency contacts, 30 days after camp",
  "view.save": "saved a People view",
  "view.delete": "removed a People view",
  "registration.delete_details": "deleted their details",
  "request.refund": "asked for a refund",
  "request.room_change": "asked to change room type",
  "request.withdraw": "withdrew a request",
  "request.approve": "approved a request",
  "request.decline": "declined a request",
  "complaint.create": "reported a problem:",
  "complaint.resolve": "resolved a complaint",
  "payment.move": "moved a payment",
  "payment.move_part": "moved part of a payment",
  "registration.fellowship_change": "changed fellowship",
  "payment.success": "confirmed a payment",
  "payment.bulk_start": "started a payment for several people",
  "payment.cancel": "cancelled an unfinished payment",
  "payment.bulk_success": "confirmed a payment for several people",
  "payment.flagged": "flagged a payment to check",
  "people.text": "messaged people",
  "people.broadcast": "sent a message to everyone",
  "people.schedule": "scheduled a message",
  "people.schedule_cancel": "cancelled a scheduled message",
  "people.remind": "sent payment reminders",
  "leaders.message": "sent a message to the leaders",
  "feedback.text": "sent the thank-you messages",
  "group.create": "started a roommate group",
  "group.invite": "invited someone to a group",
  "group.invite_cancel": "withdrew an invite",
  "group.invite_decline": "declined an invite",
  "group.join": "joined a group",
  "group.leave": "left a group",
  "group.remove": "removed someone from a group",
  "group.lock": "locked a group",
  "group.unlock": "unlocked a group",
  "room.assign": "placed",
  "room.assign_group": "placed a group in a room",
  "room.assign_some": "placed or moved people from a group into a room",
  "room.swap": "swapped the people in two rooms",
  "room.move_all": "moved everyone in a room to another room",
  "room.unassign": "took someone out of a room",
  "room.create": "added room",
  "room.reserve": "reserved a room",
  "room.unreserve": "opened a reserved room",
  "room.update": "edited a room",
  "room.delete": "deleted a room",
  "room.import": "imported rooms",
  "room.sms": "told people their rooms",
  "room_type.create": "added a room type",
  "room_type.update": "edited a room type",
  "room_type.delete": "deleted a room type",
  "room_type.places_left": "updated places left",
  "room.move_gender": "moved rooms to the other gender",
};

/** Names we still store after a wipe, which must not be shown as a person. */
export const visiblePerson = (person: string | null | undefined) => {
  const name = person?.trim();
  return !name || name === WIPED_NAME ? null : name;
};

/** Rooms made and filled the moment someone is fully paid are Commune's doing, not the attendee's. */
const AUTO_ROOM = ["room.create", "room.assign"];

export const actorName = (actor: string, person: string | null, action = "") =>
  actor.startsWith("attendee:")
    ? AUTO_ROOM.includes(action)
      ? "Commune"
      : (visiblePerson(person) ?? "An attendee")
    : actor.startsWith("leader:")
      ? (leaderName(actor) ?? "A leader")
      : actor === "paystack" || actor === "expresspay"
        ? actor === "paystack" ? "Paystack" : "expressPay"
        : actor.startsWith("system")
          ? "Commune"
          : actor.split("@")[0];

export const describeAction = (action: string, actor = "") => {
  if (actor.startsWith("attendee:")) {
    if (action === "registration.cancel") return "cancelled their registration";
    if (action === "registration.delete_details") return "deleted their details";
  }
  return ACTION_WORDS[action] ?? action.replace(/[._]/g, " ");
};

/** Receipt page for a payment in History, or the coordinator bulk receipt. */
export function historyReceiptHref(action: string, reference: string | null | undefined, campId: string) {
  const ref = String(reference ?? "").trim();
  if (!ref) return null;
  if (action === "payment.success") return `/camps/r/${encodeURIComponent(ref)}`;
  if (action === "payment.bulk_success") return `/admin/camp/${campId}/money/paid?reference=${encodeURIComponent(ref)}&from=history`;
  return null;
}
