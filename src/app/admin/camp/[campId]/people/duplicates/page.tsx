import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCamp, ID } from "@/lib/camp/camps";
import { listDuplicates, type DuplicateReason } from "@/lib/camp/duplicates";
import { formatCedis } from "@/lib/camp/money";
import { PeopleTabs } from "@/components/camp/PeopleTabs";
import { formatDate, headlineClass } from "@/components/camp/ui";
import { NotDuplicate } from "./NotDuplicate";
import { NoAccess, pageStaff } from "../../../access";

export const metadata: Metadata = { title: "Duplicates" };

const STATUS: Record<string, string> = { registered: "Nothing paid", partially_paid: "Part paid", fully_paid: "Paid in full" };

const WHY: Record<DuplicateReason, string> = {
  phone: "Same phone number",
  name: "Same name",
  similar: "Very close names",
};

/**
 * People › Duplicates: registrations that look like one person signed up twice.
 * Coordinators only. Open one to cancel the extra registration; the list
 * refreshes each time the page is opened.
 */
export default async function DuplicatesPage({ params }: { params: Promise<{ campId: string }> }) {
  const staff = await pageStaff("coordinator");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const camp = await getCamp(campId);
  if (!camp) notFound();
  const groups = await listDuplicates(camp.id);
  const base = `/admin/camp/${camp.id}/people`;
  const extra = groups.reduce((n, g) => n + g.people.length - 1, 0);

  return (
    <div className="flex flex-col gap-5">
      <h1 className={`${headlineClass} text-[34px]`}>Duplicates</h1>
      <PeopleTabs base={base} current="duplicates" duplicates />
      <p className="text-[15px] text-warm-gray">
        {groups.length === 0
          ? "No two registrations look alike."
          : `${groups.length} ${groups.length === 1 ? "group" : "groups"} that may be the same person signed up twice, ${extra} extra ${extra === 1 ? "registration" : "registrations"} in all. Keep the one who has paid or has a room, then open the other and choose Cancel registration. If they are different people, choose Not a duplicate.`}
      </p>
      <ul className="flex flex-col gap-3">
        {groups.map((g) => (
          <li key={g.people.map((p) => p.id).join(".")} className="flex flex-col rounded-[10px] border border-stone-border bg-white p-4 shadow-seline-card">
            <p className="text-sm font-medium">{WHY[g.reason]}</p>
            <ul className="mt-2 flex flex-col">
              {g.people.map((p) => (
                <li key={p.id} className="border-t border-stone-border first:border-t-0">
                  <Link prefetch={false} href={`${base}?person=${p.id}`} className="cm-row -mx-2 flex min-h-14 flex-col justify-center gap-0.5 rounded-[6px] px-2 py-2">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className="truncate text-[15px] font-medium">{p.full_name}</span>
                      <span className="flex-none text-sm tabular-nums">{p.paid_pesewas > 0 ? `${formatCedis(p.paid_pesewas)} paid` : "Nothing paid"}</span>
                    </span>
                    <span className="text-[13px] text-warm-gray">
                      {p.phone} · {p.fellowship || "No fellowship"} · {p.room_type}
                      {p.room ? ` · Room ${p.room}` : ""} · {STATUS[p.status] ?? p.status} · registered {formatDate(p.created_at.slice(0, 10))}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
            <NotDuplicate campId={camp.id} ids={g.people.map((p) => p.id)} />
          </li>
        ))}
      </ul>
    </div>
  );
}
