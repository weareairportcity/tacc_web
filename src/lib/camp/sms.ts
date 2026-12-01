/**
 * Every Commune text greets the person by first name and signs off with the
 * church. Plain characters only: a "·" or curly quote makes each SMS part
 * hold 70 characters instead of 160, so it costs more. sendSMS swaps them
 * out (plainSms), so a coordinator typing on an iPhone stays cheap too.
 */

import { smsPartsOf } from "@/lib/sms-plain";

export const SIGN_OFF = "- The Airport City Church";

export const firstName = (fullName: string) => fullName.trim().split(/\s+/)[0] ?? "";

/** A coordinator's message, sent to each person on their own. */
/** `forParent`: the text goes to a child's guardian, so it greets them as the child's parent. */
export const coordinatorText = (fullName: string, message: string, forParent = false) =>
  `Hi ${forParent ? "parent of " : ""}${firstName(fullName)}, ${message.trim()} ${SIGN_OFF}`;

/** What a coordinator can write so the whole text stays within three parts. */
export const MAX_COORDINATOR_MESSAGE = 400;

/** SMS parts as sent: the text is made plain first (see plainSms), then 160 in one part, 153 per part after that. */
export const smsParts = smsPartsOf;
