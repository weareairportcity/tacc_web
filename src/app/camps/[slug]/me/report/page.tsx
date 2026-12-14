import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Check, ChevronDown, Clock, Lock } from "lucide-react";
import { listMyComplaints, reportingOpen } from "@/lib/camp/complaints";
import { campClosed } from "@/lib/camp/types";
import { campAndAttendee } from "@/lib/camp/session";
import { todayInGhana } from "@/lib/camp/registrations";
import { Intro } from "@/components/camp/subpage";
import { PayBalance } from "@/components/camp/PayBalance";
import { ReportForm } from "./ReportForm";

export const metadata: Metadata = { title: "Report" };

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", timeZone: "UTC" });
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

/** Report a problem to the coordinators and your leaders, in words with a photo if you like. */
export default async function ReportPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  if (!me) redirect(`/camps/${camp.slug}`);
  const mine = await listMyComplaints(me.id);
  const open = !campClosed(camp) && reportingOpen(camp);
  // Before camp, with nobody having touched the switch, say when it opens.
  const waiting = camp.reporting === null && todayInGhana() < camp.starts_on;
  const balance = me.price_pesewas - me.paid_pesewas;
  return (
    <div className="flex flex-col gap-6">
      <PayBalance slug={camp.slug} balance={balance} cancelled={me.status === "cancelled" || campClosed(camp)} />
      <Intro
        slug={camp.slug}
        title={
          <>
            Report a <span className="text-cyan-edge">problem</span>
          </>
        }
      >
        Tell us what&apos;s wrong. The coordinators and your leaders see it straight away, and you&apos;ll get a notification when it&apos;s resolved.
      </Intro>
      {open ? (
        <ReportForm slug={camp.slug} />
      ) : (
        <p className="flex items-start gap-3 rounded-2xl border border-dashed border-stone-muted p-5 text-[15px] leading-relaxed text-warm-gray">
          <Lock className="mt-0.5 h-[18px] w-[18px] flex-none" strokeWidth={1.7} aria-hidden="true" />
          <span>{waiting ? `Reporting opens when camp starts on ${day(camp.starts_on)}. Until then,` : "Reporting is closed right now."} {waiting ? "call" : "Call"} the coordinators if you need something.</span>
        </p>
      )}
      {mine.length > 0 && (
        <details className="group rounded-[14px] border border-stone-border bg-white">
          <summary className="cm-press flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
            <span className="flex-1 text-[15px]">
              <span className="font-medium">Past reports</span>
              <span className="text-warm-gray"> · {mine.length}</span>
            </span>
            <ChevronDown className="h-4 w-4 text-warm-gray transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" strokeWidth={1.7} aria-hidden="true" />
          </summary>
          <ul className="flex flex-col border-t border-stone-border">
            {mine.map((c) => (
              <li key={c.id} className="border-b border-stone-border last:border-b-0">
                <details className="group/item">
                  <summary className="cm-press flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 py-2.5 [&::-webkit-details-marker]:hidden">
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="truncate text-[15px]">{c.body}</span>
                      <span className="flex items-center gap-1.5 text-[13px] text-warm-gray">
                        {c.status === "resolved" ? <Check className="h-3.5 w-3.5 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> : <Clock className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" />}
                        {when(c.created_at)} · {c.status === "resolved" ? "Resolved" : "With the coordinators"}
                      </span>
                    </span>
                    <ChevronDown className="h-4 w-4 flex-none text-warm-gray transition-transform duration-200 group-open/item:rotate-180 motion-reduce:transition-none" strokeWidth={1.7} aria-hidden="true" />
                  </summary>
                  <div className="flex flex-col gap-2 px-4 pb-4">
                    <p className="text-[15px] leading-relaxed break-words">{c.body}</p>
                    {c.photo_url && (
                      // eslint-disable-next-line @next/next/no-img-element
                      <img src={c.photo_url} alt="The photo you sent" loading="lazy" className="max-h-48 w-auto self-start rounded-[10px] border border-stone-border" />
                    )}
                    {c.status === "resolved" && (
                      <p className="text-sm text-[#57534e]">
                        <span className="font-medium text-st-paid">Resolved{c.resolved_at ? ` ${when(c.resolved_at)}` : ""}.</span> {c.resolution_note}
                      </p>
                    )}
                  </div>
                </details>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
