/** Shared camp types. Money is integer pesewas (GHS x 100) everywhere. */

export const CAMP_STATUSES = ["draft", "open", "closed", "archived"] as const;
export type CampStatus = (typeof CAMP_STATUSES)[number];

/** Status "closed": the camp is over. Attendees can look and give feedback, nothing else. */
export const campClosed = (camp: { status: CampStatus }) => camp.status === "closed";

export const GENDERS = ["male", "female"] as const;
export type Gender = (typeof GENDERS)[number];

/** pastor: oversees the whole camp (a report, paying for people), nothing else. */
/** food: the food team, by code; they scan passes for food and nothing else. */
export const STAFF_ROLES = ["admin", "coordinator", "leader", "pastor", "medical", "keys", "food"] as const;
export type StaffRole = (typeof STAFF_ROLES)[number];

export type ScopeKind = "fellowship" | "pfcc" | "group" | "medical" | "keys" | "food";

export type Camp = {
  id: string;
  created_at: string;
  name: string;
  slug: string;
  venue: string;
  starts_on: string;
  ends_on: string;
  registration_opens_on: string;
  registration_closes_on: string;
  /** Set by a coordinator to open or close registration whatever the dates say. */
  registration_switch?: "open" | "closed" | null;
  /** The venue's exact pin on Google Maps, if one was set. */
  map_url?: string | null;
  payment_due_on: string;
  roommate_deadline_on: string;
  /**
   * expressPay's fees, passed on to the payer, in basis points (195 = 1.95%).
   * fee_bps for people who say they'll pay by card, momo_fee_bps for MoMo.
   * See rateFor in money.ts.
   */
  fee_bps: number;
  momo_fee_bps: number;
  status: CampStatus;
  /** Images on R2 (media.theairportcitychurch.com), each with its credit line. Empty means none. */
  logo_url: string;
  logo_credit: string;
  banner_url: string;
  banner_credit: string;
  venue_photo_url: string;
  venue_photo_credit: string;
  /** 1: T-shirts only for people who've paid in full (Settings). */
  shirt_paid_only: number;
  /** 0: this camp has no camp T-shirt (Settings). */
  shirts_on: number;
  /** 0: coordinators' scanners have no Food tab (Settings). */
  coordinator_food: number;
  /** 233XXXXXXXXX, or empty: attendees' "Need help?" number. */
  help_phone: string;
  /** 1: attendees set up the app (Home Screen + notifications) before using their page (Settings). */
  app_required: number;
  /** 1: leaders can send payment reminders, as app notifications only (Settings). */
  leader_reminders: number;
  /** 1: attendees must add an emergency contact and answer health before paying or picking roommates (Settings). */
  details_required: number;
  /** Report a problem: null follows the camp dates, 1 on, 0 off. */
  reporting: number | null;
  /** The arrival day that pays half (YYYY-MM-DD), or empty. See migration 0047. */
  half_price_day: string;
};

/** logo: beside the back button and in the sidebar · banner: the wide image up top · venue_photo: "Where we'll be". */
export const CAMP_PHOTOS = ["logo", "banner", "venue_photo"] as const;
export type CampPhoto = (typeof CAMP_PHOTOS)[number];

/** What a coordinator fills in; id, slug and created_at are set on save. */
export type CampInput = Omit<Camp, "id" | "created_at" | "slug" | "shirt_paid_only" | "shirts_on" | "coordinator_food" | "reporting" | "help_phone" | "app_required" | "leader_reminders" | "details_required" | "half_price_day" | "momo_fee_bps" | `${CampPhoto}_url` | `${CampPhoto}_credit`> & {
  /** Defaults to fee_bps. */
  momo_fee_bps?: number;
};

export type RoomType = {
  id: string;
  camp_id: string;
  name: string;
  /** Optional line under the name, set when editing. Empty means none. */
  subtext?: string;
  price_pesewas: number;
  capacity: number;
  /** Places left for each gender, as last told by the venue. null = no limit, 0 = full. */
  places_male: number | null;
  places_female: number | null;
  /** Last total typed for that gender, if they set a total rather than remaining. */
  total_male?: number | null;
  total_female?: number | null;
  /** People who have fully paid. Used to turn a total into remaining beds. */
  taken_male?: number;
  taken_female?: number;
};

/** A block under a room type, like "David Yaw Anti Owusu Block". */
export type RoomBlock = { id: string; camp_id: string; room_type_id: string; name: string };

export type Room = {
  id: string;
  camp_id: string;
  room_type_id: string;
  room_type_name: string;
  /** The block it sits in, if any. */
  block_id: string | null;
  block_name: string | null;
  /** Floor the venue lists it on; 1 is the ground floor. null when not set. */
  floor: number | null;
  label: string;
  gender: Gender;
  capacity: number;
  /** Set when a coordinator keeps the room back: only coordinators put people in it. */
  reserved_at?: string | null;
  /** People placed in it. */
  occupied: number;
};

export type RoomInput = Pick<Room, "room_type_id" | "label" | "gender" | "capacity"> & { block_id?: string | null; floor?: number | null };

export type Staff = {
  email: string;
  role: StaffRole;
  scope_kind: ScopeKind | null;
  scope_value: string | null;
  /** A key distributor sharing a room type: their men's or women's rooms only. */
  scope_gender?: Gender | null;
  /** A key distributor who sees every room and key but acts only on rooms given to them. */
  owned_only?: boolean;
};

/** A user-facing validation problem, safe to show as-is. */
export class CampError extends Error {}

export const REGISTRATION_STATUSES = ["registered", "partially_paid", "fully_paid", "cancelled"] as const;
export type RegistrationStatus = (typeof REGISTRATION_STATUSES)[number];

export const REGISTRATION_STATUS_LABELS: Record<RegistrationStatus, string> = {
  registered: "Nothing paid",
  partially_paid: "Part paid",
  fully_paid: "Fully paid",
  cancelled: "Cancelled",
};

export const SHIRT_SIZES = ["S", "M", "L", "XL", "2XL", "3XL", "4XL"] as const;
export type ShirtSize = (typeof SHIRT_SIZES)[number];

export type Registration = {
  id: string;
  created_at: string;
  camp_id: string;
  room_type_id: string;
  room_type_name: string;
  full_name: string;
  phone: string;
  email: string;
  gender: Gender;
  fellowship: string;
  pfcc: string;
  church: string;
  price_pesewas: number;
  paid_pesewas: number;
  status: RegistrationStatus;
  shirt_size: ShirtSize | "";
  /** The room type's price before any half-day discount; price_pesewas is what they have to pay. */
  full_price_pesewas?: number;
  /** "I'm happy with any room": no roommate group, a coordinator places them. */
  any_room: 0 | 1;
  checked_in_at: string | null;
  /** The camp day they arrive (YYYY-MM-DD), the time of day and how. Empty until answered. */
  arrival_day: string;
  arrival_time: "" | "morning" | "afternoon" | "evening";
  transport: "" | "bus" | "self";
};

/** What an attendee types in; PFCC comes from the fellowship. */
export type RegistrationInput = {
  full_name: string;
  phone: string;
  email: string;
  gender: Gender;
  fellowship: string;
  church: string;
  room_type_id: string;
  shirt_size?: ShirtSize | "";
  arrival_day?: string;
  arrival_time?: "" | "morning" | "afternoon" | "evening";
  transport?: "" | "bus" | "self";
  /** A child in Children's Church with no phone or email: the guardian's details are the contact (email is the guardian's). */
  no_contact?: boolean;
  /** Under 18: a parent or guardian's name and phone, and that they agree. */
  is_minor?: boolean;
  guardian_name?: string;
  guardian_phone?: string;
  guardian_consent?: boolean;
  /** Asked at register when the camp requires emergency and health details. */
  emergency_name?: string;
  emergency_phone?: string;
  health_notes?: string;
  health_none?: boolean;
  health_consent?: boolean;
};

/** Details an attendee can change themselves. Phone is a coordinator's; gender and fellowship have their own sections. */
export type ProfileInput = {
  full_name: string;
  email: string;
  shirt_size: ShirtSize | "";
  emergency_name: string;
  emergency_phone: string;
  health_notes: string;
  /** The attendee ticked that they agree to health notes being kept (Act 843: special personal data). */
  health_consent?: boolean;
  /** They ticked that they have no health conditions. Ignored if health_notes is set. */
  health_none?: boolean;
};

/** Emergency contact, health notes and guardian: shown to the attendee and coordinators only. */
export type PrivateDetails = Pick<ProfileInput, "emergency_name" | "emergency_phone" | "health_notes"> & {
  is_minor: number;
  guardian_name: string;
  guardian_phone: string;
  health_consent_at: string | null;
  /** 1: they said they have no health conditions. */
  health_none: number;
};

export type RequestKind = "refund" | "room_change";
export type RequestStatus = "pending" | "approved" | "declined" | "withdrawn";

export type CampRequest = {
  id: string;
  created_at: string;
  camp_id: string;
  registration_id: string;
  full_name: string;
  fellowship: string;
  room_type_name: string;
  kind: RequestKind;
  status: RequestStatus;
  amount_pesewas: number | null;
  to_room_type_id: string | null;
  to_room_type_name: string | null;
  to_price_pesewas: number | null;
  price_pesewas: number;
  paid_pesewas: number;
  registration_status: RegistrationStatus;
  reason: string;
  requested_by: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string;
};

export type PaymentStatus = "pending" | "success" | "failed";

export type Payment = {
  id: string;
  created_at: string;
  registration_id: string;
  reference: string;
  amount_pesewas: number;
  fee_pesewas: number;
  charged_pesewas: number;
  status: PaymentStatus;
  flag: string | null;
  paid_at: string | null;
  /** Set when a coordinator paid for several people at once. */
  bulk_id: string | null;
  /** Who paid through a pay link, or the coordinator's note on a bulk payment. */
  payer_name: string;
  /** expressPay's checkout page, kept while pending so it can be resumed. */
  checkout_url?: string | null;
};

/** open: anyone eligible with the link can join; final: the roommate deadline has passed. */
export type GroupState = "open" | "final";

export const GROUP_STATE_LABELS: Record<GroupState, string> = {
  open: "Open",
  final: "Final",
};

export type GroupMember = {
  registration_id: string;
  full_name: string;
  fellowship: string;
  joined_at: string;
  /** The room they have a bed in; a group can end up across two rooms. */
  room_id?: string | null;
};

export type Group = {
  /** Places a friend can still take: never more than the free beds in the group's room. */
  free: number;
  id: string;
  camp_id: string;
  room_type_id: string;
  room_type_name: string;
  gender: Gender;
  code: string;
  owner_registration_id: string;
  capacity: number;
  roommate_deadline_on: string;
  state: GroupState;
  /** Longest-standing first; the owner is usually first. */
  members: GroupMember[];
};

/** Name-search result: only what an owner needs to pick the right person. */
export type Occupant = {
  registration_id: string;
  full_name: string;
  fellowship: string;
  group_code: string | null;
  /** Arrived at camp (checked in). */
  checked_in: 0 | 1;
};

export type RoomWithOccupants = Room & { occupants: Occupant[] };

/** One gender and room type: everyone in it can share any of its rooms. */
export type Pool = {
  room_type_id: string;
  room_type_name: string;
  gender: Gender;
  fully_paid: number;
  assigned: number;
  beds: number;
};

export type WaitingGroup = {
  id: string;
  code: string;
  state: GroupState;
  capacity: number;
  members: (GroupMember & { room_label: string | null })[];
};

export type WaitingPerson = { id: string; full_name: string; fellowship: string; any_room: 0 | 1 };

/** What an attendee sees once placed. */
export type MyRoom = {
  label: string;
  room_type_name: string;
  block_name: string | null;
  /** First names of the others in the room. */
  roommates: string[];
  /** The same people with the number to call them on; none for under-18s. */
  contacts: { name: string; phone: string | null }[];
};
