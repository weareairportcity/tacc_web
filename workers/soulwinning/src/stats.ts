import type { AppEnv } from "./util";

/**
 * Visit counting is switched off (8 Dec 2026): pages send nothing and nothing
 * new is kept. What's left is the daily tidy-up, which deletes what's older
 * than 90 days: old visits and errors, the sign-in log and who was online.
 */

export const KEEP_DAYS = 90;

const addDays = (day: string, n: number) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Deletes what's older than KEEP_DAYS: visits, errors, the sign-in log and active days. A
 * deleted row counts as a written one, so at most `cap` of each per run.
 */
export async function prune(env: AppEnv, now = new Date(), cap = 1000) {
  const cutoff = addDays(now.toISOString().slice(0, 10), -KEEP_DAYS);
  const run = (db: D1Database, sql: string) => db.prepare(sql).bind(cutoff, cap).run().then((r) => r.meta.changes ?? 0);
  return {
    visits: await run(env.STATS_DB, "DELETE FROM visits WHERE id IN (SELECT id FROM visits WHERE day < ? LIMIT ?)"),
    errors: await run(env.STATS_DB, "DELETE FROM errors WHERE id IN (SELECT id FROM errors WHERE day < ? LIMIT ?)"),
    access: await run(env.APP_DB, "DELETE FROM camp_access_log WHERE id IN (SELECT id FROM camp_access_log WHERE created_at < ? LIMIT ?)"),
    active: await run(env.APP_DB, "DELETE FROM camp_active_days WHERE (day, actor) IN (SELECT day, actor FROM camp_active_days WHERE day < ? LIMIT ?)"),
    presence: await run(env.APP_DB, "DELETE FROM camp_presence WHERE actor IN (SELECT actor FROM camp_presence WHERE last_seen < ? LIMIT ?)"),
  };
}

/** The hourly job. */
export async function statsHourly(env: AppEnv, now = new Date()) {
  return { pruned: await prune(env, now) };
}
