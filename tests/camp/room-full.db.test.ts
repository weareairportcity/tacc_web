import { describe, expect, it } from "vitest";
import { startPayment } from "@/lib/camp/payments";
import { roomFullness } from "@/lib/camp/room-full";
import { createRoomType, setPlacesLeft } from "@/lib/camp/rooms";
import { getRegistration, register } from "@/lib/camp/registrations";
import { ACTOR, attendee, openCamp, paidUp } from "./helpers";

describe("a full room type", () => {
  it("closes payment for people not yet paid in full and offers the room types that still have places", async () => {
    const { camp, roomTypeId } = await openCamp();
    const other = await createRoomType(ACTOR, camp.id, { name: "Suite", price_pesewas: 90000, capacity: 2 });
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 1);
    const waiting = await register(camp, attendee(roomTypeId));
    await paidUp(camp, roomTypeId);
    const me = (await getRegistration(waiting.id))!;
    const full = await roomFullness(me);
    expect(full.full).toBe(true);
    expect(full.options.map((t) => t.id)).toEqual([typeof other === "string" ? other : (other as { id: string }).id]);
    await expect(startPayment(me.id, 5000, "https://example.test/back")).rejects.toThrow(/is full for women/);
  });

  it("does not close payment where there is room", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 5);
    const r = await register(camp, attendee(roomTypeId));
    expect((await roomFullness((await getRegistration(r.id))!)).full).toBe(false);
  });
});

import { startBulkPayment } from "@/lib/camp/payments";
describe("a group payment", () => {
  it("stops if anyone in it is in a full room type", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 1);
    const waiting = await register(camp, attendee(roomTypeId));
    await paidUp(camp, roomTypeId);
    await expect(
      startBulkPayment({ campId: camp.id, registrationIds: [waiting.id], paidBy: "leader", note: "", callbackUrl: "https://example.test/back" }),
    ).rejects.toThrow(/full, so payment is closed/);
  });
});

import { query } from "@/lib/cf";
import { movePayment } from "@/lib/camp/adjustments";
import { paidWithPayment } from "./helpers";

describe("other ways in", () => {
  it("won't move money onto someone in a full room type", async () => {
    const { camp, roomTypeId } = await openCamp();
    const suite = await createRoomType(ACTOR, camp.id, { name: "Suite", price_pesewas: 90000, capacity: 2 });
    const suiteId = typeof suite === "string" ? suite : (suite as { id: string }).id;
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 1);
    const waiting = await register(camp, attendee(roomTypeId));
    await paidUp(camp, roomTypeId);
    const payer = await paidWithPayment(camp, suiteId, {}, 5000);
    const [pay] = await query<{ id: string }>("app", "SELECT id FROM camp_payments WHERE registration_id = ?", [payer.id]);
    await expect(movePayment(ACTOR, pay.id, waiting.id)).rejects.toThrow(/is full for women/);
  });

  it("counts payments already in progress against the last place", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setPlacesLeft(ACTOR, roomTypeId, "female", 0, 2);
    await paidUp(camp, roomTypeId);
    const a = await register(camp, attendee(roomTypeId));
    const b = await register(camp, attendee(roomTypeId));
    const regA = (await getRegistration(a.id))!;
    await query(
      "app",
      `INSERT INTO camp_payments (id, registration_id, reference, amount_pesewas, fee_pesewas, charged_pesewas, status) VALUES (?, ?, ?, ?, 0, ?, 'pending')`,
      [crypto.randomUUID(), a.id, `TEST-${crypto.randomUUID()}`, regA.price_pesewas, regA.price_pesewas],
    );
    const regB = (await getRegistration(b.id))!;
    await expect(startPayment(b.id, regB.price_pesewas, "https://example.test/back")).rejects.toThrow(/being paid for right now/);
    // a part payment doesn't take the last place
    const partial = await startPayment(b.id, 1000, "https://example.test/back").then(() => "", (e: Error) => e.message);
    expect(partial).not.toMatch(/being paid for right now|is full/);
  });
});
