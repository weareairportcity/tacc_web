import { sendSms } from "./sms";
import type { AppEnv } from "./util";
import { LIMITS, overLimit, periodStart, type Metric, type Month } from "./usage-limits";

/**
 * Usage watchdog. The hourly cron reads this billing month's usage from
 * Cloudflare's GraphQL Analytics API and texts the admin phone when any
 * service Commune uses passes 60%, and again at 90%, of what the Workers Paid
 * plan (and R2's free allowance) includes. Going over is billed, not blocked.
 * Supabase's egress overrun went unnoticed until the project was restricted;
 * this is so that can't recur quietly here.
 *
 * Needs CF_ANALYTICS_TOKEN (an API token with Account Analytics: Read) and
 * ALERT_PHONE. Without them it does nothing.
 */

const ACCOUNT_ID = "6e70b4f40ddf212a330df4b52379fbe9";
/** Today's counts, which the stats job watches. */
export type Usage = { day: string; worker_requests: number; d1_rows_read: number; d1_rows_written: number };

type UsageEnv = AppEnv & { CF_ANALYTICS_TOKEN?: string; ALERT_PHONE?: string };

// R2 charges writes and listings ("class A") apart from reads; deleting is free.
const R2_WRITES = /^(Put|List|Copy|CompleteMultipart|CreateMultipart|UploadPart)/;
const R2_FREE = /^(Delete|AbortMultipart)/;

async function graphql(token: string, query: string, variables: Record<string, string>) {
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${token}` },
    body: JSON.stringify({ query, variables: { account: ACCOUNT_ID, ...variables } }),
  });
  const body = (await res.json()) as { data?: { viewer?: { accounts?: Record<string, Row[]>[] } }; errors?: { message: string }[] };
  if (!res.ok || body.errors?.length) {
    throw new Error(`analytics: ${body.errors?.map((e) => e.message).join("; ") ?? res.status}`);
  }
  return body.data?.viewer?.accounts?.[0] ?? {};
}

type Row = { sum?: Record<string, number>; max?: Record<string, number>; dimensions?: Record<string, string> };
const total = (rows: Row[] | undefined, pick: (r: Row) => number | undefined) => (rows ?? []).reduce((n, r) => n + (pick(r) || 0), 0);

export async function readMonth(env: UsageEnv, now = new Date()): Promise<Month | null> {
  if (!env.CF_ANALYTICS_TOKEN) return null;
  const since = periodStart(now);
  const today = now.toISOString().slice(0, 10);
  const a = await graphql(
    env.CF_ANALYTICS_TOKEN,
    `query ($account: String!, $since: Date!, $start: Time!, $end: Time!, $recent: Date!) {
      viewer { accounts(filter: { accountTag: $account }) {
        workers: workersInvocationsAdaptive(limit: 1000, filter: { datetime_geq: $start, datetime_leq: $end }) { sum { requests cpuTimeUs } }
        d1: d1AnalyticsAdaptiveGroups(limit: 1000, filter: { date_geq: $since }) { sum { rowsRead rowsWritten } }
        d1Size: d1StorageAdaptiveGroups(limit: 1000, filter: { date_geq: $recent }) { max { databaseSizeBytes } dimensions { databaseId } }
        r2Size: r2StorageAdaptiveGroups(limit: 1000, filter: { date_geq: $recent }) { max { payloadSize metadataSize } dimensions { bucketName } }
        r2Ops: r2OperationsAdaptiveGroups(limit: 1000, filter: { date_geq: $since }) { sum { requests } dimensions { actionType } }
      } }
    }`,
    { since, start: `${since}T00:00:00Z`, end: now.toISOString(), recent: new Date(Date.parse(`${today}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10) },
  );
  const ops = (writes: boolean) =>
    total(a.r2Ops, (r) => {
      const action = r.dimensions?.actionType ?? "";
      return !R2_FREE.test(action) && R2_WRITES.test(action) === writes ? r.sum?.requests : 0;
    });
  return {
    worker_requests: total(a.workers, (r) => r.sum?.requests),
    worker_cpu_ms: Math.round(total(a.workers, (r) => r.sum?.cpuTimeUs) / 1000),
    d1_rows_read: total(a.d1, (r) => r.sum?.rowsRead),
    d1_rows_written: total(a.d1, (r) => r.sum?.rowsWritten),
    d1_storage_bytes: total(a.d1Size, (r) => r.max?.databaseSizeBytes),
    r2_storage_bytes: total(a.r2Size, (r) => (r.max?.payloadSize ?? 0) + (r.max?.metadataSize ?? 0)),
    r2_writes: ops(true),
    r2_reads: ops(false),
  };
}

export async function readUsage(env: UsageEnv, now = new Date()): Promise<Usage | null> {
  if (!env.CF_ANALYTICS_TOKEN) return null;
  const day = now.toISOString().slice(0, 10);
  const query = `query ($account: String!, $start: Time!, $end: Time!, $day: Date!) {
    viewer {
      accounts(filter: { accountTag: $account }) {
        workersInvocationsAdaptive(limit: 100, filter: { datetime_geq: $start, datetime_leq: $end }) {
          sum { requests }
        }
        d1AnalyticsAdaptiveGroups(limit: 100, filter: { date_geq: $day, date_leq: $day }) {
          sum { rowsRead rowsWritten }
        }
      }
    }
  }`;
  const res = await fetch("https://api.cloudflare.com/client/v4/graphql", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${env.CF_ANALYTICS_TOKEN}` },
    body: JSON.stringify({
      query,
      variables: { account: ACCOUNT_ID, start: `${day}T00:00:00Z`, end: now.toISOString(), day },
    }),
  });
  const body = (await res.json()) as {
    data?: {
      viewer?: {
        accounts?: {
          workersInvocationsAdaptive?: { sum: { requests: number } }[];
          d1AnalyticsAdaptiveGroups?: { sum: { rowsRead: number; rowsWritten: number } }[];
        }[];
      };
    };
    errors?: { message: string }[];
  };
  if (!res.ok || body.errors?.length) {
    throw new Error(`analytics: ${body.errors?.map((e) => e.message).join("; ") ?? res.status}`);
  }
  const account = body.data?.viewer?.accounts?.[0];
  const sum = <T,>(rows: T[] | undefined, pick: (r: T) => number) =>
    (rows ?? []).reduce((n, r) => n + (pick(r) || 0), 0);
  return {
    day,
    worker_requests: sum(account?.workersInvocationsAdaptive, (r) => r.sum.requests),
    d1_rows_read: sum(account?.d1AnalyticsAdaptiveGroups, (r) => r.sum.rowsRead),
    d1_rows_written: sum(account?.d1AnalyticsAdaptiveGroups, (r) => r.sum.rowsWritten),
  };
}

/** Reads usage and texts ALERT_PHONE for anything newly past a warning level. */
export async function checkUsage(env: UsageEnv, opts: { notify?: boolean } = {}) {
  const now = new Date();
  const [usage, month] = await Promise.all([readUsage(env, now), readMonth(env, now)]);
  if (!usage || !month) return { skipped: "CF_ANALYTICS_TOKEN not set" };

  const since = periodStart(now);
  const report = (Object.keys(LIMITS) as Metric[]).map((metric) => ({
    metric,
    value: month[metric],
    limit: LIMITS[metric].limit,
    percent: Math.round((month[metric] / LIMITS[metric].limit) * 1000) / 10,
  }));
  const alerted: string[] = [];

  if (opts.notify !== false && env.ALERT_PHONE) {
    for (const { metric, level } of overLimit(month)) {
      // Insert first: if it's already there, this level has warned this month.
      const inserted = await env.DB.prepare("INSERT OR IGNORE INTO usage_alerts (day, metric, value) VALUES (?, ?, ?)")
        .bind(since, `${metric}@${level * 100}`, month[metric])
        .run();
      if (!inserted.meta.changes) continue;
      const r = report.find((x) => x.metric === metric)!;
      const message =
        `TACC alert: Cloudflare ${LIMITS[metric].label} at ${r.percent}% of this month's included amount ` +
        `(${r.value.toLocaleString("en-GB")} of ${r.limit.toLocaleString("en-GB")}). ` +
        `Past 100% it keeps working but costs extra.`;
      if (await sendSms(env, env.ALERT_PHONE, message)) alerted.push(metric);
    }
  }
  return { day: usage.day, since, report, alerted, usage };
}
