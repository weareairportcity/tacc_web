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

/** The Texts tab can send more in the app: this many characters and photos. */
export const MAX_APP_MESSAGE = 2000;
export const MAX_PHOTOS = 4;

/** Too long for a text, or with photos: it's read in Commune. */
export const isRich = (message: string, photos: number) => photos > 0 || message.trim().length > MAX_COORDINATOR_MESSAGE;

/** The first part of a long message, ending on a whole word. */
export function opening(message: string, max: number) {
  const text = message.trim().replace(/\s+/g, " ");
  if (text.length <= max) return text;
  const cut = text.slice(0, max);
  return `${cut.slice(0, cut.lastIndexOf(" ") > max / 2 ? cut.lastIndexOf(" ") : max)}...`;
}

/** What someone gets by text: the whole message, or for a long one or one with photos, its start and where to read it. */
export function textVersion(message: string, photos: number, link: string) {
  if (!isRich(message, photos)) return message.trim();
  const long = message.trim().length > MAX_COORDINATOR_MESSAGE - 100;
  return `${long ? opening(message, 200) : message.trim()} ${long ? "Read the rest" : "See the photos"} in Commune: ${link}`;
}

/** SMS parts as sent: the text is made plain first (see plainSms), then 160 in one part, 153 per part after that. */
export const smsParts = smsPartsOf;
