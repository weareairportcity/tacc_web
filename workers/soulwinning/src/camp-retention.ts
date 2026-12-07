/** The part of the Worker's env this needs (D1's APP_DB), so the app's tests can run it too. */
type Statement = { all<T>(): Promise<{ results: T[] }>; run(): Promise<unknown> };
export type RetentionEnv = { APP_DB: { prepare(sql: string): { bind(...values: unknown[]): Statement } } };

/**
 * Health notes and emergency contacts are only kept for camp (Data Protection
 * Act, 2012: kept no longer than needed). HEALTH_KEEP_DAYS after a camp ends,
 * each person's health notes, "no health conditions", the time they agreed to
 * keeping them, and their emergency contact are cleared. One History line per
 * camp says how many. Runs once a day from the hourly cron. Nothing else about
 * the person changes; payments and rooms stay.
 */
export const HEALTH_KEEP_DAYS = 30;

/** Someone in a camp that still has any of it. */
const HOLDS = "(health_notes <> '' OR health_none = 1 OR health_consent_at IS NOT NULL OR emergency_name <> '' OR emergency_phone <> '')";

/** Camps that ended before ?1 (YYYY-MM-DD) and still hold health or emergency details. */
export const DUE_CAMPS_SQL = `SELECT c.id FROM camps c WHERE c.ends_on < ?1
  AND EXISTS (SELECT 1 FROM camp_registrations r WHERE r.camp_id = c.id AND ${HOLDS.replace(/\b(health_|emergency_)/g, "r.$1")})`;

export const COUNT_SQL = `SELECT COUNT(*) AS n FROM camp_registrations WHERE camp_id = ?1 AND ${HOLDS}`;

export const CLEAR_SQL = `UPDATE camp_registrations
  SET health_notes = '', health_none = 0, health_consent_at = NULL, emergency_name = '', emergency_phone = ''
  WHERE camp_id = ?1 AND ${HOLDS}`;

export const AUDIT_SQL = `INSERT INTO camp_audit_log (camp_id, actor, action, entity, entity_id, after_json)
  SELECT ?1, 'system', 'health.cleared', 'camp', ?1, json_object('people', CAST(?2 AS INTEGER), 'days_after_camp', CAST(?3 AS INTEGER)) WHERE ?2 > 0`;

/** The last camp end date that's now due: today minus HEALTH_KEEP_DAYS. */
export function dueBefore(now: Date) {
  return new Date(now.getTime() - HEALTH_KEEP_DAYS * 86_400_000).toISOString().slice(0, 10);
}

export async function clearHealthAfterCamp(env: RetentionEnv, now = new Date()) {
  const camps = await env.APP_DB.prepare(DUE_CAMPS_SQL).bind(dueBefore(now)).all<{ id: string }>();
  const cleared: Record<string, number> = {};
  for (const { id } of camps.results) {
    const [count] = (await env.APP_DB.prepare(COUNT_SQL).bind(id).all<{ n: number }>()).results;
    const n = count?.n ?? 0;
    await env.APP_DB.prepare(CLEAR_SQL).bind(id).run();
    await env.APP_DB.prepare(AUDIT_SQL).bind(id, n, HEALTH_KEEP_DAYS).run();
    cleared[id] = n;
  }
  return cleared;
}
