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
