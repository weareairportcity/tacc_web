import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCamp, ID } from "@/lib/camp/camps";
import { NoAccess, pageStaff } from "../../access";
import { savePracticeStart } from "@/lib/camp/practice-reset";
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
  return (
    <div className="flex flex-col gap-6">
      {practice && <ResetPractice campId={camp.id} />}
      <PracticeView camp={camp} query={await searchParams} />
    </div>
  );
}
