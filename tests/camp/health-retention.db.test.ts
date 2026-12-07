import { describe, expect, it } from "vitest";
import { query } from "@/lib/cf";
import { register } from "@/lib/camp/registrations";
import { clearHealthAfterCamp, HEALTH_KEEP_DAYS, type RetentionEnv } from "../../workers/soulwinning/src/camp-retention";
import { attendee, openCamp } from "./helpers";

// The Worker's D1, played by the app's query helper (the same database the other tests use).
const env = {
  APP_DB: {
    prepare: (sql: string) => ({
      bind: (...params: unknown[]) => ({
        all: async () => ({ results: await query("app", sql, params) }),
        run: async () => ({ results: await query("app", sql, params), meta: {} }),
      }),
    }),
  },
} as RetentionEnv;

const day = (d: string, n: number) => new Date(Date.parse(`${d}T00:00:00Z`) + n * 86_400_000);
const details = (id: string) =>
  query<{ health_notes: string; health_none: number; health_consent_at: string | null; emergency_name: string; emergency_phone: string; full_name: string }>(
    "app",
    "SELECT health_notes, health_none, health_consent_at, emergency_name, emergency_phone, full_name FROM camp_registrations WHERE id = ?",
    [id],
  ).then((r) => r[0]);

describe("health notes after camp", () => {
  it(`are cleared ${HEALTH_KEEP_DAYS} days after the camp ends, with one line in History, and nothing else changes`, async () => {
    const { camp, roomTypeId } = await openCamp();
    const ama = await register(camp, attendee(roomTypeId, { full_name: "Ama Health" }));
    const kofi = await register(camp, attendee(roomTypeId, { full_name: "Kofi None" }));
    await query(
      "app",
      `UPDATE camp_registrations SET health_notes = 'Asthma, inhaler', health_consent_at = '2026-11-01T00:00:00Z', emergency_name = 'Mum', emergency_phone = '233245550101' WHERE id = ?`,
      [ama.id],
    );
    await query("app", "UPDATE camp_registrations SET health_none = 1, emergency_name = 'Dad', emergency_phone = '233245550102' WHERE id = ?", [kofi.id]);

    // The day before it's due: kept.
    expect((await clearHealthAfterCamp(env, day(camp.ends_on, HEALTH_KEEP_DAYS)))[camp.id]).toBeUndefined();
    expect((await details(ama.id)).health_notes).toBe("Asthma, inhaler");

    // Due: cleared, the rest of the registration untouched.
    expect((await clearHealthAfterCamp(env, day(camp.ends_on, HEALTH_KEEP_DAYS + 1)))[camp.id]).toBe(2);
    for (const [p, name] of [
      [ama, "Ama Health"],
      [kofi, "Kofi None"],
    ] as const) {
      expect(await details(p.id)).toEqual({ health_notes: "", health_none: 0, health_consent_at: null, emergency_name: "", emergency_phone: "", full_name: name });
    }
    const log = await query<{ actor: string; after_json: string }>("app", "SELECT actor, after_json FROM camp_audit_log WHERE camp_id = ? AND action = 'health.cleared'", [camp.id]);
    expect(log).toEqual([{ actor: "system", after_json: JSON.stringify({ people: 2, days_after_camp: HEALTH_KEEP_DAYS }) }]);

    // Nothing left: the camp isn't looked at again, and no second History line.
    expect((await clearHealthAfterCamp(env, day(camp.ends_on, HEALTH_KEEP_DAYS + 2)))[camp.id]).toBeUndefined();
    expect(await query("app", "SELECT 1 FROM camp_audit_log WHERE camp_id = ? AND action = 'health.cleared'", [camp.id])).toHaveLength(1);
  });
});
