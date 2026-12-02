import type { Server } from "node:http";
import { createHmac } from "node:crypto";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { post, query } from "@/lib/cf";
import { listRefunds, moveMoney, recordRefund } from "@/lib/camp/adjustments";
import { checkPayment, startPayment } from "@/lib/camp/payments";
import { checkPayout, latestPayout, paidFrom, payoutsReady, refundName, releasePayout, sendPayout, type SendRefund } from "@/lib/camp/payouts";
import { getRegistration, register } from "@/lib/camp/registrations";
import { approveRoomChange, askForRefund, askForRoomChange, assertCanMove, declineRequest, finishRoomMoves, getRequest, listMyRequests, withdrawRequest } from "@/lib/camp/requests";
import { POST as finishMovesRoute } from "@/app/api/camp/finish-moves/route";
import { createRoomType } from "@/lib/camp/rooms";
import { TEST_ADMIN_SECRET, TEST_WORKER_URL } from "../setup/constants";
import { moolreTransfers, moveCalls, setMoolre, startFakeExpressPay, transferNext } from "../setup/expresspay";
import { ACTOR, attendee, registered } from "../camp/helpers";

// Refunds sent through Moolre: src/lib/camp → local Worker → fake Moolre. Run with `npm run test:moolre`.

let fake: Server;
beforeAll(async () => {
  fake = await startFakeExpressPay();
  await query("app", "UPDATE camp_payment_switch SET provider = 'moolre'");
});
afterAll(async () => {
  await query("app", "UPDATE camp_payment_switch SET provider = 'expresspay'");
  await new Promise<void>((resolve) => fake.close(() => resolve()));
});
beforeEach(() => {
  transferNext.result = "success";
});

/** Someone who paid GHS 200 from 024 123 4567. */
async function paid() {
  const who = await registered();
  const checkout = await startPayment(who.id, 20000, "http://localhost:3000/paid", "momo", { phone: "0241234567", channel: "MTN" });
  setMoolre(checkout.reference, { txstatus: 1 });
  await checkPayment(who.id, checkout.reference);
  return who;
}

const send = (who: { camp: { id: string }; id: string }, extra: Partial<SendRefund> = {}) =>
  sendPayout({ campId: who.camp.id, registrationId: who.id, amountPesewas: 5000, phone: "0241234567", channel: "MTN", receiverName: "AMA MENSAH", note: "", actor: ACTOR, ...extra });

const paidNow = async (id: string) => (await getRegistration(id))!.paid_pesewas;
const sendsTo = (reference: string) => moolreTransfers.get(reference)?.sends ?? 0;

describe("refunds through Moolre", () => {
  it("knows the number that paid, and whose a number is", async () => {
    const { id } = await paid();
    expect(await payoutsReady()).toBe(true);
    expect(await paidFrom(id)).toMatchObject([{ phone: "0241234567", channel: "MTN", amount_pesewas: 20000 }]);
    expect((await refundName("0241234567", "MTN")).name).toBe("AMA MENSAH");
    await expect(refundName("0200000000", "TELECEL")).rejects.toThrow(/couldn't find a name/);
  });

  it("sends once, records the refund and lowers what they've paid", async () => {
    const who = await paid();
    const sent = await send(who);
    expect(sent.status).toBe("success");
    expect(sendsTo(sent.reference)).toBe(1);
    expect(moolreTransfers.get(sent.reference)).toMatchObject({ amount: "50.00", receiver: "0241234567", channel: "MTN" });
    expect(await paidNow(who.id)).toBe(15000);
    expect(await listRefunds(who.id)).toMatchObject([{ amount_pesewas: 5000, recorded_by: ACTOR }]);
    // Asking again changes nothing.
    await checkPayout(who.camp.id, sent.id);
    expect(await listRefunds(who.id)).toHaveLength(1);
  });

  it("never sends more than they've paid", async () => {
    const who = await paid();
    await expect(send(who, { amountPesewas: 20001 })).rejects.toThrow(/Refresh and try again/);
    expect(await paidNow(who.id)).toBe(20000);
  });

  it("releases the money when Moolre refuses, and says why", async () => {
    const who = await paid();
    transferNext.result = { refuse: "APY21" };
    const sent = await send(who);
    expect(sent).toMatchObject({ status: "failed", problem: expect.stringMatching(/enough money/) });
    expect(await paidNow(who.id)).toBe(20000);
    transferNext.result = "success";
    expect((await send(who)).status).toBe("success");
  });

  it("holds the money when Moolre says nothing: no second send, no hand-recorded refund", async () => {
    const who = await paid();
    transferNext.result = "silent";
    const sent = await send(who);
    expect(sent.status).toBe("pending");
    await expect(send(who)).rejects.toThrow(/already on its way/);
    await expect(recordRefund(ACTOR, who.id, { amount_pesewas: 100, reference: "MOMO123", note: "" })).rejects.toThrow(/still on its way/);
    expect(await paidNow(who.id)).toBe(20000);
    moolreTransfers.get(sent.reference)!.txstatus = 1;
    expect((await checkPayout(who.camp.id, sent.id)).status).toBe("success");
    expect(await paidNow(who.id)).toBe(15000);
  });

  it("two coordinators sending at once means one transfer", async () => {
    const who = await paid();
    transferNext.result = "pending";
    const results = await Promise.allSettled([send(who), send(who, { actor: "other@test.local" })]);
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
  });

  it("only releases a transfer Moolre has no record of, and only after an hour", async () => {
    const who = await paid();
    transferNext.result = "lost";
    const sent = await send(who);
    expect(sent.status).toBe("pending");
    expect(await checkPayout(who.camp.id, sent.id)).toMatchObject({ status: "pending", missing: true });
    await expect(releasePayout(who.camp.id, sent.id, ACTOR)).rejects.toThrow(/an hour/);
    await query("app", "UPDATE camp_payouts SET created_at = ? WHERE id = ?", [new Date(Date.now() - 2 * 3_600_000).toISOString(), sent.id]);
    expect((await releasePayout(who.camp.id, sent.id, ACTOR)).status).toBe("failed");
    expect(await paidNow(who.id)).toBe(20000);
  });

  it("approves a refund request by sending, and reopens it if the transfer fails", async () => {
    const who = await paid();
    await askForRefund((await getRegistration(who.id))!, 5000, "Can't come");
    const [request] = await listMyRequests((await getRegistration(who.id))!);
    transferNext.result = "pending";
    const first = await send(who, { requestId: request.id });
    expect((await getRequest(request.id))!.status).toBe("approved");
    moolreTransfers.get(first.reference)!.txstatus = 2;
    await checkPayout(who.camp.id, first.id);
    expect((await getRequest(request.id))!.status).toBe("pending");
    transferNext.result = "success";
    await send(who, { requestId: request.id });
    expect((await getRequest(request.id))!.status).toBe("approved");
    expect(await paidNow(who.id)).toBe(15000);
  });

  it("is settled by the reconcile run", async () => {
    const who = await paid();
    transferNext.result = "pending";
    const sent = await send(who);
    moolreTransfers.get(sent.reference)!.txstatus = 1;
    await post("/v1/admin/camp/reconcile", {});
    expect((await latestPayout(who.id))!.status).toBe("success");
  });

  it("puts the money back when a webhook leads Moolre to say a sent refund was reversed", async () => {
    const who = await paid();
    const sent = await send(who);
    const hook = async () => {
      const body = JSON.stringify({ data: { hooks: [{ data: { externalref: sent.reference } }] } });
      const t = Math.floor(Date.now() / 1000);
      const v1 = createHmac("sha256", "fake-moolre-callback-secret").update(`${t}.${body}`).digest("hex");
      return fetch(`${TEST_WORKER_URL}/v1/camp/moolre`, { method: "POST", headers: { "X-Moolre-Signature": `t=${t},v1=${v1}` }, body });
    };
    // The webhook alone changes nothing while Moolre still says success.
    expect((await hook()).status).toBe(200);
    expect(await paidNow(who.id)).toBe(15000);
    moolreTransfers.get(sent.reference)!.txstatus = 2;
    await hook();
    expect((await latestPayout(who.id))!.status).toBe("reversed");
    expect(await paidNow(who.id)).toBe(20000);
    expect(await listRefunds(who.id)).toHaveLength(0);
  });

  /** Paid GHS 200, asking to move to a GHS 150 room. */
  async function downgrading() {
    const who = await paid();
    const cheaper = await createRoomType(ACTOR, who.camp.id, { name: "Tent", price_pesewas: 15000, capacity: 4 });
    await askForRoomChange((await getRegistration(who.id))!, cheaper, "Cheaper");
    const [request] = await listMyRequests((await getRegistration(who.id))!);
    return { who, cheaper, request };
  }
  const moved = { price_pesewas: 15000, paid_pesewas: 15000, status: "fully_paid" };

  it("downgrade: moves them once Moolre confirms, through the Worker's call to the app", async () => {
    const { who, cheaper, request } = await downgrading();
    // Nothing can be approved while the difference hasn't gone back.
    await expect(approveRoomChange(ACTOR, request.id, "")).rejects.toThrow(/reference/);
    // Only the exact difference can be sent against the request.
    await expect(send(who, { requestId: request.id, amountPesewas: 4000 })).rejects.toThrow(/Refresh/);
    transferNext.result = "pending";
    const sent = await send(who, { requestId: request.id });
    expect((await getRequest(request.id))!.status).toBe("pending");
    await expect(declineRequest(ACTOR, request.id, "")).rejects.toThrow(/still on its way/);
    await expect(withdrawRequest((await getRegistration(who.id))!, request.id)).rejects.toThrow(/on the way/);
    // Not moved while it's on the way.
    expect(await finishRoomMoves({ campId: who.camp.id })).toEqual([]);

    moolreTransfers.get(sent.reference)!.txstatus = 1;
    moveCalls.length = 0;
    await post("/v1/admin/camp/reconcile", {});
    expect(moveCalls).toEqual([`Bearer ${TEST_ADMIN_SECRET}`]);
    // What that call does in the app.
    const refused = await finishMovesRoute(new Request("http://app/api/camp/finish-moves", { method: "POST" }));
    expect(refused.status).toBe(401);
    expect(await finishRoomMoves({ campId: who.camp.id })).toHaveLength(1);
    expect(await getRegistration(who.id)).toMatchObject({ room_type_id: cheaper, ...moved });
    expect((await getRequest(request.id))!.status).toBe("approved");
    expect(await listRefunds(who.id)).toHaveLength(1);
    expect(await finishRoomMoves({ campId: who.camp.id })).toEqual([]);

    // Moolre taking the money back later doesn't reopen a move that's done.
    moolreTransfers.get(sent.reference)!.txstatus = 2;
    const body = JSON.stringify({ data: { externalref: sent.reference } });
    const t = Math.floor(Date.now() / 1000);
    const v1 = createHmac("sha256", "fake-moolre-callback-secret").update(`${t}.${body}`).digest("hex");
    await fetch(`${TEST_WORKER_URL}/v1/camp/moolre`, { method: "POST", headers: { "X-Moolre-Signature": `t=${t},v1=${v1}` }, body });
    expect((await latestPayout(who.id))!.status).toBe("reversed");
    expect((await getRequest(request.id))!.status).toBe("approved");
    // Putting the money back would be more than the new price, so the record stays and a coordinator is told.
    expect(await getRegistration(who.id)).toMatchObject({ room_type_id: cheaper, ...moved });
    expect((await latestPayout(who.id))!.problem).toMatch(/by hand/);
    expect(await listRefunds(who.id)).toHaveLength(1);
  });

  it("downgrade: a failed transfer moves nobody and the request stays waiting", async () => {
    const { who, request } = await downgrading();
    transferNext.result = { refuse: "APY21" };
    expect((await send(who, { requestId: request.id })).status).toBe("failed");
    expect(await finishRoomMoves({ campId: who.camp.id })).toEqual([]);
    expect((await getRequest(request.id))!.status).toBe("pending");
    expect(await paidNow(who.id)).toBe(20000);
    // Nothing went, so it can be declined.
    await declineRequest(ACTOR, request.id, "");
  });

  it("downgrade: no money goes back for a room that has filled up", async () => {
    const { cheaper, request } = await downgrading();
    await assertCanMove(request.id);
    await query("app", "INSERT INTO camp_room_type_places (room_type_id, gender, places_left, updated_by) VALUES (?, 'female', 0, ?)", [cheaper, ACTOR]);
    await expect(assertCanMove(request.id)).rejects.toThrow(/full/);
  });

  it("money moved to someone else is refunded from them, to the number that paid it", async () => {
    const who = await paid();
    const { id: kofi } = await register(who.camp, attendee(who.roomTypeId, { full_name: "Kofi Boateng" }));
    const [pay] = await query<{ id: string }>("app", "SELECT id FROM camp_payments WHERE registration_id = ? AND status = 'success'", [who.id]);
    await moveMoney(ACTOR, pay.id, who.id, kofi, 8000);
    expect(await paidFrom(who.id)).toMatchObject([{ phone: "0241234567", amount_pesewas: 12000 }]);
    expect(await paidFrom(kofi)).toMatchObject([{ phone: "0241234567", amount_pesewas: 8000 }]);
    await expect(send(who, { amountPesewas: 12001 })).rejects.toThrow(/Refresh/);
    transferNext.result = "pending";
    const sent = await send({ camp: who.camp, id: kofi }, { amountPesewas: 8000 });
    // While his refund is on the way, that money can't be moved back.
    await expect(moveMoney(ACTOR, pay.id, kofi, who.id, 100)).rejects.toThrow(/still on its way/);
    moolreTransfers.get(sent.reference)!.txstatus = 1;
    await checkPayout(who.camp.id, sent.id);
    expect([await paidNow(kofi), await paidNow(who.id)]).toEqual([0, 12000]);
    expect(await paidFrom(who.id)).toMatchObject([{ amount_pesewas: 12000 }]);
  });
});
