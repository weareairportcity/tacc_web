import { describe, expect, it } from "vitest";
import { batch, post, query } from "@/lib/cf";
import { createCamp } from "@/lib/camp/camps";
import { accessStatements, listLogs, listPresence, presenceStatements } from "@/lib/camp/logs";
import { getPrivateDetails, updateProfile } from "@/lib/camp/profile";
import { register } from "@/lib/camp/registrations";
import { TEST_WORKER_URL } from "../setup/constants";
import { ACTOR, attendee, openCamp } from "./helpers";

// The sign-in log, who's online, and the consent an under-18's guardian
// and anyone writing health notes give (migration 0020, tacc_stats).

const where = { place: "Accra, GH", device: "Android 15 · Chrome" };

describe("sign-in log", () => {
  it("shows sign-ins next to changes, newest first, and filters them", async () => {
    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId));
    await batch("app", accessStatements({ actor: `attendee:${id}`, role: "attendee", event: "sign_in", campId: camp.id }, where));
    await batch("app", accessStatements({ actor: "visitor", role: "visitor", event: "sign_in_failed", campId: camp.id, ok: false }, where));

    const all = await listLogs({ camp: camp.id });
    // The two sign-in entries are the newest; then the camp's changes, newest first.
    expect(all.entries.slice(0, 2).map((e) => e.kind)).toEqual(["access", "access"]);
    expect(all.entries.slice(2).map((e) => e.event)).toEqual(["registration.create", "room_type.create", "camp.create"]);
    const signIn = all.entries.find((e) => e.event === "sign_in")!;
    expect(signIn).toMatchObject({ person: "Ama Mensah", place: "Accra, GH", device: "Android 15 · Chrome", ok: 1, camp_name: camp.name });
    expect(all.entries.find((e) => e.event === "sign_in_failed")!.ok).toBe(0);

    expect((await listLogs({ camp: camp.id, kind: "sign-ins" })).entries.every((e) => e.kind === "access")).toBe(true);
    expect((await listLogs({ camp: camp.id, kind: "changes" })).entries.every((e) => e.kind === "change")).toBe(true);
    expect((await listLogs({ camp: camp.id, role: "visitor" })).entries.map((e) => e.event)).toEqual(["sign_in_failed"]);
    expect((await listLogs({ camp: camp.id, who: `attendee:${id}` })).entries.map((e) => e.event)).toEqual(["sign_in", "registration.create"]);
  });

  it("pages through older entries without skipping any", async () => {
    const { camp } = await openCamp();
    const stamps = Array.from({ length: 130 }, (_, i) => new Date(Date.UTC(2026, 9, 1, 0, 0, i)).toISOString());
    await batch(
      "app",
      stamps.map((at) => ({
        sql: "INSERT INTO camp_access_log (created_at, actor, role, event, camp_id) VALUES (?, 'visitor', 'visitor', 'lost_code', ?)",
        params: [at, camp.id],
      })),
    );
    const seen = new Set<string>();
    let before: string | undefined;
    for (let page = 0; page < 10; page++) {
      const { entries, next } = await listLogs({ camp: camp.id, kind: "sign-ins", before });
      for (const e of entries) seen.add(e.key);
      if (!next) break;
      before = next;
    }
    expect(seen.size).toBe(130);
  });
});

describe("who's online", () => {
  it("keeps one row per person, with when they signed in and out", async () => {
    const actor = `test-${crypto.randomUUID()}@example.com`;
    await batch("app", accessStatements({ actor, role: "coordinator", event: "sign_in" }, where));
    const first = (await listPresence()).find((p) => p.actor === actor)!;
    expect(first.signed_in_at).toBeTruthy();
    await batch("app", presenceStatements(actor, "coordinator", null, { place: "Kumasi, GH", device: "macOS · Safari" }));
    await batch("app", presenceStatements(actor, "coordinator", null, { place: "Kumasi, GH", device: "macOS · Safari" }));
    const rows = (await listPresence()).filter((p) => p.actor === actor);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ place: "Kumasi, GH", signed_in_at: first.signed_in_at });
    // Came today, once however often the tab says so.
    expect((await query("app", "SELECT * FROM camp_active_days WHERE actor = ?", [actor])).length).toBe(1);

    await batch("app", accessStatements({ actor, role: "coordinator", event: "sign_out" }, where));
    expect((await listPresence()).find((p) => p.actor === actor)!.signed_in_at).toBeNull();
  });
});

describe("visit counting, switched off", () => {
  it("keeps nothing from a page that still sends, and still deletes what's old", async () => {
    const count = async () => (await query<{ n: number }>("stats", "SELECT count(*) AS n FROM visits"))[0].n;
    const before = await count();
    expect((await fetch(`${TEST_WORKER_URL}/v1/c/v`, { method: "POST", headers: { "Content-Type": "text/plain" }, body: "{}" })).status).toBe(204);
    expect(await count()).toBe(before);

    await query("app", "INSERT OR IGNORE INTO camp_active_days (day, actor, role) VALUES ('2026-01-10', 'attendee:old', 'attendee')");
    await post("/v1/admin/stats/hourly", { now: "2026-06-01T05:00:00Z" });
    expect((await query("app", "SELECT * FROM camp_active_days WHERE actor = 'attendee:old'")).length).toBe(0);
  });
});

describe("consent", () => {
  it("needs a guardian's name, phone and agreement for an under-18", async () => {
    const { camp, roomTypeId } = await openCamp();
    await expect(register(camp, attendee(roomTypeId, { is_minor: true }))).rejects.toThrow(/guardian's name.*guardian's phone.*agrees/);
    const { id } = await register(camp, attendee(roomTypeId, { is_minor: true, guardian_name: "Efua Mensah", guardian_phone: "024 555 0101", guardian_consent: true }));
    expect(await getPrivateDetails(id)).toMatchObject({ is_minor: 1, guardian_name: "Efua Mensah", guardian_phone: "233245550101" });
    const [row] = await query<{ guardian_consent_at: string | null }>("app", "SELECT guardian_consent_at FROM camp_registrations WHERE id = ?", [id]);
    expect(row.guardian_consent_at).toBeTruthy();
    // Over 18: nothing about a guardian is kept, whatever was typed.
    const adult = await register(camp, attendee(roomTypeId, { is_minor: false, guardian_name: "Someone" }));
    expect(await getPrivateDetails(adult.id)).toMatchObject({ is_minor: 0, guardian_name: "" });
  });

  it("asks an attendee to agree before keeping health notes, once", async () => {
    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId));
    const me = { full_name: "Ama Mensah", email: "ama@example.com", shirt_size: "" as const, emergency_name: "", emergency_phone: "", health_notes: "Asthma" };
    await expect(updateProfile(`attendee:${id}`, id, me)).rejects.toThrow(/agree/);
    await updateProfile(`attendee:${id}`, id, { ...me, health_consent: true });
    const agreed = (await getPrivateDetails(id)).health_consent_at;
    expect(agreed).toBeTruthy();
    // Not asked again, and the first agreement's date stays.
    await updateProfile(`attendee:${id}`, id, { ...me, health_notes: "Asthma, inhaler" });
    expect((await getPrivateDetails(id)).health_consent_at).toBe(agreed);
    // Removing the notes takes the agreement back.
    await updateProfile(`attendee:${id}`, id, { ...me, health_notes: "" });
    expect((await getPrivateDetails(id)).health_consent_at).toBeNull();
    // A coordinator noting what they were told doesn't need the tick.
    await updateProfile(ACTOR, id, { ...me, health_notes: "Told us: asthma" });
    expect((await getPrivateDetails(id)).health_notes).toBe("Told us: asthma");
  });
});

describe("addresses", () => {
  it("never gives a camp the address of one of Commune's own pages", async () => {
    const id = await createCamp(ACTOR, {
      name: "Privacy",
      venue: "x",
      starts_on: "2027-01-10",
      ends_on: "2027-01-12",
      registration_opens_on: "2026-11-01",
      registration_closes_on: "2027-01-01",
      payment_due_on: "2027-01-05",
      roommate_deadline_on: "2027-01-06",
      fee_bps: 195,
      status: "draft",
    });
    const [row] = await query<{ slug: string }>("app", "SELECT slug FROM camps WHERE id = ?", [id]);
    expect(row.slug).not.toBe("privacy");
  });
});
