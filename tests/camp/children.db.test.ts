import { describe, expect, it } from "vitest";
import { listRecipients } from "@/lib/camp/broadcast";
import { AlreadyRegistered, findByCode, getRegistration, register, resetCode } from "@/lib/camp/registrations";
import { attendee, openCamp } from "./helpers";

// Children's Church children have no phone or email: they register through a parent or guardian.

const guardian = { guardian_name: "Majorie Quaye", guardian_phone: "0544042023", email: "missjorie25@gmail.com", guardian_consent: true };
const child = (roomTypeId: string, name: string, extra = {}) =>
  attendee(roomTypeId, { full_name: name, phone: "", no_contact: true, is_minor: true, fellowship: "Children's Church", ...guardian, ...extra });

describe("registering a child through a guardian", () => {
  it("lets one guardian register several children with the same phone and email", async () => {
    const { camp, roomTypeId } = await openCamp();
    const a = await register(camp, child(roomTypeId, "Kofi Mensah"));
    const b = await register(camp, child(roomTypeId, "Ama Mensah", { gender: "female" }));
    expect(a.id).not.toBe(b.id);
    expect(a.child && b.child).toBe(true);
    // Each child has their own code.
    expect((await findByCode(camp.id, a.code))?.id).toBe(a.id);
    expect((await findByCode(camp.id, b.code))?.id).toBe(b.id);
    // Whatever reaches them uses the guardian's number, never the child's internal slot.
    const reg = await getRegistration(a.id);
    expect(reg).toMatchObject({ phone: "233544042023", email: "missjorie25@gmail.com", fellowship: "Children's Church" });
  });

  it("keeps one registration per phone for everyone else, and the guardian can still register herself", async () => {
    const { camp, roomTypeId } = await openCamp();
    await register(camp, child(roomTypeId, "Kofi Mensah"));
    const own = attendee(roomTypeId, { full_name: "Majorie Quaye", phone: "0544042023", email: "missjorie25@gmail.com" });
    await register(camp, own);
    await expect(register(camp, { ...own, full_name: "Someone Else" })).rejects.toBeInstanceOf(AlreadyRegistered);
  });

  it("won't register the same child twice, and needs the guardian's details", async () => {
    const { camp, roomTypeId } = await openCamp();
    await register(camp, child(roomTypeId, "Kofi Mensah"));
    await expect(register(camp, child(roomTypeId, "Kofi Mensah"))).rejects.toThrow("already registered");
    await expect(register(camp, child(roomTypeId, "Yaw Boateng", { guardian_phone: "", guardian_name: "" }))).rejects.toThrow(/name|phone/i);
    await expect(register(camp, child(roomTypeId, "Yaw Boateng", { email: "" }))).rejects.toThrow("parent or guardian's email");
    await expect(register(camp, child(roomTypeId, "Yaw Boateng", { guardian_consent: false }))).rejects.toThrow("parent or guardian");
  });

  it("is only for Children's Church", async () => {
    const { camp, roomTypeId } = await openCamp();
    await expect(register(camp, child(roomTypeId, "Kofi Mensah", { fellowship: "Qadash" }))).rejects.toThrow("Only Children's Church");
  });

  it("sends 'forgot your code' to the guardian for every child and for herself", async () => {
    const { camp, roomTypeId } = await openCamp();
    const a = await register(camp, child(roomTypeId, "Kofi Mensah"));
    const b = await register(camp, child(roomTypeId, "Ama Mensah", { gender: "female" }));
    const own = await register(camp, attendee(roomTypeId, { full_name: "Majorie Quaye", phone: "0544042023", email: "missjorie25@gmail.com" }));
    const resets = await resetCode(camp.id, "0544042023");
    expect(resets.map((r) => r.id).sort()).toEqual([a.id, b.id, own.id].sort());
    expect(resets.filter((r) => r.child)).toHaveLength(2);
    expect(resets.every((r) => r.phone === "233544042023")).toBe(true);
    expect(await findByCode(camp.id, a.code)).toBeNull();
    for (const r of resets) expect((await findByCode(camp.id, r.code))?.id).toBe(r.id);
  });

  it("reaches a child's guardian for messages, flagged as a child", async () => {
    const { camp, roomTypeId } = await openCamp();
    const a = await register(camp, child(roomTypeId, "Kofi Mensah"));
    const got = (await listRecipients(camp.id)).find((r) => r.id === a.id);
    expect(got).toMatchObject({ phone: "233544042023", child: 1 });
  });
});
