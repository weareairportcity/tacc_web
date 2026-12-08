// What the plan includes, and when to warn. No imports, so the tests can read it.
const WARN_AT = [0.9, 0.6];
// The day of the month the billing month starts: Workers Paid was bought on 8 December 2026.
const BILLING_DAY = 8;

// Included each month (storage: held at any one time).
export const LIMITS = {
  worker_requests: { limit: 10_000_000, label: "service requests" },
  worker_cpu_ms: { limit: 30_000_000, label: "processing time (ms)" },
  d1_rows_read: { limit: 25_000_000_000, label: "database rows read" },
  d1_rows_written: { limit: 50_000_000, label: "database rows written" },
  d1_storage_bytes: { limit: 5_000_000_000, label: "database storage (bytes)" },
  r2_storage_bytes: { limit: 10_000_000_000, label: "file storage (bytes)" },
  r2_writes: { limit: 1_000_000, label: "file uploads and listings" },
  r2_reads: { limit: 10_000_000, label: "file downloads" },
} as const;

export type Metric = keyof typeof LIMITS;
export type Month = Record<Metric, number>;
export function periodStart(now: Date) {
  const month = now.getUTCDate() >= BILLING_DAY ? now.getUTCMonth() : now.getUTCMonth() - 1;
  return new Date(Date.UTC(now.getUTCFullYear(), month, BILLING_DAY)).toISOString().slice(0, 10);
}

/** The highest warning level each service has reached. */
export function overLimit(month: Month) {
  return (Object.keys(LIMITS) as Metric[]).flatMap((metric) => {
    const level = WARN_AT.find((w) => month[metric] >= LIMITS[metric].limit * w);
    return level ? [{ metric, level }] : [];
  });
}
