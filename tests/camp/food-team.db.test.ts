import { beforeEach, describe, expect, it, vi } from "vitest";

// The leader cookie without a browser: next/headers' jar replaced by a Map.
const jar = new Map<string, string>();
vi.mock("next/headers", () => ({
  cookies: async () => ({
    get: (name: string) => (jar.has(name) ? { name, value: jar.get(name)! } : undefined),
    set: (name: string, value: string) => void jar.set(name, value),
    delete: (opts: { name: string } | string) => void jar.delete(typeof opts === "string" ? opts : opts.name),
  }),
  headers: async () => new Headers(),
}));

const { query } = await import("@/lib/cf");
const { FOOD_SLOTS, currentLeader, leaderName, newLeaderCode, setFoodName, signInLeader } = await import("@/lib/camp/leaders");
const { markScan, undoScan } = await import("@/lib/camp/checkin");
const { scopeFor } = await import("@/lib/camp/reports");
const { assertRole } = await import("@/lib/camp/roles");
const { teamOwner } = await import("@/lib/camp/team-app");
const { createRooms } = await import("@/lib/camp/rooms");
const { CampError } = await import("@/lib/camp/types");
const { ACTOR, checkInOpens, openCamp, paidUp } = await import("./helpers");

beforeEach(() => jar.clear());

describe("the food team", () => {
  it("has eight codes; whoever types one gives their name, and their food scans carry it", async () => {
    expect(FOOD_SLOTS).toEqual(["Food team 1", "Food team 2", "Food team 3", "Food team 4", "Food team 5", "Food team 6", "Food team 7", "Food team 8"]);
    await expect(newLeaderCode(ACTOR, "food", "Food team 9")).rejects.toThrow(CampError);
    const { code, id } = await newLeaderCode(ACTOR, "food", "Food team 3");

    // Signed in: asked their name, nothing given yet.
    expect(await signInLeader(code)).toEqual({ kind: "food", value: "Food team 3", holder: null });
    let me = (await currentLeader())!;
    expect(me).toMatchObject({ role: "food", email: "leader:food:Food team 3", codeId: id });
    expect(leaderName(me.email)).toBe("Food team 3");
    await expect(setFoodName(" ")).rejects.toThrow("Type your name.");
    expect(await setFoodName("Abena  Owusu")).toBe("Abena Owusu");
    me = (await currentLeader())!;
    expect(me.email).toBe("leader:food:Abena Owusu");
    expect(leaderName(me.email)).toBe("Abena Owusu (food team)");
    // Next time the code is typed, the name is offered.
    expect(await signInLeader(code)).toMatchObject({ holder: "Abena Owusu" });

    // Its own role: Food only, nothing of the leaders', coordinators' or distributors'.
    for (const role of ["leader", "coordinator", "keys", "medical", "admin"] as const) expect(() => assertRole(me, [role])).toThrow(CampError);
    expect(scopeFor(me)).toEqual({ kind: "all" });
    expect(teamOwner(me)).toBe(`leader:${id}`);

    // Their scan feeds anyone, checks nobody in, and says who to send them to; the history says who scanned.
    const { camp, roomTypeId } = await openCamp();
    await createRooms(ACTOR, camp.id, [{ room_type_id: roomTypeId, label: "D2-470", gender: "female", capacity: 4 }]);
    await checkInOpens(camp.id);
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Fed" });
    const r = await markScan(me.email, camp.id, ama.id, "food", scopeFor(me), null, teamOwner(me));
    expect(r).toMatchObject({ already: false, checkedIn: false });
    expect(r.warning).toBe("Ama hasn't checked in yet. Send them to the key distributors to check in.");
    expect(r.person.checked_in_at).toBeNull();
    expect(r.person.fed_by).toBe("leader:food:Abena Owusu");
    const log = await query<{ action: string; actor: string }>("app", "SELECT action, actor FROM camp_audit_log WHERE entity_id = ? AND action = 'registration.meal'", [ama.id]);
    expect(log).toEqual([{ action: "registration.meal", actor: "leader:food:Abena Owusu" }]);

    // Only their own scans can be taken back by them.
    const other = await paidUp(camp, roomTypeId, { full_name: "Esi Other" });
    await markScan(ACTOR, camp.id, other.id, "food");
    await expect(undoScan(me.email, camp.id, other.id, "food", scopeFor(me), null, false)).rejects.toThrow("Only whoever scanned it");
    await undoScan(me.email, camp.id, ama.id, "food", scopeFor(me), null, false);
  });
});
