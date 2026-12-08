import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCamp, ID } from "@/lib/camp/camps";
import { NoAccess, pageStaff } from "../../access";
import { savePracticeStart } from "@/lib/camp/practice-reset";
import { practiceDistributors } from "@/lib/camp/practice";
import { practiceLive } from "@/lib/camp/practice-live";
import { LivePanel } from "./LivePanel";
import { PracticeView } from "./PracticeView";
import { ResetPractice } from "./ResetPractice";

export const metadata: Metadata = { title: "Practice passes" };

/**
 * A coordinator holds this up on a laptop; the key distributor scans the pass
 * with their own phone, as they will at camp. One pass at a time, so the
 * camera can't read the wrong one. Draft camps with made-up people only.
 */
export default async function PracticePassesPage({
  params,
  searchParams,
}: {
  params: Promise<{ campId: string }>;
  searchParams: Promise<{ who?: string; pass?: string }>;
}) {
  const staff = await pageStaff("coordinator");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const camp = await getCamp(campId);
  if (!camp || camp.status !== "draft") notFound();

  const practice = await savePracticeStart(camp.id);
  const query = await searchParams;
  const distributors = await practiceDistributors(camp);
  const who = distributors.find((d) => d.id === query.who) ?? distributors[0];
  const live = who ? await practiceLive(camp, who) : null;
  return (
    // Wider than other pages on a big screen: the pass on the left, what's happening on the right.
    <div className="flex flex-col gap-6 xl:w-[min(1400px,calc(100vw-272px))] xl:flex-row xl:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-6">
        {practice && <ResetPractice campId={camp.id} />}
        <PracticeView camp={camp} query={query} />
      </div>
      {who && live && (
        <div className="xl:sticky xl:top-20 xl:max-h-[calc(100dvh-6rem)] xl:w-[380px] xl:flex-none xl:overflow-y-auto">
          <LivePanel key={who.id} campId={camp.id} whoId={who.id} name={who.name.replace(/ \(practice\)$/, "")} initial={live} />
        </div>
      )}
    </div>
  );
}
