import type { Metadata, Viewport } from "next";
import { notFound } from "next/navigation";
import { arrivalCounts, arrivalLists } from "@/lib/camp/checkin";
import { getCamp, ID } from "@/lib/camp/camps";
import { scopeFor } from "@/lib/camp/reports";
import { daysUntil } from "@/lib/camp/registrations";
import { formatDay } from "@/components/camp/ui";
import { NoAccess, pageStaff } from "../../access";
import { AccountMenu } from "@/components/camp/AccountMenu";
import { leaderName } from "@/lib/camp/leaders";
import { unreadCount } from "@/lib/camp/inbox";
import { teamOwner } from "@/lib/camp/team-app";
import { isPracticeCamp, savePracticeStart } from "@/lib/camp/practice-reset";
import { ResetPractice } from "../practice/ResetPractice";
import { CheckIn, type ScanRole } from "./CheckIn";

export const metadata: Metadata = { title: "Check-in" };
// The scanner runs to the screen's edges, and keeps clear of notches itself.
export const viewport: Viewport = { themeColor: "#fafaf9", viewportFit: "cover" };

/**
 * Scan: checking people in, and handing out T-shirts. The QR on an
 * attendee's pass links here with a signed token, so a phone's own camera
 * app works too; on Android the page can scan by itself. Coordinators do
 * both for everyone; a key distributor only checks in their own room type.
 * Food (once a day) is scanned by coordinators, key distributors and leaders;
 * a leader's phone scans only food.
 */
export default async function CheckInPage({
  params,
  searchParams,
}: {
  params: Promise<{ campId: string }>;
  searchParams: Promise<{ mode?: string }>;
}) {
  const staff = await pageStaff("coordinator", "keys", "leader", "food");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const scope = scopeFor(staff);
  // The pass token (?t=) is read in the browser, so the page also works from the phone's saved copy.
  const { mode } = await searchParams;
  const role: ScanRole = staff.role === "keys" ? "keys" : staff.role === "leader" ? "leader" : staff.role === "food" ? "food" : "coordinator";
  const none = { here: [], notYet: [] };
  const marks = role === "leader" || role === "food";
  const [camp, counts, arrivals, shirts, meals, present] = await Promise.all([
    getCamp(campId),
    arrivalCounts(campId, scope),
    marks ? none : arrivalLists(campId, "checkin", scope),
    role === "coordinator" ? arrivalLists(campId, "shirt", scope) : none,
    arrivalLists(campId, "food", scope),
    marks || role === "coordinator" ? arrivalLists(campId, "attendance", scope) : none,
  ]);
  if (!camp) notFound();
  // A practice camp can be started over. Its starting point is kept the first time it's seen.
  const practice = role === "coordinator" && camp.status === "draft" && (await isPracticeCamp(camp.id)) && (await savePracticeStart(camp.id));
  // The scanner never carries health notes.
  for (const list of [arrivals.here, arrivals.notYet, shirts.here, shirts.notYet, meals.here, meals.notYet, present.here, present.notYet]) for (const p of list) p.health_notes = "";
  const closed = daysUntil(camp.starts_on) > 1;
  const opens = new Date(Date.parse(`${camp.starts_on}T00:00:00Z`) - 86_400_000)
    .toISOString()
    .slice(0, 10);
  // A key distributor's camera is the whole screen, so it carries the ways round the app.
  const tools =
    staff.role === "keys"
      ? {
          account: <AccountMenu name={leaderName(staff.email) ?? staff.email} leader align="left" className="flex-none [&>summary]:!h-[46px] [&>summary]:!w-[46px] [&>summary]:!border-white/15 [&>summary]:!bg-ink-black/65 [&>summary]:text-white" />,
          keysHref: `/leaders/${camp.id}/keys`,
          inboxHref: `/leaders/${camp.id}/notifications`,
          unread: await (async () => unreadCount(teamOwner(staff)))().catch(() => 0),
          notice: closed ? `Check-in opens ${formatDay(opens)}, the night before camp.` : null,
        }
      : undefined;
  return (
    <>
      {closed && (
        <p
          role="status"
          className="mb-4 rounded-[12px] border border-stone-border bg-white px-4 py-3 text-[14px] leading-relaxed"
        >
          <strong className="font-medium">{role === "leader" || role === "food" ? "Food and attendance aren\u2019t open yet." : "Check-in isn\u2019t open yet."}</strong>{" "}
          It opens the night before camp, {formatDay(opens)}.{role === "coordinator" && " T-shirts can be handed out any time."}
        </p>
      )}
      {practice && (
        <div className="mb-5">
          <ResetPractice campId={camp.id} />
        </div>
      )}
      <CheckIn
        campId={camp.id}
        counts={counts}
        lists={{ checkin: arrivals, shirt: shirts, food: meals, attendance: present }}
        initialMode={mode === "shirt" ? "shirt" : mode === "food" ? "food" : mode === "attendance" ? "attendance" : null}
        role={role}
        shirtPaidOnly={!!camp.shirt_paid_only}
        coordinatorFood={camp.coordinator_food !== 0}
        tools={tools}
      />
    </>
  );
}
