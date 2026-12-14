"use server";

import { revalidatePath } from "next/cache";
import { getCamp, getCampBySlug } from "@/lib/camp/camps";
import { formatCode, hashCode } from "@/lib/camp/codes";
import { submitFeedback, type FeedbackInput } from "@/lib/camp/feedback";
import { hasPayExperience, ratePayExperience } from "@/lib/camp/pay-experience";
import { cedisToPesewas } from "@/lib/camp/money";
import { cancelPayment, checkPayment, sendPaymentCode, startPayment, startPaymentFor } from "@/lib/camp/payments";
import type { Payer, Started } from "@/lib/camp/momo";
import type { PayMethod } from "@/lib/camp/money";
import { allow, allowVisitor } from "@/lib/camp/rate-limit";
import { createGroup, joinByCode, leaveGroup, removeMember } from "@/lib/camp/groups";
import { AlreadyRegistered, findByCode, getRegistration, listPayments, register, resetCode, todayInGhana } from "@/lib/camp/registrations";
import { refundsClosed } from "@/lib/camp/refund-window";
import { assertReadyDetails, cancelMine, deleteMyDetails, setAnyRoom, setFullName, updateArrival, updateProfile } from "@/lib/camp/profile";
import type { ArrivalInput } from "@/lib/camp/arrival";
import { createComplaint, MAX_COMPLAINT, reportingOpen } from "@/lib/camp/complaints";
import { putMedia } from "@/lib/cf";
import { changeFellowship } from "@/lib/camp/fellowship";
import { changeGender } from "@/lib/camp/gender";
import { confirmPhoneChange, startPhoneChange } from "@/lib/camp/phone-change";
import { askForRefund, askForRoomChange, withdrawRequest } from "@/lib/camp/requests";
import { makeToken, readToken } from "@/lib/camp/tokens";
import { campOrigin as origin } from "@/lib/camp/origin";
import { campAndAttendee, currentAttendee, endAttendeeSession, signedInRegistration, startAttendeeSession } from "@/lib/camp/session";
import { markAllRead } from "@/lib/camp/inbox";
import { noteAccess } from "@/lib/camp/logs";
import { CampError, campClosed, type Camp, type PaymentStatus, type Gender, type ProfileInput, type Registration, type RegistrationInput } from "@/lib/camp/types";
import { sendCampText } from "@/lib/camp/sms-log";
import { markInstalled, setTextsOnly } from "@/lib/camp/app-first";
import { firstName, SIGN_OFF } from "@/lib/camp/sms";
import { forgetJoin, rememberJoin } from "@/lib/camp/join-memory";
import { isHuman } from "@/lib/camp/turnstile";
import { notifyPrefs, removePushSub, savePushSub } from "@/lib/camp/push";

/**
 * Attendee actions. Server actions are reachable by direct POST, so each one
 * looks up the camp and the signed-in attendee itself, and acts only on that
 * attendee's own registration. Errors come back as values.
 */

export type ActionResult<T = null> = { ok: true; data: T } | { ok: false; error: string };

const MINUTE = 60 * 1000;

async function run<T>(fn: () => Promise<T>): Promise<ActionResult<T>> {
  try {
    return { ok: true, data: await fn() };
  } catch (err) {
    if (err instanceof CampError) return { ok: false, error: err.message };
    console.error("camp action failed", err);
    return { ok: false, error: "Something went wrong. Please try again." };
  }
}

async function campFor(slug: string) {
  const camp = await getCampBySlug(String(slug));
  if (!camp) throw new CampError("This camp isn't available.");
  return camp;
}

function assertCampOpen(camp: Camp) {
  if (campClosed(camp)) throw new CampError("Camp is closed, so this can't be changed.");
}

const TOO_MANY = "Too many attempts. Please wait a few minutes and try again.";

async function limit(key: string, max: number, windowMs: number) {
  if (!(await allow(key, max, windowMs))) throw new CampError(TOO_MANY);
}

/** Per phone, with a ceiling per network address high enough for a whole church on one wifi. */
async function limitVisitor(name: string, perPhone: number, perAddress: number, windowMs: number) {
  if (!(await allowVisitor(name, perPhone, perAddress, windowMs))) throw new CampError(TOO_MANY);
}


// No link, so each fits one SMS part (147 characters for a 5-letter name and a 26-letter camp name).
const registeredText = (campName: string, name: string, code: string) =>
  `Hi ${firstName(name)}, you're registered for ${campName}! Your sign-in code is ${formatCode(code)}. Keep this text to sign in. ${SIGN_OFF}`;
const childRegisteredText = (campName: string, guardian: string, child: string, code: string) =>
  `Hi ${firstName(guardian)}, ${firstName(child)} is registered for ${campName}! ${firstName(child)}'s sign-in code is ${formatCode(code)}. Keep this text to sign in. ${SIGN_OFF}`;
const newChildCodeText = (campName: string, child: string, code: string) =>
  `Hi, here is ${firstName(child)}'s new sign-in code for ${campName}: ${formatCode(code)}. The old code will no longer work. ${SIGN_OFF}`;
const newCodeText = (campName: string, name: string, code: string) =>
  `Hi ${firstName(name)}, here is your new sign-in code for ${campName}: ${formatCode(code)}. Your old code will no longer work. ${SIGN_OFF}`;

/**
 * Turnstile is a soft check: a real person whose phone or browser Cloudflare can't
 * vouch for (old phones, in-app browsers, busy church wifi) still gets through, just
 * with a much tighter attempt limit, so a script still can't fill the camp or spend
 * the SMS credit.
 */
async function humanOrLimited(human: unknown, name: string, perPhone: number, perAddress: number, windowMs: number) {
  if (await isHuman(human)) return;
  console.warn(`turnstile: no pass on ${name}; using the tighter limit`);
  await limitVisitor(`${name}-unchecked`, perPhone, perAddress, windowMs);
}

/** `registered`: that phone is already registered, so the page sends them to sign in instead. */
/** `human`: the Turnstile pass from the page (checked only once Turnstile is set up). */
export async function registerAction(slug: string, input: RegistrationInput, human?: string) {
  return run<{ code: string } | { registered: true }>(async () => {
    const camp = await campFor(slug);
    assertCampOpen(camp);
    await humanOrLimited(human, "register", 4, 60, 60 * MINUTE);
    await limitVisitor("register", 10, 500, 60 * MINUTE);
    let created;
    try {
      created = await register(camp, input);
    } catch (err) {
      if (err instanceof AlreadyRegistered) return { registered: true as const };
      throw err;
    }
    const { id, code } = created;
    await startAttendeeSession(id, hashCode(code), camp.ends_on);
    // The code is also on screen, so a failed text doesn't block anyone. A child's goes to the guardian's phone.
    if (created.child) await sendCampText(camp.id, "registration", created.guardianPhone, childRegisteredText(camp.name, created.guardianName, input.full_name, code));
    else await sendCampText(camp.id, "registration", input.phone, registeredText(camp.name, input.full_name, code));
    return { code: formatCode(code) };
  });
}

export async function signInAction(slug: string, code: string) {
  return run(async () => {
    const camp = await campFor(slug);
    await limitVisitor("signin", 10, 300, 15 * MINUTE);
    const found = await findByCode(camp.id, code);
    if (!found) {
      await noteAccess({ actor: "visitor", role: "visitor", event: "sign_in_failed", campId: camp.id, ok: false });
      throw new CampError("That code doesn't match a registration for this camp.");
    }
    await startAttendeeSession(found.id, found.codeHash, camp.ends_on);
    await noteAccess({ actor: `attendee:${found.id}`, role: "attendee", event: "sign_in", campId: camp.id });
    return null;
  });
}

/** Always answers the same way, so it can't be used to find out who registered. */
export async function forgotCodeAction(slug: string, phone: string, human?: string) {
  return run(async () => {
    const camp = await campFor(slug);
    await humanOrLimited(human, "forgot", 3, 30, 60 * MINUTE);
    await limitVisitor("forgot", 5, 100, 60 * MINUTE);
    await limit(`forgot-phone:${camp.id}:${String(phone).replace(/\D/g, "").slice(-9)}`, 3, 24 * 60 * MINUTE);
    await noteAccess({ actor: "visitor", role: "visitor", event: "lost_code", campId: camp.id });
    for (const reset of await resetCode(camp.id, phone)) {
      await sendCampText(camp.id, "code", reset.phone, reset.child ? newChildCodeText(camp.name, reset.name, reset.code) : newCodeText(camp.name, reset.name, reset.code));
    }
    return null;
  });
}

export async function signOutAction() {
  const me = await signedInRegistration().catch(() => null);
  if (me) await noteAccess({ actor: `attendee:${me.id}`, role: "attendee", event: "sign_out", campId: me.camp_id });
  await endAttendeeSession();
}

/** MoMo or card: sets the fee. Anything else counts as card, the dearer one. */
const readMethod = (raw: unknown): PayMethod => (raw === "momo" ? "momo" : "card");

export async function payAction(slug: string, amountCedis: string, method: PayMethod, payer?: Payer) {
  return run(async () => {
    const camp = await campFor(slug);
    assertCampOpen(camp);
    const me = await currentAttendee(camp.id);
    if (!me) throw new CampError("Please sign in again.");
    if (me.status === "cancelled") throw new CampError("This registration has been cancelled.");
    await assertReadyDetails(camp, me);
    const amount = cedisToPesewas(amountCedis);
    const balance = me.price_pesewas - me.paid_pesewas;
    if (balance <= 0) throw new CampError("You're already fully paid.");
    if (amount < 100) throw new CampError("The smallest payment is GHS 1.00.");
    if (amount > balance) throw new CampError("That's more than your balance.");
    const back = `${await origin()}/camps/${camp.slug}/paid`;
    const checkout = await startPayment(me.id, amount, back, readMethod(method), payer);
    await noteAccess({ actor: `attendee:${me.id}`, role: "attendee", event: "pay_start", campId: camp.id });
    return { url: checkout.authorization_url, needsOtp: Boolean(checkout.needs_otp), reference: checkout.reference } satisfies Started;
  });
}

/** The SMS code Moolre asked for before sending the MoMo prompt. */
export async function payOtpAction(slug: string, reference: string, otp: string, payer: Payer) {
  return run(async () => {
    const camp = await campFor(slug);
    assertCampOpen(camp);
    const me = await currentAttendee(camp.id);
    if (!me) throw new CampError("Please sign in again.");
    await limitVisitor("payotp", 10, 300, 15 * MINUTE);
    const back = `${await origin()}/camps/${camp.slug}/paid`;
    return (await sendPaymentCode({ reference: String(reference), otp: String(otp), payer, callbackUrl: back, registrationId: me.id })).authorization_url;
  });
}

export type PaymentCheck = { status: PaymentStatus; amount: number; fee: number; paid: number; price: number; rated: boolean };

/** The payment's state plus the attendee's totals after it, for the "payment received" screen. */
export async function checkPaymentAction(slug: string, reference: string) {
  return run<PaymentCheck>(async () => {
    const camp = await campFor(slug);
    const me = await currentAttendee(camp.id);
    if (!me) throw new CampError("Please sign in again.");
    const status = await checkPayment(me.id, String(reference));
    if (status !== "pending") revalidatePath(`/camps/${camp.slug}/me`);
    const [fresh, payments, rated] = await Promise.all([getRegistration(me.id), listPayments(me.id), hasPayExperience(me.id)]);
    const payment = payments.find((p) => p.reference === reference);
    return {
      status,
      amount: payment?.amount_pesewas ?? 0,
      fee: payment?.fee_pesewas ?? 0,
      paid: fresh?.paid_pesewas ?? me.paid_pesewas,
      price: fresh?.price_pesewas ?? me.price_pesewas,
      rated,
    };
  });
}

/** After a full payment: 1–5 stars, optional comment when they pick 1 or 2. */
export async function ratePayExperienceAction(slug: string, rating: number, comment?: string) {
  return run(async () => {
    const camp = await campFor(slug);
    const me = await currentAttendee(camp.id);
    if (!me) throw new CampError("Please sign in again.");
    await limit(`pay-xp:${me.id}`, 8, 60 * MINUTE);
    await ratePayExperience(me.id, Number(rating), String(comment ?? ""));
    return null;
  });
}

/** "Cancel it" on the attendee's own payment that's still processing. expressPay is asked first. */
export async function cancelMyPaymentAction(slug: string, reference: string) {
  return run(async () => {
    const camp = await campFor(slug);
    const me = await currentAttendee(camp.id);
    if (!me) throw new CampError("Please sign in again.");
    const payment = (await listPayments(me.id)).find((p) => p.reference === String(reference) && p.status === "pending" && !p.bulk_id);
    if (!payment) throw new CampError("That payment has already finished.");
    const { status } = await cancelPayment(camp.id, payment.reference);
    revalidatePath(`/camps/${camp.slug}/me`);
    return status;
  });
}

// ─── Roommate groups ─────────────────────────────────────────────────────────
// Each action acts as the signed-in attendee only; groups.ts re-checks that
// they're the owner or a member before changing anything.

async function signedIn(slug: string) {
  const { camp, me } = await campAndAttendee(String(slug));
  if (!camp) throw new CampError("This camp isn't available.");
  if (!me) throw new CampError("Please sign in again.");
  return { camp, me };
}

/** Runs a group change, then refreshes the attendee's pages. */
function groupAction<T>(slug: string, fn: (me: Registration, camp: Awaited<ReturnType<typeof campFor>>) => Promise<T>) {
  return run(async () => {
    const { camp, me } = await signedIn(slug);
    assertCampOpen(camp);
    const result = await fn(me, camp);
    revalidatePath(`/camps/${camp.slug}`, "layout");
    return result;
  });
}

export async function createGroupAction(slug: string) {
  return groupAction(slug, async (me, camp) => {
    await assertReadyDetails(camp, me);
    await createGroup(me);
    return null;
  });
}

export async function joinGroupAction(slug: string, code: string, leaveCurrent = false) {
  return groupAction(slug, async (me, camp) => {
    await assertReadyDetails(camp, me);
    await limitVisitor("group-join", 20, 300, 15 * MINUTE);
    await joinByCode(me, String(code), { leaveCurrent: leaveCurrent === true });
    await forgetJoin(slug);
    return null;
  });
}

/** A friend's link opened before they could join: kept until they've paid. */
export async function rememberJoinAction(slug: string, code: string) {
  return run(async () => {
    await campFor(slug);
    await rememberJoin(slug, String(code));
    return null;
  });
}

/** "No thanks" on the home page's "Join Kofi's group?". */
export async function forgetJoinAction(slug: string) {
  return run(async () => {
    await campFor(slug);
    await forgetJoin(slug);
    revalidatePath(`/camps/${slug}/me`);
    return null;
  });
}

export async function leaveGroupAction(slug: string) {
  return groupAction(slug, (me) => leaveGroup(me).then(() => null));
}

export async function removeMemberAction(slug: string, registrationId: string) {
  return groupAction(slug, (me) => removeMember(me, String(registrationId)).then(() => null));
}

// ─── Your details, cancelling, requests ──────────────────────────────────────

/** Runs something as the signed-in attendee, then refreshes their pages. */
function mine<T>(slug: string, fn: (me: Registration, camp: Awaited<ReturnType<typeof campFor>>) => Promise<T>) {
  return run(async () => {
    const { camp, me } = await signedIn(slug);
    assertCampOpen(camp);
    const result = await fn(me, camp);
    revalidatePath(`/camps/${camp.slug}`, "layout");
    return result;
  });
}

export async function updateMyDetailsAction(slug: string, input: ProfileInput) {
  return mine(slug, (me) => updateProfile(`attendee:${me.id}`, me.id, input).then(() => null));
}

/** Your details › Phone number: texts a code to the new number. */
export async function startPhoneChangeAction(slug: string, phone: string) {
  return mine(slug, (me, camp) => startPhoneChange(me, camp.name, String(phone ?? "")));
}

/** …and switches to it once the code is typed back. */
export async function confirmPhoneChangeAction(slug: string, token: string, code: string) {
  return mine(slug, (me, camp) => confirmPhoneChange(me, camp.name, String(token ?? ""), String(code ?? "")));
}

/** When and how they get to camp. Editable any time. */
export async function updateMyArrivalAction(slug: string, input: ArrivalInput) {
  return mine(slug, (me) => updateArrival(`attendee:${me.id}`, me.id, input).then(() => null));
}

/** Changes the attendee's own gender, until the roommate deadline. They leave a group and room of the old one. */
export async function changeMyGenderAction(slug: string, gender: Gender) {
  return mine(slug, async (me) => {
    const r = await changeGender(`attendee:${me.id}`, me.id, gender, { attendee: true });
    return { group: r.group, room: r.oldRoom };
  });
}

/** Changes the attendee's own fellowship. Their leaders, People lists and texts follow. */
export async function changeMyFellowshipAction(slug: string, fellowship: string) {
  return mine(slug, (me) => changeFellowship(`attendee:${me.id}`, me.id, String(fellowship)));
}

export async function setAnyRoomAction(slug: string, anyRoom: boolean) {
  return mine(slug, (me, camp) => assertReadyDetails(camp, me).then(() => setAnyRoom(me, anyRoom === true)).then(() => null));
}

export async function cancelMineAction(slug: string, reason: string, deleteDetails: boolean) {
  return run(async () => {
    const { camp, me } = await signedIn(slug);
    assertCampOpen(camp);
    const result = await cancelMine(me, String(reason ?? ""), deleteDetails === true, refundsClosed(camp));
    if (deleteDetails === true) await endAttendeeSession();
    revalidatePath(`/camps/${camp.slug}`, "layout");
    return result;
  });
}

/** Removing everything about them. The page asks why and confirms twice; the reason is kept in the history. */
export async function deleteMyDetailsAction(slug: string, reason: string) {
  return run(async () => {
    const { camp, me } = await signedIn(slug);
    const why = String(reason ?? "").trim().slice(0, 300);
    if (why.length < 3) throw new CampError("Tell us why you're leaving.");
    await deleteMyDetails(me, why, refundsClosed(camp));
    await endAttendeeSession();
    revalidatePath(`/camps/${camp.slug}`, "layout");
    return null;
  });
}

export async function askRefundAction(slug: string, amountCedis: string, reason: string) {
  return mine(slug, (me, camp) => askForRefund(me, cedisToPesewas(String(amountCedis)), String(reason ?? ""), refundsClosed(camp)).then(() => null));
}

export async function askRoomChangeAction(slug: string, roomTypeId: string, reason: string) {
  return mine(slug, (me) => askForRoomChange(me, String(roomTypeId), String(reason ?? "")).then(() => null));
}

export async function withdrawRequestAction(slug: string, requestId: string) {
  return mine(slug, (me) => withdrawRequest(me, String(requestId)).then(() => null));
}

/** A link a parent or sponsor can open to pay this registration without signing in. */
export async function myPayLinkAction(slug: string) {
  return run(async () => {
    const { camp, me } = await signedIn(slug);
    return `${await origin()}/camps/${camp.slug}/pay/${makeToken("pay", me.id)}`;
  });
}

/** Someone paying through a pay link. The link names the registration; nothing else can be paid with it. */
export async function payViaLinkAction(slug: string, token: string, amountCedis: string, payerName: string, method: PayMethod, payer?: Payer) {
  return run(async () => {
    const camp = await campFor(slug);
    assertCampOpen(camp);
    assertCampOpen(camp);
    await limitVisitor("paylink", 20, 300, 60 * MINUTE);
    const id = readToken("pay", String(token));
    const reg = id ? await getRegistration(id) : null;
    if (!reg || reg.camp_id !== camp.id) throw new CampError("This pay link isn't valid.");
    if (reg.status === "cancelled") throw new CampError("This registration has been cancelled.");
    const balance = reg.price_pesewas - reg.paid_pesewas;
    if (balance <= 0) throw new CampError(`${reg.full_name.split(" ")[0]} is already fully paid.`);
    const amount = cedisToPesewas(String(amountCedis));
    if (amount < 100) throw new CampError("The smallest payment is GHS 1.00.");
    if (amount > balance) throw new CampError("That's more than what's outstanding.");
    const back = `${await origin()}/camps/${camp.slug}/pay/${token}/done`;
    const checkout = await startPaymentFor(reg.id, amount, back, String(payerName ?? "").trim().slice(0, 80), readMethod(method), payer);
    // Someone paying for them: not the attendee, so not under their name.
    await noteAccess({ actor: "visitor", role: "visitor", event: "pay_start", campId: camp.id });
    return { url: checkout.authorization_url, needsOtp: Boolean(checkout.needs_otp), reference: checkout.reference } satisfies Started;
  });
}

/** The SMS code for a payment made through a pay link. */
export async function payViaLinkOtpAction(slug: string, token: string, reference: string, otp: string, payer: Payer) {
  return run(async () => {
    const camp = await campFor(slug);
    assertCampOpen(camp);
    await limitVisitor("payotp", 10, 300, 15 * MINUTE);
    const id = readToken("pay", String(token));
    const reg = id ? await getRegistration(id) : null;
    if (!reg || reg.camp_id !== camp.id) throw new CampError("This pay link isn't valid.");
    const back = `${await origin()}/camps/${camp.slug}/pay/${token}/done`;
    return (await sendPaymentCode({ reference: String(reference), otp: String(otp), payer, callbackUrl: back, registrationId: reg.id })).authorization_url;
  });
}

/** The pay-link return page: has it gone through? Same check as the attendee's own. */
export async function checkLinkPaymentAction(slug: string, token: string, reference: string) {
  return run(async () => {
    const camp = await campFor(slug);
    const id = readToken("pay", String(token));
    const reg = id ? await getRegistration(id) : null;
    if (!reg || reg.camp_id !== camp.id) throw new CampError("This pay link isn't valid.");
    return checkPayment(reg.id, String(reference));
  });
}

/** The after-camp feedback form. The link names who it's for; the answer is saved without it. */
export async function submitFeedbackAction(slug: string, token: string, input: FeedbackInput) {
  return run(async () => {
    const camp = await campFor(slug);
    await limitVisitor("feedback", 30, 500, 60 * MINUTE);
    await submitFeedback(camp, String(token), {
      rating: Number(input?.rating),
      appRating: Number(input?.appRating),
      best: String(input?.best ?? ""),
      change: String(input?.change ?? ""),
    });
    await noteAccess({ actor: "visitor", role: "visitor", event: "feedback", campId: camp.id });
    return null;
  });
}

// ─── App notifications ───────────────────────────────────────────────────────

/** This phone turned notifications on: they go to whoever is signed in here. */
export async function pushSubscribeAction(slug: string, subscription: unknown) {
  return run(async () => {
    const { me } = await signedIn(slug);
    await savePushSub(`attendee:${me.id}`, subscription);
    return true;
  });
}

/** Notifications off on this phone, for the attendee only: the team's app on the same phone keeps its own. */
export async function pushRemoveAction(endpoint: string) {
  return run(async () => {
    const me = await signedInRegistration();
    if (me) await removePushSub(endpoint, `attendee:${me.id}`);
    return true;
  });
}

/** Commune was opened from the Home Screen (or Android said it installed it). */
export async function appInstalledAction(slug: string, platform: string) {
  return run(async () => {
    const { me } = await signedIn(slug);
    await markInstalled(me.id, String(platform));
    return true;
  });
}

/** "My phone can't do this" (on), or setting the app up after all (off). */
export async function textsOnlyAction(slug: string, on: boolean) {
  return run(async () => {
    const { camp, me } = await signedIn(slug);
    await setTextsOnly(me.id, on === true);
    revalidatePath(`/camps/${camp.slug}/me`);
    return true;
  });
}

/** Which notifications they turned off (and the key a phone subscribes with). `off` changes them. */
export async function notifyPrefsAction(slug: string, off?: string[]) {
  return run(async () => {
    const { me } = await signedIn(slug);
    return notifyPrefs(`attendee:${me.id}`, off);
  });
}

/** The attendee opened Notifications: everything in it counts as read. */
export async function markInboxReadAction(slug: string) {
  return run(async () => {
    const { me } = await signedIn(slug);
    await markAllRead(`attendee:${me.id}`);
    return null;
  });
}

/** The attendee adds their full name (they registered with one name). */
export async function saveFullNameAction(slug: string, name: string) {
  return mine(slug, async (me) => {
    await setFullName(me, String(name ?? ""));
    return null;
  });
}

// ─── Report a problem ────────────────────────────────────────────────────────

/** Photos are downsized on the phone; this is the most the server takes. */
const COMPLAINT_PHOTO_MAX = 450 * 1024;

/** A complaint in words, with an optional small JPEG. The coordinators and their leaders are told in the app. */
export async function submitComplaintAction(slug: string, form: FormData) {
  return mine(slug, async (me) => {
    const camp = await getCamp(me.camp_id);
    if (camp && !reportingOpen(camp)) throw new CampError("Reporting is closed right now. Call the coordinators if you need something.");
    const text = String(form.get("body") ?? "");
    const category = String(form.get("category") ?? "");
    if (category !== "room" && category !== "other") throw new CampError("Say whether it's about your room or something else.");
    if (text.trim().length < 3) throw new CampError("Tell us what the problem is.");
    if (text.trim().length > MAX_COMPLAINT) throw new CampError(`Keep it to ${MAX_COMPLAINT} characters.`);
    let photo = "";
    const file = form.get("photo");
    if (file instanceof File && file.size > 0) {
      if (file.size > COMPLAINT_PHOTO_MAX) throw new CampError("That photo is too big. Try another.");
      const bytes = new Uint8Array(await file.arrayBuffer());
      if (bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes[2] !== 0xff) throw new CampError("The photo must be a JPEG.");
      // A long random name, so only someone given the link can open it.
      photo = await putMedia(`complaint-${crypto.randomUUID()}.jpg`, bytes, "image/jpeg");
    }
    await createComplaint(me, text, photo, category);
    return null;
  });
}
