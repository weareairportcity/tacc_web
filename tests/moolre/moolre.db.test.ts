import type { Server } from "node:http";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { checkPayment, sendPaymentCode, startPayment } from "@/lib/camp/payments";
import { getRegistration } from "@/lib/camp/registrations";
import { TEST_WORKER_URL } from "../setup/constants";
import { MOOLRE_CODE, moolreNeedsOtp, moolrePayments, setMoolre, startFakeExpressPay } from "../setup/expresspay";
import { registered } from "../camp/helpers";

// Moolre end to end: src/lib/camp → local Worker → fake Moolre. Run with `npm run test:moolre`.

let fake: Server;
beforeAll(async () => {
  fake = await startFakeExpressPay();
});
afterAll(() => new Promise<void>((resolve) => fake.close(() => resolve())));

const setProvider = (provider: string) => query("app", "UPDATE camp_payment_switch SET provider = ?", [provider]);
const CALLBACK = "http://localhost:3000/camps/test/paid";
const payer = { phone: "0241234567", channel: "MTN" as const };

describe("payments switch", () => {
  it("off means maintenance: no payment can start", async () => {
    await setProvider("off");
    const { id } = await registered();
    await expect(startPayment(id, 20000, CALLBACK, "momo", payer)).rejects.toThrow(/under maintenance/);
  });
});

describe("Moolre", () => {
  beforeAll(() => setProvider("moolre"));
  afterAll(() => setProvider("expresspay"));

  it("sends a MoMo prompt for the amount plus fee, then credits it once Moolre says it succeeded", async () => {
    const { id } = await registered();
    const checkout = await startPayment(id, 20000, CALLBACK, "momo", payer);
    expect(checkout.needs_otp).toBe(false);
    expect(checkout.authorization_url).toBe(`${CALLBACK}?reference=${checkout.reference}`);
    expect(moolrePayments.get(checkout.reference)).toMatchObject({ phone: "0241234567", channel: "MTN" });
    expect(moolrePayments.get(checkout.reference)!.amount).toBe(`${Math.floor(checkout.charged_pesewas / 100)}.${String(checkout.charged_pesewas % 100).padStart(2, "0")}`);

    expect(await checkPayment(id, checkout.reference)).toBe("pending");
    setMoolre(checkout.reference, { txstatus: 1 });
    await query("app", "UPDATE camp_payments SET checked_at = NULL WHERE reference = ?", [checkout.reference]);
    expect(await checkPayment(id, checkout.reference)).toBe("success");
    expect((await getRegistration(id))?.paid_pesewas).toBe(20000);
  });

  it("asks for the SMS code first when Moolre wants one, and lets a wrong code be retried", async () => {
    moolreNeedsOtp.add("0551112222");
    const { id } = await registered();
    const checkout = await startPayment(id, 20000, CALLBACK, "momo", { phone: "0551112222", channel: "MTN" });
    expect(checkout.needs_otp).toBe(true);
    const other = { phone: "0551112222", channel: "MTN" as const };
    await expect(sendPaymentCode({ reference: checkout.reference, otp: "000000", payer: other, callbackUrl: CALLBACK, registrationId: id })).rejects.toThrow(/code didn't work/);
    const sent = await sendPaymentCode({ reference: checkout.reference, otp: MOOLRE_CODE, payer: other, callbackUrl: CALLBACK, registrationId: id });
    expect(sent.authorization_url).toBe(`${CALLBACK}?reference=${checkout.reference}`);
  });

  it("flags a payment whose amount isn't what was asked, and credits nothing", async () => {
    const { id } = await registered();
    const checkout = await startPayment(id, 20000, CALLBACK, "momo", payer);
    setMoolre(checkout.reference, { txstatus: 1, amount: "1.00" });
    expect(await checkPayment(id, checkout.reference)).toBe("failed");
    expect((await getRegistration(id))?.paid_pesewas).toBe(0);
  });

  it("is credited by Moolre's callback, which only makes the Worker ask Moolre again", async () => {
    const { id } = await registered();
    const checkout = await startPayment(id, 20000, CALLBACK, "momo", payer);
    // A callback claiming success for a payment Moolre hasn't completed credits nothing.
    const claim = (ref: string) =>
      fetch(`${TEST_WORKER_URL}/v1/camp/moolre`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ status: 1, code: "P01", data: { txstatus: 1, externalref: ref } }) });
    expect((await claim(checkout.reference)).status).toBe(200);
    expect((await getRegistration(id))?.paid_pesewas).toBe(0);
    setMoolre(checkout.reference, { txstatus: 1 });
    expect((await claim(checkout.reference)).status).toBe(200);
    expect((await getRegistration(id))?.paid_pesewas).toBe(20000);
  });

  it("needs a real mobile money number and network", async () => {
    const { id } = await registered();
    await expect(startPayment(id, 20000, CALLBACK, "momo")).rejects.toThrow(/mobile money number/);
    await expect(startPayment(id, 20000, CALLBACK, "momo", { phone: "123", channel: "MTN" })).rejects.toThrow(/mobile money number/);
  });
});
