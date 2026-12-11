import { describe, expect, it } from "vitest";
import { post, query } from "@/lib/cf";
import { arrivalCounts, checkIn, findArrivals, undoCheckIn } from "@/lib/camp/checkin";
import { cancelMine, deleteMyDetails, detailsComplete, getPrivateDetails, listHealth, mustGiveDetails, setAnyRoom, updateProfile } from "@/lib/camp/profile";
import { AlreadyRegistered, getRegistration, register } from "@/lib/camp/registrations";
import { listHistory, listPeople, parsePeopleFilters, peopleFacets } from "@/lib/camp/reports";
import { makeToken, readToken } from "@/lib/camp/tokens";
import { deleteView, listViews, saveView } from "@/lib/camp/views";
import { createGroup } from "@/lib/camp/groups";
import { assignGroup, assignPerson, unassign, unassignMany } from "@/lib/camp/assignments";
import { createRoom } from "@/lib/camp/rooms";
import { CampError } from "@/lib/camp/types";
import { getCamp, setAppSwitch, setShirtsOn } from "@/lib/camp/camps";
import { ACTOR, attendee, openCamp, paidUp, paidWithPayment, checkInOpens } from "./helpers";

// Commune v2: what attendees manage themselves, check-in, the People filters,
// History and saved views. Payments and requests are in payments.db.test.ts.

describe("registering", () => {
  it("keeps the T-shirt size and sends a repeat phone to sign in", async () => {
    const { camp, roomTypeId } = await openCamp();
    const input = attendee(roomTypeId, { shirt_size: "3XL" });
    const { id } = await register(camp, input);
    expect((await getRegistration(id))?.shirt_size).toBe("3XL");
    await expect(register(camp, input)).rejects.toBeInstanceOf(AlreadyRegistered);
    await expect(register(camp, attendee(roomTypeId, { shirt_size: "5XL" as "4XL" }))).rejects.toThrow("T-shirt size");
  });
});

describe("profile", () => {
  it("saves details, keeps emergency and health notes out of the registration and the log", async () => {
    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId));
    await updateProfile(`attendee:${id}`, id, {
      full_name: "Ama  Owusu", email: "AMA@x.com", shirt_size: "L", emergency_name: "Grace", emergency_phone: "024 555 0101", health_notes: "Asthma", health_consent: true,
    });
    expect(await getRegistration(id)).toMatchObject({ full_name: "Ama Owusu", email: "ama@x.com", shirt_size: "L" });
    expect(await getPrivateDetails(id)).toMatchObject({ emergency_name: "Grace", emergency_phone: "233245550101", health_notes: "Asthma" });
    expect(await getRegistration(id)).not.toHaveProperty("health_notes");
    const log = await query<{ after_json: string | null }>("app", "SELECT after_json FROM camp_audit_log WHERE entity_id = ? AND action = 'registration.profile'", [id]);
    expect(log).toEqual([{ after_json: null }]);
    await expect(updateProfile(`attendee:${id}`, id, { full_name: "A", email: "x", shirt_size: "", emergency_name: "", emergency_phone: "12", health_notes: "" }))
      .rejects.toThrow(CampError);
  });

  it("can require an emergency contact and a health answer", async () => {
    expect(detailsComplete({ emergency_name: "", emergency_phone: "233245550101", health_notes: "", health_none: 0 })).toBe(false);
    expect(detailsComplete({ emergency_name: "Mum", emergency_phone: "233245550101", health_notes: "", health_none: 1 })).toBe(true);
    const none = { emergency_name: "", emergency_phone: "", health_notes: "", health_none: 0 };
    expect(mustGiveDetails({ details_required: 0, ends_on: "2026-12-20" }, { status: "registered" }, none, "2026-12-07")).toBe(false);
    expect(mustGiveDetails({ details_required: 1, ends_on: "2026-12-20" }, { status: "registered" }, none, "2026-12-20")).toBe(true);
    // Once camp is over nobody is asked again (the details are cleared 30 days on).
    expect(mustGiveDetails({ details_required: 1, ends_on: "2026-12-20" }, { status: "registered" }, none, "2026-12-21")).toBe(false);

    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId));
    await setAppSwitch(ACTOR, camp.id, "details_required", true);
    expect((await getCamp(camp.id))?.details_required).toBe(1);
    const base = { full_name: "Ama Mensah", email: "ama@example.com", shirt_size: "" as const, emergency_name: "", emergency_phone: "", health_notes: "" };
    await expect(updateProfile(`attendee:${id}`, id, base)).rejects.toThrow("emergency");
    await expect(updateProfile(`attendee:${id}`, id, { ...base, emergency_name: "Grace Mensah", emergency_phone: "024 555 0101" })).rejects.toThrow("health");
    await updateProfile(`attendee:${id}`, id, { ...base, emergency_name: "Grace Mensah", emergency_phone: "024 555 0101", health_none: true });
    expect(await getPrivateDetails(id)).toMatchObject({ emergency_name: "Grace Mensah", emergency_phone: "233245550101", health_notes: "", health_none: 1 });
    const health = await listHealth(camp.id);
    expect(health.added.map((r) => r.id)).toContain(id);
    expect(health.missing.map((r) => r.id)).not.toContain(id);
  });

  it("asks for emergency and health at register when the camp requires them", async () => {
    const { camp, roomTypeId } = await openCamp();
    await setAppSwitch(ACTOR, camp.id, "details_required", true);
    const live = (await getCamp(camp.id))!;
    await expect(register(live, attendee(roomTypeId))).rejects.toThrow("emergency");
    const { id } = await register(live, attendee(roomTypeId, { emergency_name: "Kofi Tetteh, father", emergency_phone: "024 555 0101", health_none: true }));
    expect(await getPrivateDetails(id)).toMatchObject({ emergency_name: "Kofi Tetteh, father", emergency_phone: "233245550101", health_none: 1 });
    const health = await listHealth(live.id);
    expect(health.added).toHaveLength(1);
    expect(health.missing).toHaveLength(0);
  });

  it("'any room' only before joining a group", async () => {
    const { camp, roomTypeId } = await openCamp();
    const me = await paidUp(camp, roomTypeId);
    await setAnyRoom(me, true);
    expect((await getRegistration(me.id))?.any_room).toBe(1);
    await setAnyRoom(me, false);
    await createGroup((await getRegistration(me.id))!);
    await expect(setAnyRoom(me, true)).rejects.toThrow("Leave your roommate group");
  });

  it("cancelling without paying asks for no refund; deleting wipes details but keeps the row", async () => {
    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId));
    const me = (await getRegistration(id))!;
    expect(await cancelMine(me, "", false)).toEqual({ refundRequested: false, refundsClosed: false });
    await deleteMyDetails((await getRegistration(id))!);
    const after = (await getRegistration(id))!;
    expect(after).toMatchObject({ full_name: "Deleted", email: "", status: "cancelled" });
    expect(after.phone).toBe(`deleted:${id}`);
    // The phone is free to register again.
    await register(camp, attendee(roomTypeId, { phone: me.phone }));
  });
});

describe("check-in", () => {
  it("signs the pass, checks in once, undoes, and counts", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const me = await paidUp(camp, roomTypeId, { full_name: "Kojo Badu" });
    const token = makeToken("checkin", me.id);
    expect(readToken("checkin", token)).toBe(me.id);
    expect(readToken("pay", token)).toBeNull();
    expect(readToken("checkin", token.replace(/.$/, (c) => (c === "A" ? "B" : "A")))).toBeNull();

    expect((await checkIn(ACTOR, camp.id, me.id)).already).toBe(false);
    expect((await checkIn(ACTOR, camp.id, me.id)).already).toBe(true);
    expect(await arrivalCounts(camp.id)).toMatchObject({ here: 1, expected: 1 });
    expect((await findArrivals(camp.id, "koj"))[0]?.full_name).toBe("Kojo Badu");
    await undoCheckIn(ACTOR, camp.id, me.id);
    expect(await arrivalCounts(camp.id)).toMatchObject({ here: 0, expected: 1 });
    const other = await openCamp();
    await expect(checkIn(ACTOR, other.camp.id, me.id)).rejects.toThrow("isn't for this camp");
  });
});

describe("People filters", () => {
  it("counts each option ignoring its own filter, and sorts by latest payment", async () => {
    const { camp, roomTypeId } = await openCamp();
    const a = await paidWithPayment(camp, roomTypeId, { full_name: "Zed First", fellowship: "Qadash" }, 10000);
    await new Promise((r) => setTimeout(r, 5));
    await paidWithPayment(camp, roomTypeId, { full_name: "Abe Second", fellowship: "Qadash" }, 20000);
    await register(camp, attendee(roomTypeId, { full_name: "Cy Third", fellowship: "Qadash" }));
    const filters = parsePeopleFilters({ status: "outstanding", fellowship: "Qadash" });
    const facets = await peopleFacets(camp.id, filters);
    expect(facets.total).toBe(3);
    expect(facets.status).toMatchObject({ partially_paid: 2, registered: 1, outstanding: 3 });
    expect(facets.fellowship.Qadash).toBe(3);
    expect(facets.outstanding).toBe(60000 * 3 - 30000);

    // Latest first: by last payment, else when they registered (these test payments carry no paid_at).
    expect((await listPeople(camp.id, filters)).map((p) => p.full_name)).toEqual(["Cy Third", "Abe Second", "Zed First"]);
    const later = new Date(Date.now() + 60_000).toISOString();
    await query("app", "UPDATE camp_payments SET paid_at = ? WHERE registration_id = ?", [later, a.id]);
    // The registration keeps its own copy of the latest payment (migration 0018); payments refresh it.
    await query("app", "UPDATE camp_registrations SET last_paid_at = ? WHERE id = ?", [later, a.id]);
    expect((await listPeople(camp.id, filters))[0].full_name).toBe("Zed First");
    expect((await listPeople(camp.id, { ...filters, sort: "name" })).map((p) => p.full_name)).toEqual(["Abe Second", "Cy Third", "Zed First"]);
    expect((await listPeople(camp.id, { ...filters, sort: "outstanding" }))[0].full_name).toBe("Cy Third");
  });
});

describe("assign and undo", () => {
  it("returns who was placed so a placement can be undone", async () => {
    const { camp, roomTypeId } = await openCamp();
    const room = await createRoom(ACTOR, camp.id, { label: "A1", room_type_id: roomTypeId, gender: "female", capacity: 4 });
    const owner = await paidUp(camp, roomTypeId);
    const group = await createGroup(owner);
    await unassign(ACTOR, owner.id);
    const placed = await assignGroup(ACTOR, room, group);
    expect(placed.placed).toEqual([owner.id]);
    await unassignMany(ACTOR, placed.placed);
    const solo = await paidUp(camp, roomTypeId);
    expect((await assignPerson(ACTOR, room, solo.id)).room).toBe("A1");
  });
});

describe("History", () => {
  it("filters by kind and names the person", async () => {
    const { camp, roomTypeId } = await openCamp();
    await checkInOpens(camp.id);
    const me = await paidUp(camp, roomTypeId, { full_name: "Efua Log" });
    await checkIn(ACTOR, camp.id, me.id);
    const people = await listHistory(camp.id, { kind: "people" });
    expect(people.find((e) => e.action === "registration.check_in")?.person).toBe("Efua Log");
    expect(await listHistory(camp.id, { kind: "money" })).toEqual([]);
    expect((await listHistory(camp.id, { who: ACTOR })).every((e) => e.actor === ACTOR)).toBe(true);
  });

  it("does not name someone after they delete their details", async () => {
    const { camp, roomTypeId } = await openCamp();
    const { id } = await register(camp, attendee(roomTypeId, { full_name: "Ama Mensah" }));
    await cancelMine((await getRegistration(id))!, "", true);
    const history = await listHistory(camp.id, { kind: "people" });
    expect(history.find((e) => e.action === "registration.delete_details")).toMatchObject({ person: null });
    expect(history.find((e) => e.action === "registration.cancel")).toMatchObject({ person: null });
  });
});

describe("saved views", () => {
  it("keeps only filter keys, one name per coordinator", async () => {
    const { camp } = await openCamp();
    await saveView(camp.id, ACTOR, "Zion owing", "?fellowship=Zion&status=outstanding&evil=1");
    await saveView(camp.id, ACTOR, "Zion owing", "fellowship=Zion");
    const views = await listViews(camp.id, ACTOR);
    expect(views).toHaveLength(1);
    expect(views[0].query).toBe("fellowship=Zion");
    expect(await listViews(camp.id, "other@test.local")).toEqual([]);
    await deleteView(ACTOR, views[0].id);
    expect(await listViews(camp.id, ACTOR)).toEqual([]);
  });
});

describe("evening summary", () => {
  it("is claimed once per camp per day", async () => {
    await query("app", "INSERT INTO camp_staff (email, role, phone) VALUES ('summary@test.local', 'coordinator', '233240000000') ON CONFLICT DO NOTHING");
    const { camp } = await openCamp();
    // Other test files make camps meanwhile, so only this camp is checked.
    const at = "2031-01-02T19:00:00Z";
    await post("/v1/admin/camp/summary", { at });
    const again = await post<{ sent: Record<string, number> }>("/v1/admin/camp/summary", { at });
    expect(again.sent).not.toHaveProperty(camp.name);
    const rows = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_daily_summaries WHERE day = '2031-01-02' AND camp_id = ?", [camp.id]);
    expect(rows[0].n).toBe(1);
  });
});


describe("camp T-shirts switch", () => {
  it("is on by default and can be turned off, with the change in the history", async () => {
    const { camp } = await openCamp();
    expect((await getCamp(camp.id))?.shirts_on).toBe(1);
    await setShirtsOn(ACTOR, camp.id, false);
    expect((await getCamp(camp.id))?.shirts_on).toBe(0);
    const [row] = await query<{ action: string }>("app", "SELECT action FROM camp_audit_log WHERE entity_id = ? AND action = 'camp.shirts'", [camp.id]);
    expect(row?.action).toBe("camp.shirts");
  });
});

describe("removing yourself completely", () => {
  it("keeps the reason they gave in the history", async () => {
    const { camp, roomTypeId } = await openCamp();
    const me = (await getRegistration((await register(camp, attendee(roomTypeId))).id))!;
    await deleteMyDetails(me, "I registered by mistake");
    const [row] = await query<{ after_json: string }>("app", "SELECT after_json FROM camp_audit_log WHERE entity_id = ? AND action = 'registration.delete_details'", [me.id]);
    expect(JSON.parse(row.after_json)).toEqual({ reason: "I registered by mistake" });
    expect((await getRegistration(me.id))?.full_name).toBe("Deleted");
  });
});
