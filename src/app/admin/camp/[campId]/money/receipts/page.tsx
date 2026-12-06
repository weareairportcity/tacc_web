import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Receipt, Search } from "lucide-react";
import { getCamp, ID } from "@/lib/camp/camps";
import { formatCedis } from "@/lib/camp/money";
import { getPaymentProvider } from "@/lib/camp/payment-switch";
import {
  countReceiptsByProvider,
  listReceipts,
  parseReceiptFilters,
  PROVIDER_WORDS,
  PROVIDERS,
  receiptQuery,
  WHO_WORDS,
  type ReceiptProvider,
} from "@/lib/camp/receipts";
import { headlineClass, inputClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { NoAccess, pageStaff } from "../../../access";
import { ExpressPayCheck } from "../ExpressPayCheck";
import { ReceiptsBrowser } from "./ReceiptsBrowser";

export const metadata: Metadata = { title: "Receipts" };

/**
 * Receipts, under Money in the sidebar: every paid receipt, one tab per
 * provider (Moolre, expressPay, Other for Paystack and older), each with its
 * totals. A receipt opens in a panel right here. Tabs and filters live in the
 * address, so a view can be bookmarked and the downloads match it.
 */
export default async function ReceiptsPage({
  params,
  searchParams,
}: {
  params: Promise<{ campId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const staff = await pageStaff("coordinator");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const camp = await getCamp(campId);
  if (!camp) notFound();

  const asked = parseReceiptFilters(await searchParams);
  const [provider, counts] = await Promise.all([getPaymentProvider(), countReceiptsByProvider(camp.id)]);
  // No tab chosen: the one taking payments now, else Moolre.
  const tab: ReceiptProvider = asked.provider || (provider === "expresspay" ? "expresspay" : "moolre");
  const filters = { ...asked, provider: tab };
  const rows = await listReceipts(camp.id, filters);
  const filtered = Boolean(filters.q || filters.method || filters.who || filters.from || filters.to);
  const qs = receiptQuery(filters);
  const tabTotal = rows.reduce((n, r) => n + r.amount_pesewas, 0);
  const tabFees = rows.reduce((n, r) => n + r.fee_pesewas, 0);
  const base = `/admin/camp/${camp.id}`;

  return (
    <div className="flex flex-col gap-6">
      <h1 className={`${headlineClass} text-[34px]`}>Receipts</h1>

      <section aria-label="Receipts" className="flex flex-col gap-4">
        <nav aria-label="Paid through" className="flex gap-1 self-start rounded-full border border-stone-border bg-white p-1 shadow-seline-card">
          {PROVIDERS.map((p) => (
            <Link
              key={p}
              href={`${base}/money/receipts?provider=${p}`}
              aria-current={p === tab ? "page" : undefined}
              className={cn(
                "cm-press inline-flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium",
                p === tab ? "bg-soot text-white" : "text-warm-gray hover:text-soot",
              )}
            >
              {PROVIDER_WORDS[p]}
              <span className={cn("tabular-nums", p === tab ? "text-white/70" : "text-ash-gray")}>{counts[p]}</span>
            </Link>
          ))}
        </nav>

        {tab === "other" && <p className="-mt-1 text-[13px] text-warm-gray">Paystack payments from before November 2026, and anything not paid through Moolre or expressPay.</p>}
        {/* This tab's totals; with filters on, the totals of what's shown. */}
        <dl aria-label={`${PROVIDER_WORDS[tab]} totals`} className="grid grid-cols-3 overflow-hidden rounded-[14px] border border-stone-border bg-white shadow-seline-card">
          {(
            [
              [filtered ? "Receipts shown" : "Receipts", String(rows.length)],
              ["Towards camp", formatCedis(tabTotal)],
              ["Fees paid by payers", formatCedis(tabFees)],
            ] as const
          ).map(([k, v], i) => (
            <div key={k} className={cn("flex flex-col gap-1 px-4 py-3.5", i > 0 && "border-l border-stone-border")}>
              <dt className="text-[12px] text-warm-gray sm:text-[13px]">{k}</dt>
              <dd className="font-display text-[20px] leading-tight tabular-nums sm:text-[24px]">{v}</dd>
            </div>
          ))}
        </dl>

        {tab === "expresspay" && <ExpressPayCheck campId={camp.id} />}

        <form method="get" action={`${base}/money/receipts`} className="flex flex-col gap-3 rounded-[14px] border border-stone-border bg-white p-4 shadow-seline-card" role="search" aria-label={`Filter ${PROVIDER_WORDS[tab]} receipts`}>
          <input type="hidden" name="provider" value={tab} />
          <label className="relative flex">
            <span className="sr-only">Search by name or receipt number</span>
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-warm-gray" strokeWidth={1.7} aria-hidden="true" />
            <input name="q" defaultValue={filters.q} placeholder="Name, payer or receipt no." className={`${inputClass} pl-10`} />
          </label>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <Select name="method" label="Paid with" value={filters.method} options={[["", "Any way"], ["momo", "Mobile money"], ["card", "Card"]]} />
            <Select name="who" label="Who paid" value={filters.who} options={[["", "Anyone"], ["self", WHO_WORDS.self], ["link", WHO_WORDS.link], ["staff", WHO_WORDS.staff]]} />
            <DateField name="from" label="From" value={filters.from} />
            <DateField name="to" label="To" value={filters.to} />
          </div>
          <div className="flex gap-2">
            <button type="submit" className="cm-press h-10 rounded-full bg-soot px-5 text-sm font-medium text-white">
              Show
            </button>
            {filtered && (
              <Link href={`${base}/money/receipts?provider=${tab}`} className="cm-press inline-flex h-10 items-center rounded-full border border-stone-border bg-white px-4 text-sm font-medium">
                Clear
              </Link>
            )}
          </div>
        </form>

        {rows.length === 0 ? (
          <p className="flex items-center gap-3 rounded-[14px] border border-stone-border bg-white px-4 py-5 text-[15px] text-warm-gray">
            <Receipt className="h-5 w-5 flex-none" strokeWidth={1.6} aria-hidden="true" />
            {filtered ? "No receipts match. Try fewer filters." : `No ${PROVIDER_WORDS[tab]} payments yet.`}
          </p>
        ) : (
          <>
            <ReceiptsBrowser key={qs} rows={rows} camp={camp} csvHref={`${base}/money/receipts/export?${qs}`} filtered={filtered} />
            {rows.length >= 2000 && <p className="text-[13px] text-warm-gray">Showing the newest 2,000. Narrow the dates to see older ones.</p>}
          </>
        )}
      </section>
    </div>
  );
}

function Select({ name, label, value, options }: { name: string; label: string; value: string; options: [string, string][] }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] font-medium">
      {label}
      <select name={name} defaultValue={value} className={`${inputClass} h-10 text-sm font-normal`}>
        {options.map(([v, l]) => (
          <option key={v} value={v}>
            {l}
          </option>
        ))}
      </select>
    </label>
  );
}

function DateField({ name, label, value }: { name: string; label: string; value: string }) {
  return (
    <label className="flex flex-col gap-1 text-[13px] font-medium">
      {label}
      <input type="date" name={name} defaultValue={value} className={`${inputClass} h-10 text-sm font-normal`} />
    </label>
  );
}
