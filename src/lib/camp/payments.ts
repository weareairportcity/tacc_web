import { post, query } from "@/lib/cf";
import { checkId } from "./camps";
import type { Payer } from "./momo";
import { formatCedis, type PayMethod } from "./money";
import { fullMessage, lastPlacesBeingPaid, roomFullness } from "./room-full";
import { REOPENED, isReopened } from "./reopened-shared";
import { CampError, type Gender, type PaymentStatus } from "./types";

/**
 * The Next side of camp payments. The Worker holds the expressPay keys and
 * does the real work (workers/soulwinning/src/camp.ts); callers here have
 * already checked that the signed-in attendee owns the registration.
 */

/** Worker errors meant for the attendee pass through; anything else is generic. */
export async function worker<T>(path: string, body: unknown): Promise<T> {
  try {
    return await post<T>(path, body);
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    // The Worker's user-facing messages are full sentences; internal ones aren't.
    if (/[.!?]$/.test(message)) throw new CampError(message);
    throw err;
  }
}

export type Checkout = {
  reference: string;
  /** expressPay's page to send the payer to. */
  authorization_url: string;
  amount_pesewas: number;
  fee_pesewas: number;
  charged_pesewas: number;
  /** Moolre only: an SMS code is needed before the prompt goes out. */
  needs_otp?: boolean;
};

const payerFields = (payer?: Payer) => (payer ? { payer_phone: payer.phone, channel: payer.channel } : {});

/** The SMS code Moolre asked for, sent with the same payment. */
export function sendPaymentCode(input: { reference: string; otp: string; payer: Payer; callbackUrl: string; registrationId?: string; campId?: string }) {
  return worker<{ reference: string; authorization_url: string }>("/v1/admin/camp/pay-otp", {
    reference: input.reference,
    otp: input.otp,
    payer_phone: input.payer.phone,
    channel: input.payer.channel,
    callback_url: input.callbackUrl,
    registration_id: input.registrationId,
    camp_id: input.campId,
  });
}

/** No payment starts for a room type that is full (unless the person has paid in full). */
async function assertRoomOpen(registrationId: string, amountPesewas = 0) {
  const [reg] = await query<{ id: string; camp_id: string; room_type_id: string; gender: Gender; status: string; price_pesewas: number; paid_pesewas: number; room_type_name: string }>(
    "app",
    `SELECT r.id, r.camp_id, r.room_type_id, r.gender, r.status, r.price_pesewas, r.paid_pesewas, t.name AS room_type_name
     FROM camp_registrations r JOIN camp_room_types t ON t.id = r.room_type_id WHERE r.id = ?`,
    [checkId(registrationId, "registration")],
  );
  if (!reg) return;
  if (isReopened(reg.room_type_id) && reg.status !== "fully_paid" && amountPesewas > 0 && amountPesewas < reg.price_pesewas - reg.paid_pesewas) {
    throw new CampError(`${REOPENED.name} takes full payments only now. Pay the whole balance of ${formatCedis(reg.price_pesewas - reg.paid_pesewas)}.`);
  }
  if ((await roomFullness(reg)).full) throw new CampError(`${fullMessage(reg.room_type_name, reg.gender)} Choose another room type first.`);
  if (amountPesewas > 0 && (await lastPlacesBeingPaid(reg, amountPesewas))) {
    throw new CampError(`The last places in ${reg.room_type_name} are being paid for right now. Please try again in a few minutes; if they don't go through, a place opens again.`);
  }
}

/** method: how the payer says they'll pay on expressPay's page; it sets the fee. */
export async function startPayment(registrationId: string, amountPesewas: number, callbackUrl: string, method: PayMethod = "card", payer?: Payer) {
  await assertRoomOpen(registrationId, amountPesewas);
  return worker<Checkout>("/v1/admin/camp/pay-init", {
    registration_id: registrationId,
    amount_pesewas: amountPesewas,
    callback_url: callbackUrl,
    method,
    ...payerFields(payer),
  });
}

export async function checkPayment(registrationId: string, reference: string): Promise<PaymentStatus> {
  return (await worker<{ status: PaymentStatus }>("/v1/admin/camp/check", { registration_id: registrationId, reference }))
    .status;
}

/** A payment link opened by someone else (a parent or sponsor), with their name. */
export async function startPaymentFor(registrationId: string, amountPesewas: number, callbackUrl: string, payerName: string, method: PayMethod, payer?: Payer) {
  await assertRoomOpen(registrationId, amountPesewas);
  return worker<Checkout>("/v1/admin/camp/pay-init", {
    registration_id: registrationId,
    amount_pesewas: amountPesewas,
    callback_url: callbackUrl,
    payer_name: payerName,
    method,
    ...payerFields(payer),
  });
}

export type BulkCheckout = Checkout & { people: number };

/** A group payment (a coordinator or leader paying for several people) stops if anyone's room type is full. */
async function assertRoomsOpen(registrationIds: string[], amounts?: Record<string, number>) {
  const ids = registrationIds.map((id) => checkId(id, "registration"));
  if (!ids.length) return;
  const rows = await query<{ id: string; full_name: string; camp_id: string; room_type_id: string; gender: Gender; status: string; room_type_name: string; price_pesewas: number; paid_pesewas: number }>(
    "app",
    `SELECT r.id, r.full_name, r.camp_id, r.room_type_id, r.gender, r.status, t.name AS room_type_name, r.price_pesewas, r.paid_pesewas
     FROM camp_registrations r JOIN camp_room_types t ON t.id = r.room_type_id
     WHERE r.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify(ids)],
  );
  const full: string[] = [];
  const seen = new Map<string, boolean>();
  for (const r of rows) {
    const key = `${r.room_type_id}.${r.gender}.${r.status === "fully_paid"}`;
    if (!seen.has(key)) seen.set(key, (await roomFullness(r)).full);
    if (seen.get(key)) full.push(`${r.full_name} (${r.room_type_name}, ${r.gender === "male" ? "men" : "women"})`);
  }
  const part = rows.filter((r) => isReopened(r.room_type_id) && amounts?.[r.id] != null && amounts[r.id] < r.price_pesewas - r.paid_pesewas).map((r) => r.full_name);
  if (part.length) throw new CampError(`${REOPENED.name} takes full payments only now. Pay the whole balance for: ${part.slice(0, 6).join(", ")}${part.length > 6 ? ` and ${part.length - 6} more` : ""}.`);
  if (full.length) {
    throw new CampError(`${full.length === 1 ? "This room type is" : "These room types are"} full, so payment is closed for: ${full.slice(0, 6).join(", ")}${full.length > 6 ? ` and ${full.length - 6} more` : ""}. Take them off this payment and move them to another room type first.`);
  }
}

/** A coordinator paying several people's balances in one checkout. */
export async function startBulkPayment(input: {
  campId: string;
  registrationIds: string[];
  paidBy: string;
  note: string;
  callbackUrl: string;
  payer?: Payer;
  /** Part payments: pesewas per registration id; anyone left out pays their whole balance. */
  amounts?: Record<string, number>;
}) {
  await assertRoomsOpen(input.registrationIds, input.amounts);
  return worker<BulkCheckout>("/v1/admin/camp/bulk-init", {
    amounts: input.amounts,
    camp_id: input.campId,
    registration_ids: input.registrationIds,
    paid_by: input.paidBy,
    note: input.note,
    callback_url: input.callbackUrl,
    ...payerFields(input.payer),
  });
}

export function checkBulkPayment(campId: string, reference: string) {
  return worker<{ status: PaymentStatus; people: number; credited: number }>("/v1/admin/camp/bulk-check", { camp_id: campId, reference });
}

export type ProviderAnswer = {
  reference: string;
  outcome: "approved" | "declined" | "waiting" | "unknown" | "no_token" | "no_answer";
  amount_pesewas: number | null;
  currency: string | null;
  text: string;
};

/** What expressPay says about up to 40 payments, by reference. Read-only. */
export async function askExpressPay(references: string[]) {
  return (await post<{ results: ProviderAnswer[] }>("/v1/admin/camp/provider-check", { references })).results;
}

export type MoolreWalletTx = {
  externalRef: string;
  amountPesewas: number;
  payer: string;
  transactionId: string;
  at: string;
  rawStatus: number;
};

/** Recent successful credits on the Moolre wallet. Empty when statements aren't set up. */
export function listMoolreTransactions(limit = 20) {
  return worker<{ ready: boolean; transactions: MoolreWalletTx[] }>("/v1/admin/camp/moolre-transactions", { limit });
}

/**
 * Gives up on a payment nobody finished, after asking expressPay (see the
 * Worker's payCancel). "pending" means mobile money is still waiting for
 * approval on a phone; "success" means it went through after all.
 */
export function cancelPayment(campId: string, reference: string) {
  return worker<{ status: PaymentStatus }>("/v1/admin/camp/pay-cancel", { camp_id: campId, reference });
}

export type OpenPayment = {
  reference: string;
  /** "bulk" is a coordinator paying for several people; "single" is one person's own checkout. */
  kind: "bulk" | "single";
  paid_by: string;
  /** For a single payment, whose balance; for a bulk one, how many people. */
  full_name: string | null;
  people: number;
  amount_pesewas: number;
  checkout_url: string | null;
  created_at: string;
};

/** The pay-for-people checkouts this coordinator started that haven't finished. */
export function listMyOpenBulkPayments(campId: string, email: string) {
  return query<OpenPayment>(
    "app",
    `SELECT b.reference, 'bulk' AS kind, b.paid_by, NULL AS full_name, b.amount_pesewas, b.checkout_url, b.created_at,
            (SELECT COUNT(*) FROM camp_payments p WHERE p.bulk_id = b.id) AS people
     FROM camp_bulk_payments b WHERE b.camp_id = ? AND b.paid_by = ? AND b.status = 'pending' ORDER BY b.created_at DESC LIMIT 5`,
    [checkId(campId, "camp"), email],
  );
}

/** What's holding up a payment for these people: their checkouts still processing. */
export function listOpenPaymentsFor(campId: string, registrationIds: string[]) {
  const ids = registrationIds.filter((id) => /^[0-9a-f-]{36}$/i.test(id)).slice(0, 100);
  if (!ids.length) return Promise.resolve([] as OpenPayment[]);
  return query<OpenPayment>(
    "app",
    `SELECT COALESCE(b.reference, p.reference) AS reference, CASE WHEN b.id IS NULL THEN 'single' ELSE 'bulk' END AS kind,
            COALESCE(b.paid_by, '') AS paid_by, r.full_name, COALESCE(b.amount_pesewas, p.amount_pesewas) AS amount_pesewas,
            COALESCE(b.checkout_url, p.checkout_url) AS checkout_url, p.created_at,
            CASE WHEN b.id IS NULL THEN 1 ELSE (SELECT COUNT(*) FROM camp_payments s WHERE s.bulk_id = b.id) END AS people
     FROM camp_payments p
     JOIN camp_registrations r ON r.id = p.registration_id
     LEFT JOIN camp_bulk_payments b ON b.id = p.bulk_id
     WHERE r.camp_id = ? AND p.status = 'pending' AND r.id IN (${ids.map(() => "?").join(",")})
     ORDER BY p.created_at DESC`,
    [checkId(campId, "camp"), ...ids],
  );
}

/** A single (not pay-for-people) payment still processing, by its reference: whose it is. */
export function listOpenPaymentsByReference(campId: string, reference: string) {
  return query<{ registration_id: string }>(
    "app",
    `SELECT p.registration_id FROM camp_payments p JOIN camp_registrations r ON r.id = p.registration_id
     WHERE r.camp_id = ? AND p.reference = ? AND p.status = 'pending' AND p.bulk_id IS NULL`,
    [checkId(campId, "camp"), String(reference)],
  );
}
