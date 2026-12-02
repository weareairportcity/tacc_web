import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { listPartMoves, moveMoney, movePayment, recordRefund } from "@/lib/camp/adjustments";
import { getRegistration, register } from "@/lib/camp/registrations";
import { listHistory } from "@/lib/camp/reports";
import type { Camp } from "@/lib/camp/types";
import { ACTOR, attendee, openCamp, paidWithPayment } from "./helpers";

// Moving part of a payment: the payment stays as it was, both balances follow.
// Every case checks the money still adds up. The room type costs GHS 600.

async function setup(paidAmount = 40000) {
  const { camp, roomTypeId } = await openCamp();
  const ama = await paidWithPayment(camp, roomTypeId, { full_name: "Ama Mensah" }, paidAmount);
  const [pay] = await query<{ id: string; reference: string }>("app", "SELECT id, reference FROM camp_payments WHERE registration_id = ?", [ama.id]);
  const another = async (name: string) => (await register(camp, attendee(roomTypeId, { full_name: name }))).id;
  return { camp, roomTypeId, ama: ama.id, kofi: await another("Kofi Boateng"), pay, another };
}

const paid = async (...ids: string[]) => Promise.all(ids.map(async (id) => (await getRegistration(id))!.paid_pesewas));
/** Cached balances must match the rule worked out from the rows, and the camp's total never changes by a move. */
async function adds(camp: Camp) {
  const rows = await query<{ cached: number; worked: number }>(
    "app",
    `SELECT r.paid_pesewas AS cached,
       (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_payments WHERE registration_id = r.id AND status = 'success')
       - (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_refunds WHERE registration_id = r.id)
       + (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE to_registration_id = r.id)
       - (SELECT COALESCE(SUM(amount_pesewas), 0) FROM camp_part_moves WHERE from_registration_id = r.id) AS worked
     FROM camp_registrations r WHERE r.camp_id = ?`,
    [camp.id],
  );
  for (const r of rows) expect(r.cached).toBe(r.worked);
  return rows.reduce((sum, r) => sum + r.cached, 0);
}

describe("moving part of a payment", () => {
  it("moves just that much, leaves the payment as it was, and shows on both sides and in History", async () => {
    const { camp, ama, kofi, pay } = await setup();
    await moveMoney(ACTOR, pay.id, ama, kofi, 15000);
    expect(await paid(ama, kofi)).toEqual([25000, 15000]);
    expect(await adds(camp)).toBe(40000);
    expect((await getRegistration(kofi))!.status).toBe("partially_paid");
    expect(await query("app", "SELECT registration_id, amount_pesewas, status FROM camp_payments WHERE id = ?", [pay.id])).toEqual([{ registration_id: ama, amount_pesewas: 40000, status: "success" }]);
    expect(await listPartMoves(ama)).toMatchObject([{ direction: "out", other_name: "Kofi Boateng", amount_pesewas: 15000 }]);
    expect(await listPartMoves(kofi)).toMatchObject([{ direction: "in", other_name: "Ama Mensah", amount_pesewas: 15000 }]);
    const entry = (await listHistory(camp.id, {})).find((x) => x.action === "payment.move_part")!;
    expect([entry.note, entry.amount_pesewas]).toEqual(["from Ama Mensah to Kofi Boateng", 15000]);
  });

  it("can be moved back, or on to a third person", async () => {
    const { camp, ama, kofi, pay, another } = await setup();
    const esi = await another("Esi Anyen");
    await moveMoney(ACTOR, pay.id, ama, kofi, 15000);
    await moveMoney(ACTOR, pay.id, kofi, esi, 5000);
    await moveMoney(ACTOR, pay.id, kofi, ama, 10000);
    expect(await paid(ama, kofi, esi)).toEqual([35000, 0, 5000]);
    expect(await adds(camp)).toBe(40000);
    await expect(moveMoney(ACTOR, pay.id, kofi, esi, 100)).rejects.toThrow(/None of that payment/);
  });

  it("refuses more than is there, overpaying, nonsense amounts, themselves, and another camp", async () => {
    const { camp, ama, kofi, pay, another } = await setup(60000);
    await expect(moveMoney(ACTOR, pay.id, ama, kofi, 60001)).rejects.toThrow(/Only GHS 600.00/);
    for (const bad of [0, -100, 1.5, Number.NaN]) await expect(moveMoney(ACTOR, pay.id, ama, kofi, bad)).rejects.toThrow(/Enter the amount/);
    await expect(moveMoney(ACTOR, pay.id, ama, ama, 100)).rejects.toThrow(/already on this person/);
    await expect(moveMoney(ACTOR, pay.id, kofi, ama, 100)).rejects.toThrow(/None of that payment/);
    const other = await setup();
    await expect(moveMoney(ACTOR, pay.id, ama, other.kofi, 100)).rejects.toThrow(/same camp/);
    const esi = await another("Esi Anyen");
    await moveMoney(ACTOR, pay.id, ama, esi, 50000);
    await moveMoney(ACTOR, pay.id, ama, kofi, 10000);
    expect(await paid(ama, kofi, esi)).toEqual([0, 10000, 50000]);
    expect(await adds(camp)).toBe(60000);
  });

  it("never overpays the other person, or gives to someone cancelled", async () => {
    const { camp, roomTypeId, ama, pay, another } = await setup();
    const nearly = (await paidWithPayment(camp, roomTypeId, { full_name: "Yaw Nearly" }, 55000)).id;
    await expect(moveMoney(ACTOR, pay.id, ama, nearly, 5001)).rejects.toThrow(/only has GHS 50.00 left/);
    await moveMoney(ACTOR, pay.id, ama, nearly, 5000);
    expect((await getRegistration(nearly))!.status).toBe("fully_paid");
    await expect(moveMoney(ACTOR, pay.id, ama, nearly, 100)).rejects.toThrow(/already paid in full/);
    const gone = await another("Gone Person");
    await query("app", "UPDATE camp_registrations SET status = 'cancelled' WHERE id = ?", [gone]);
    await expect(moveMoney(ACTOR, pay.id, ama, gone, 100)).rejects.toThrow(/cancelled/);
    expect(await paid(ama, nearly, gone)).toEqual([35000, 60000, 0]);
  });

  it("moving everything takes the receipt; once part has moved, the payment itself stays", async () => {
    const whole = await setup();
    await moveMoney(ACTOR, whole.pay.id, whole.ama, whole.kofi, 40000);
    expect((await query<{ registration_id: string }>("app", "SELECT registration_id FROM camp_payments WHERE id = ?", [whole.pay.id]))[0].registration_id).toBe(whole.kofi);
    expect(await listPartMoves(whole.ama)).toEqual([]);

    const { camp, ama, kofi, pay } = await setup();
    await moveMoney(ACTOR, pay.id, ama, kofi, 100);
    await expect(movePayment(ACTOR, pay.id, kofi)).rejects.toThrow(/already moved/);
    await moveMoney(ACTOR, pay.id, ama, kofi, 39900);
    expect(await paid(ama, kofi)).toEqual([0, 40000]);
    expect(await adds(camp)).toBe(40000);
    // The database refuses it too.
    await expect(query("app", "UPDATE camp_payments SET registration_id = ? WHERE id = ?", [kofi, pay.id])).rejects.toThrow(/already moved/);
    await expect(query("app", "UPDATE camp_part_moves SET amount_pesewas = 1 WHERE payment_id = ?", [pay.id])).rejects.toThrow(/final/);
  });

  it("refunds follow the money: no more than they hold now", async () => {
    const { camp, ama, kofi, pay } = await setup();
    await moveMoney(ACTOR, pay.id, ama, kofi, 15000);
    await expect(recordRefund(ACTOR, ama, { amount_pesewas: 25001, reference: "MOMO1", note: "" })).rejects.toThrow(/can't be more/);
    // The one who received it can be refunded it.
    await recordRefund(ACTOR, kofi, { amount_pesewas: 15000, reference: "MOMO2", note: "" });
    await recordRefund(ACTOR, ama, { amount_pesewas: 20000, reference: "MOMO3", note: "" });
    expect(await paid(ama, kofi)).toEqual([5000, 0]);
    // The payment still shows GHS 250 on Ama, but refunds used all but GHS 50 of it.
    await expect(moveMoney(ACTOR, pay.id, ama, kofi, 5001)).rejects.toThrow(/at most GHS 50.00/);
    await moveMoney(ACTOR, pay.id, ama, kofi, 5000);
    expect(await paid(ama, kofi)).toEqual([0, 5000]);
    expect(await adds(camp)).toBe(5000);
  });

  it("two moves at once can't move the same money twice", async () => {
    const { camp, ama, kofi, pay, another } = await setup();
    const esi = await another("Esi Anyen");
    const results = await Promise.allSettled([moveMoney(ACTOR, pay.id, ama, kofi, 30000), moveMoney(ACTOR, pay.id, ama, esi, 30000)]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    expect((await paid(ama))[0]).toBe(10000);
    expect(await adds(camp)).toBe(40000);
  });

});
