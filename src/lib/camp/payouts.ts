import { post, query } from "@/lib/cf";
import { checkId } from "./camps";
import { guessChannel, type Channel } from "./momo";
import { worker } from "./payments";

/**
 * Money going back to people: which number paid, and (once Moolre allows it)
 * sending it there. The Worker holds the keys and does the sending
 * (workers/soulwinning/src/camp-payouts.ts). Callers must have checked the
 * coordinator role.
 */

export type PaidFrom = {
  phone: string;
  /** Saved with the payment; guessed from the number for older ones. */
  channel: Channel | null;
  amount_pesewas: number;
  last_paid_at: string;
  /** Who paid, when it wasn't the person themselves. */
  paid_by: string;
};

export type Payout = {
  id: string;
  created_at: string;
  registration_id: string;
  full_name: string;
  amount_pesewas: number;
  phone: string;
  channel: Channel;
  receiver_name: string;
  status: "pending" | "success" | "failed" | "reversed";
  problem: string;
};

export type RefundOptions = { ready: boolean; paidFrom: PaidFrom[]; latest: Payout | null };

/** "233241234567" or "0241234567" → "0241234567"; anything else is dropped. */
const local = (raw: string) => {
  const d = raw.replace(/\D/g, "").replace(/^233(?=\d{9}$)/, "0");
  return /^0\d{9}$/.test(d) ? d : null;
};

/** The numbers this person's money came from, most recent first. */
export async function paidFrom(registrationId: string): Promise<PaidFrom[]> {
  const rows = await query<{ phone: string | null; channel: Channel | null; amount_pesewas: number; paid_at: string; paid_by: string }>(
    "app",
    // Their own payments, and others they hold a moved part of: only what still counts towards them.
    `SELECT * FROM (
       SELECT COALESCE(p.pay_phone, CASE WHEN json_valid(p.raw_json) THEN json_extract(p.raw_json, '$.data.payer') END) AS phone,
              p.pay_channel AS channel,
              CASE WHEN p.registration_id = ?1 THEN p.amount_pesewas ELSE 0 END
                + (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE payment_id = p.id AND to_registration_id = ?1)
                - (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE payment_id = p.id AND from_registration_id = ?1) AS amount_pesewas,
              COALESCE(p.paid_at, p.created_at) AS paid_at, COALESCE(b.paid_by, p.payer_name, '') AS paid_by
       FROM camp_payments p LEFT JOIN camp_bulk_payments b ON b.id = p.bulk_id
       WHERE p.status = 'success' AND p.provider = 'moolre'
         AND (p.registration_id = ?1 OR p.id IN (SELECT payment_id FROM camp_part_moves WHERE to_registration_id = ?1)))
     WHERE amount_pesewas > 0
     ORDER BY paid_at DESC`,
    [checkId(registrationId, "registration")],
  );
  const numbers = new Map<string, PaidFrom>();
  for (const r of rows) {
    const phone = r.phone ? local(String(r.phone)) : null;
    if (!phone) continue;
    const seen = numbers.get(phone);
    if (seen) seen.amount_pesewas += r.amount_pesewas;
    else numbers.set(phone, { phone, channel: r.channel ?? guessChannel(phone), amount_pesewas: r.amount_pesewas, last_paid_at: r.paid_at, paid_by: r.paid_by });
  }
  return [...numbers.values()];
}

const SELECT = `SELECT o.id, o.created_at, o.registration_id, r.full_name, o.amount_pesewas, o.phone, o.channel, o.receiver_name, o.status, o.problem
  FROM camp_payouts o JOIN camp_registrations r ON r.id = o.registration_id`;

export async function latestPayout(registrationId: string): Promise<Payout | null> {
  const [row] = await query<Payout>("app", `${SELECT} WHERE o.registration_id = ? ORDER BY o.created_at DESC, o.rowid DESC LIMIT 1`, [checkId(registrationId, "registration")]);
  return row ?? null;
}

export function listPendingPayouts(campId: string): Promise<Payout[]> {
  return query<Payout>("app", `${SELECT} WHERE o.camp_id = ? AND o.status = 'pending' ORDER BY o.created_at LIMIT 100`, [checkId(campId, "camp")]);
}

/** False when the Worker can't be asked: the screen then offers sending by hand. */
export async function payoutsReady() {
  try {
    return (await post<{ ready: boolean }>("/v1/admin/camp/payout-ready", {})).ready === true;
  } catch {
    return false;
  }
}

export async function refundOptions(registrationId: string): Promise<RefundOptions> {
  const [ready, numbers, latest] = await Promise.all([payoutsReady(), paidFrom(registrationId), latestPayout(registrationId)]);
  return { ready, paidFrom: numbers, latest };
}

export const refundName = (phone: string, channel: Channel) => worker<{ name: string; phone: string; channel: Channel }>("/v1/admin/camp/payout-name", { phone, channel });

export type SendRefund = {
  campId: string;
  registrationId: string;
  amountPesewas: number;
  phone: string;
  channel: Channel;
  receiverName: string;
  note: string;
  requestId?: string | null;
  actor: string;
};

export function sendPayout(input: SendRefund) {
  return worker<{ id: string; reference: string; status: Payout["status"]; problem: string }>("/v1/admin/camp/payout-send", {
    camp_id: input.campId,
    registration_id: input.registrationId,
    amount_pesewas: input.amountPesewas,
    phone: input.phone,
    channel: input.channel,
    receiver_name: input.receiverName,
    note: input.note,
    request_id: input.requestId ?? null,
    actor: input.actor,
  });
}

export const checkPayout = (campId: string, payoutId: string) =>
  worker<{ status: Payout["status"]; problem: string; missing: boolean }>("/v1/admin/camp/payout-check", { camp_id: campId, payout_id: payoutId });

export const releasePayout = (campId: string, payoutId: string, actor: string) =>
  worker<{ status: Payout["status"] }>("/v1/admin/camp/payout-release", { camp_id: campId, payout_id: payoutId, actor });
