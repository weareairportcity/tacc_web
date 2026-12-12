import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { AlertTriangle, ChevronRight, Receipt } from "lucide-react";
import { getCamp, ID } from "@/lib/camp/camps";
import { actorName } from "@/lib/camp/history-words";
import { formatCedis } from "@/lib/camp/money";
import { listFlaggedPayments } from "@/lib/camp/registrations";
import { getDashboard, listBulkPayments } from "@/lib/camp/reports";
import { formatDate, headlineClass } from "@/components/camp/ui";
import { NoAccess, pageStaff } from "../../access";
import { PersonLink } from "@/components/camp/shell/PersonOnThisPage";
import { REOPENED, listPaidSinceReopening, type ReopenedRow } from "@/lib/camp/reopened";

export const metadata: Metadata = { title: "Money" };

const FLAG_WORDS: Record<string, string> = {
  amount_mismatch: "paid the wrong amount",
  over_balance: "paid after their balance was covered",
  paystack_unchecked: "started a Paystack payment before the switch: check Paystack's dashboard",
};

/** Money: the totals, what needs a look, and what coordinators paid for people. Receipts has its own page, under Money in the sidebar. */
export default async function MoneyPage({ params }: { params: Promise<{ campId: string }> }) {
  const staff = await pageStaff("coordinator");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const camp = await getCamp(campId);
  if (!camp) notFound();

  const [d, flagged, bulks, reopened] = await Promise.all([
    getDashboard(camp.id),
    listFlaggedPayments(camp.id),
    listBulkPayments(camp.id),
    listPaidSinceReopening(camp.id),
  ]);
  const base = `/admin/camp/${camp.id}`;
  const cedis = (p: number) => formatCedis(p).replace(/\.00$/, "");

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className={`${headlineClass} text-[34px]`}>Money</h1>
        <span className="flex flex-wrap gap-2">
          <Link prefetch={false} href={`${base}/money/receipts`} className="cm-press inline-flex h-10 items-center gap-2 rounded-full border border-stone-border bg-white px-4 text-sm font-medium">
            <Receipt className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> Receipts
          </Link>
          <a href={`${base}/registrations/export`} className="cm-press inline-flex h-10 items-center rounded-full border border-stone-border bg-white px-4 text-sm font-medium">
            Download people
          </a>
        </span>
      </header>

      <section aria-label="Totals" className="grid grid-cols-3 gap-3">
        <MoneyFigure label="Collected" value={cedis(d.money.collected)} />
        <MoneyFigure label="Expected" value={cedis(d.money.expected)} />
        <Link prefetch={false} href={`${base}/people?status=outstanding`} className="cm-press flex flex-col gap-1.5 rounded-[10px] border border-stone-border bg-white p-4 shadow-seline-card">
          <span className="text-[13px] text-warm-gray">Outstanding</span>
          <span className="font-display text-[28px] leading-none tracking-[-0.024em] tabular-nums sm:text-[32px]">{cedis(d.money.outstanding)}</span>
        </Link>
      </section>

      <Reopened rows={reopened} />

      {flagged.length > 0 && (
        <Section title={`To look at · ${flagged.length}`}>
          {flagged.map((p) => (
            <li key={p.id} className="border-t border-stone-border first:border-t-0">
              <PersonLink id={p.registration_id} className="cm-row flex min-h-[52px] items-center gap-3 px-4 py-2.5 text-sm">
                <AlertTriangle className="h-[18px] w-[18px] flex-none" strokeWidth={1.6} aria-hidden="true" />
                <span className="flex-1">
                  <strong className="font-medium">{p.full_name}</strong> {FLAG_WORDS[p.flag ?? ""] ?? p.flag} · {formatCedis(p.charged_pesewas)}
                </span>
                <ChevronRight className="h-4 w-4 text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
              </PersonLink>
            </li>
          ))}
        </Section>
      )}

      <Section title="Paid by coordinators and leaders">
        {bulks.length === 0 && <li className="px-4 py-3.5 text-sm text-warm-gray">None yet. Select people on People, then Pay for them.</li>}
        {bulks.map((b) => (
          <li key={b.id} className="border-t border-stone-border first:border-t-0">
            <Link prefetch={false} href={`/admin/camp/${camp.id}/money/paid?reference=${encodeURIComponent(b.reference)}&from=money`} className="cm-row flex flex-wrap items-center gap-x-4 gap-y-1 px-4 py-3 text-sm">
            <span className="w-28 text-warm-gray">{formatDate((b.paid_at ?? b.created_at).slice(0, 10))}</span>
            <span className="min-w-0 flex-1">
              <strong className="font-medium">{actorName(b.paid_by, null)}</strong> for {b.count} {b.count === 1 ? "person" : "people"}
              {b.note && <span className="text-warm-gray"> · {b.note}</span>}
              <span className="block truncate text-[13px] text-warm-gray">{b.people}</span>
            </span>
            <span className="tabular-nums">
              {formatCedis(b.charged_pesewas)}
              {b.status === "pending" && <span className="text-warm-gray"> · processing</span>}
            </span>
            <ChevronRight className="h-4 w-4 text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
            </Link>
          </li>
        ))}
      </Section>

    </div>
  );
}

/** TEMPORARY (reopened.ts): money paid since 8 in a room reopened. It's already in the totals above. */
function Reopened({ rows }: { rows: ReopenedRow[] }) {
  const total = rows.reduce((n, r) => n + r.since_pesewas, 0);
  // Awaiting a bed: here (checked in or marked present), paid in full, no room. Those not here yet wait until they're marked present.
  const awaiting = (r: ReopenedRow) => !!r.here && r.status === "fully_paid" && !r.room_label;
  const waiting = rows.filter(awaiting).length;
  const since = new Date(REOPENED.since).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
  return (
    <section className="flex flex-col gap-2.5">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 className="text-sm font-semibold">Paid since {REOPENED.name} reopened · {since}</h2>
        <span className="text-[13px] text-warm-gray tabular-nums">
          {formatCedis(total)} from {rows.length} {rows.length === 1 ? "person" : "people"}
          {waiting > 0 && ` · ${waiting} awaiting a bed`}
        </span>
      </div>
      <ul className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">
        {rows.length === 0 && <li className="px-4 py-3.5 text-sm text-warm-gray">No payments yet. They count toward Collected above too.</li>}
        {rows.map((r) => {
          const owes = r.price_pesewas - r.paid_pesewas;
          const owing = r.status !== "fully_paid" ? ` · owes ${formatCedis(owes)}` : "";
          const bed = r.room_label ? `Room ${r.room_label}` : awaiting(r) ? "Awaiting a bed" : r.here ? `Here${owing}` : `Not here yet${owing}`;
          return (
            <li key={r.id} className="border-t border-stone-border first:border-t-0">
              <PersonLink id={r.id} className="cm-row flex min-h-[52px] items-center gap-3 px-4 py-2.5 text-sm">
                <span className="min-w-0 flex-1">
                  <strong className="font-medium">{r.full_name}</strong>
                  <span className="block truncate text-[13px] text-warm-gray">
                    {r.fellowship} · {r.gender === "male" ? "Man" : "Woman"}
                    {r.room_type_name !== REOPENED.name && ` · moved to ${r.room_type_name}`} · {bed}
                  </span>
                </span>
                <span className="tabular-nums">{formatCedis(r.since_pesewas)}</span>
                <ChevronRight className="h-4 w-4 text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
              </PersonLink>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function MoneyFigure({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex flex-col gap-1.5 rounded-[10px] border border-stone-border bg-white p-4 shadow-seline-card">
      <span className="text-[13px] text-warm-gray">{label}</span>
      <span className="font-display text-[28px] leading-none tracking-[-0.024em] tabular-nums sm:text-[32px]">{value}</span>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-col gap-2.5">
      <h2 className="text-sm font-semibold">{title}</h2>
      <ul className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">{children}</ul>
    </section>
  );
}
