/** The most characters a complaint can have. Shared by the form and the server. */
export const MAX_COMPLAINT = 2000;

/** What a complaint is about. Chosen by the person reporting; coordinators filter and export by it. */
export const COMPLAINT_CATEGORIES = ["room", "other"] as const;
export type ComplaintCategory = (typeof COMPLAINT_CATEGORIES)[number];
export const CATEGORY_WORDS: Record<ComplaintCategory, string> = { room: "Room", other: "Other" };
