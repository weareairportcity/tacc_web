import { query } from "@/lib/cf";

export type PaymentProvider = "off" | "moolre" | "expresspay";

/** Which provider takes camp payments. 'off' = under maintenance. Anything unreadable counts as off. */
export async function getPaymentProvider(): Promise<PaymentProvider> {
  try {
    const [row] = await query<{ provider: string }>("app", "SELECT provider FROM camp_payment_switch WHERE id = 1");
    return row?.provider === "moolre" || row?.provider === "expresspay" ? row.provider : "off";
  } catch {
    return "off";
  }
}
