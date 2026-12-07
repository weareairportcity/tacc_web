import { describe, expect, it, vi } from "vitest";

// Texts are caught here, not sent: the test reads the code from them.
const texts: { to: string; text: string }[] = [];
vi.mock("@/lib/camp/sms-log", async (orig) => ({
  ...(await orig<typeof import("@/lib/camp/sms-log")>()),
  sendCampText: async (_camp: string, _kind: string, to: string, text: string) => {
    texts.push({ to, text });
    return true;
  },
}));

const { query } = await import("@/lib/cf");
const { confirmPhoneChange, startPhoneChange } = await import("@/lib/camp/phone-change");
const { getRegistration, register, resetCode } = await import("@/lib/camp/registrations");
const { attendee, nextPhone, openCamp } = await import("./helpers");

const intl = (local: string) => `233${local.replace(/\D/g, "").slice(1)}`;
const codeIn = (text: string) => text.match(/\b(\d{6})\b/)![1];

describe("changing your phone number", () => {
  it("texts the new number a code, switches once it's typed back, tells the old number, and keeps the registration", async () => {
    const { camp, roomTypeId } = await openCamp();
    const oldLocal = nextPhone();
    const { id } = await register(camp, attendee(roomTypeId, { full_name: "Katenita Armstrong", phone: oldLocal }));
    const me = (await getRegistration(id))!;
    const newLocal = nextPhone();

    texts.length = 0;
    const { token, to } = await startPhoneChange(me, camp.name, newLocal);
    expect(to).toBe(`${newLocal.slice(0, 3)}…${newLocal.slice(-3)}`);
    expect(texts).toHaveLength(1);
    expect(texts[0].to).toBe(intl(newLocal));
    const code = codeIn(texts[0].text);

    // Nothing changes until the code comes back, and a wrong code is refused.
    expect((await getRegistration(id))!.phone).toBe(intl(oldLocal));
    await expect(confirmPhoneChange(me, camp.name, token, code === "000000" ? "111111" : "000000")).rejects.toThrow("isn't right");
    // A token can't be bent to another number.
    await expect(confirmPhoneChange(me, camp.name, token.replace(intl(newLocal), intl(nextPhone())), code)).rejects.toThrow("isn't right");

    expect(await confirmPhoneChange(me, camp.name, token, code)).toEqual({ phone: intl(newLocal) });
    const after = (await getRegistration(id))!;
    expect(after.phone).toBe(intl(newLocal));
    expect(after.id).toBe(id);
    expect(texts[1].to).toBe(intl(oldLocal));
    expect(texts[1].text).toContain("was changed to");

    // "Forgot your code" now reaches them on the new number, not the old one.
    expect((await resetCode(camp.id, newLocal)).map((r) => r.id)).toEqual([id]);
    expect(await resetCode(camp.id, oldLocal)).toEqual([]);

    const log = await query<{ before_json: string; after_json: string }>("app", "SELECT before_json, after_json FROM camp_audit_log WHERE entity_id = ? AND action = 'registration.phone_change'", [id]);
    expect(log).toHaveLength(1);
  });

  it("refuses a number someone in the camp already registered with, cancelled or not", async () => {
    const { camp, roomTypeId } = await openCamp();
    const takenLocal = nextPhone();
    await register(camp, attendee(roomTypeId, { full_name: "Stephanie Adjoa Boahemaa", phone: takenLocal }));
    const { id } = await register(camp, attendee(roomTypeId, { full_name: "Joana Quansah" }));
    const me = (await getRegistration(id))!;

    texts.length = 0;
    await expect(startPhoneChange(me, camp.name, takenLocal)).rejects.toThrow("already registered for this camp");
    await expect(startPhoneChange(me, camp.name, me.phone)).rejects.toThrow("already your number");
    await expect(startPhoneChange(me, camp.name, "12345")).rejects.toThrow("Ghana mobile number");
    expect(texts).toHaveLength(0);

    // Taken between asking and confirming: still refused, and nothing changes.
    const raceLocal = nextPhone();
    const { token } = await startPhoneChange(me, camp.name, raceLocal);
    const code = codeIn(texts[0].text);
    await register(camp, attendee(roomTypeId, { full_name: "Someone Else", phone: raceLocal }));
    await expect(confirmPhoneChange(me, camp.name, token, code)).rejects.toThrow("already registered for this camp");
    expect((await getRegistration(id))!.phone).toBe(me.phone);
  });
});
