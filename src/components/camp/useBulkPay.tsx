"use client";

import { useMomoFlow } from "@/components/camp/MomoSheet";
import { MOMO_NEEDED } from "@/lib/camp/momo";
import { payForPeopleAction, payForPeopleOtpAction } from "@/app/admin/camp/actions";

/**
 * A coordinator paying for people. Same answer as before (where to go next),
 * but with Moolre it first asks for the MoMo number in a sheet. Render `sheet` once.
 */
export function useBulkPay(campId: string) {
  const momo = useMomoFlow();
  const pay = async (ids: string[], note: string): Promise<{ ok: true; data: string } | { ok: false; error: string }> => {
    const first = await payForPeopleAction(campId, ids, note);
    if (first.ok) return { ok: true, data: first.data.url };
    if (first.error !== MOMO_NEEDED) return first;
    return momo.run({
      summary: `${ids.length} ${ids.length === 1 ? "person" : "people"}`,
      start: (payer) => payForPeopleAction(campId, ids, note, payer),
      code: (payer, reference, code) => payForPeopleOtpAction(campId, reference, code, payer),
    });
  };
  return { pay, sheet: momo.sheet };
}
