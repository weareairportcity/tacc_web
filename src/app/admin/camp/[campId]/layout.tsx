import { FoodNameGate } from "../FoodNameGate";
import { NotifyPrompt } from "@/components/camp/notifications/NotifyPrompt";
import { staffNotifyPrefsAction, staffPushRemoveAction, staffPushSubscribeAction } from "../actions";
import Link from "next/link";
import { Check, ChevronDown } from "lucide-react";
import { getCamp, ID, listCamps } from "@/lib/camp/camps";
import { navCounts, scopeFor } from "@/lib/camp/reports";
import { unreadComplaints } from "@/lib/camp/complaints";
import { CommuneLogo } from "@/components/camp/brand";
import { CampLogo } from "@/components/camp/photos";
import { BottomBar, FindPerson, PhoneSearch, Rail } from "@/components/camp/shell/nav";
import { SignOutButton } from "@/components/camp/SignOutButton";
import { AccountMenu } from "@/components/camp/AccountMenu";
import { ToastProvider } from "@/components/camp/toast";
import { leaderName } from "@/lib/camp/leaders";
import { unreadCount } from "@/lib/camp/inbox";
import { teamOwner } from "@/lib/camp/team-app";
import { InboxBell } from "@/components/camp/inbox/InboxBell";
import { listMyOpenBulkPayments } from "@/lib/camp/payments";
import { pageStaff } from "../access";
import { OpenPayments } from "./OpenPayments";
import { PersonOnThisPage } from "@/components/camp/shell/PersonOnThisPage";
import { OfflineReady } from "@/components/camp/OfflineReady";
import { teamGate } from "../TeamGate";

/**
 * One camp's coordinator app: a rail and top bar on wide screens, a header
 * and bottom bar on phones. Pages still check roles themselves.
 */
export default async function CampShell({ children, params }: { children: React.ReactNode; params: Promise<{ campId: string }> }) {
  const { campId } = await params;
  const staff = await pageStaff("coordinator", "leader", "pastor", "medical", "keys", "food");
  const camp = staff && ID.test(campId) ? await getCamp(campId) : null;
  if (!staff || !camp) return <div className="mx-auto max-w-5xl px-5 py-8">{children}</div>;
  const leader = staff.role === "leader";
  const pastor = staff.role === "pastor";
  const medical = staff.role === "medical";
  const keys = staff.role === "keys";
  const food = staff.role === "food";
  // The medical team, key distributors and food team sign in with codes, so they live on the leaders' side too.
  const leaderSide = leader || medical || keys || food;
  // Their own few tabs: no search, no complaints.
  const narrow = pastor || medical || keys || food;
  // A food team code with no name yet: the name first (their scans carry it).
  const unnamed = food && staff.email.match(/^leader:food:(Food team \d)$/);
  if (unnamed)
    return (
      <ToastProvider>
        <FoodNameGate slot={unnamed[1]} />
      </ToastProvider>
    );
  // On a phone, Commune Team with notifications on comes first (not for the food team: nothing is sent to them).
  const { tracker, gate } = food ? { tracker: null, gate: null } : await teamGate(staff, camp.name);
  if (gate)
    return (
      <ToastProvider>
        {tracker}
        {gate}
      </ToastProvider>
    );
  const [counts, camps, open, unread, complaints] = await Promise.all([
    leader || narrow ? { requests: 0 } : navCounts(camp.id),
    listCamps(),
    listMyOpenBulkPayments(camp.id, staff.email).catch(() => []),
    (async () => unreadCount(teamOwner(staff)))().catch(() => 0),
    narrow ? 0 : unreadComplaints(camp.id, staff.email, scopeFor(staff)).catch(() => 0),
  ]);
  // The leaders' side has its own address (see proxy.ts).
  const home = leaderSide ? "/leaders" : "/admin/camp";
  const base = `${home}/${camp.id}`;
  const switchable = camps.filter((c) => c.status !== "archived" && (!leaderSide || c.status !== "draft"));

  const switcher = (
    <details className="group relative min-w-0">
      <summary className="cm-press flex h-10 min-w-0 cursor-pointer list-none items-center gap-2.5 rounded-full border border-stone-border bg-white pl-1.5 pr-3 text-sm font-medium [&::-webkit-details-marker]:hidden">
        <CampLogo camp={camp} size={28} className="flex-none rounded-full" />
        <span className="min-w-0 max-w-[180px] truncate">{camp.name}</span>
        <ChevronDown className="h-4 w-4 flex-none text-warm-gray transition-transform group-open:rotate-180" strokeWidth={1.6} aria-hidden="true" />
        <span className="sr-only">Switch camp</span>
      </summary>
      <div className="cm-pop absolute left-0 top-12 z-50 w-72 origin-top-left rounded-[12px] border border-stone-border bg-white p-1.5 shadow-[0_16px_40px_rgba(17,12,46,0.14)]">
        {switchable.map((c) => (
          <Link prefetch={false}
            key={c.id}
            href={medical ? `${home}/${c.id}/medical` : keys || food ? `${home}/${c.id}/check-in` : leader ? `${home}/${c.id}/people` : `${home}/${c.id}`}
            className="cm-hover flex min-h-11 items-center gap-2.5 rounded-[8px] px-2.5 text-sm"
          >
            <CampLogo camp={c} size={26} />
            <span className="flex-1 truncate">{c.name}</span>
            {c.id === camp.id && <Check className="h-4 w-4" strokeWidth={2} aria-label="Current camp" />}
          </Link>
        ))}
        <Link prefetch={false} href={home} className="cm-hover mt-1 flex min-h-11 items-center rounded-[8px] border-t border-stone-border px-2.5 text-sm text-warm-gray">
          All camps
        </Link>
      </div>
    </details>
  );

  return (
    <ToastProvider>
      <div className="flex min-h-dvh">
        <aside className="sticky top-0 hidden h-dvh w-[216px] flex-none flex-col gap-5 border-r border-stone-border bg-stone-rail px-3 py-[18px] lg:flex">
          <Link prefetch={false} href={home} className="flex items-center gap-2 px-2">
            <CommuneLogo size={26} label={null} />
            <span className="text-[15px] font-medium">commune</span>
          </Link>
          <Rail base={base} leader={leader} pastor={pastor} medical={medical} keys={keys} food={food} requests={counts.requests} complaints={complaints} />
          <span className="mt-auto flex flex-col gap-0.5 px-2 text-xs text-[#6f6863]">
            <span className="truncate">{leaderName(staff.email) ?? staff.email}</span>
            <SignOutButton leader={leaderSide} className="self-start text-[#6f6863]" />
          </span>
        </aside>
        <div className="flex min-w-0 flex-1 flex-col">
          <header className="sticky top-0 z-30 flex h-16 items-center gap-3 border-b border-stone-border bg-stone-canvas/95 px-4 backdrop-blur-sm lg:px-7">
            {switcher}
            {!narrow && (
              <>
                <FindPerson base={base} campId={camp.id} leader={leader} className="ml-auto w-full max-w-[420px] max-sm:hidden lg:ml-0" />
                <PhoneSearch base={base} campId={camp.id} leader={leader} />
              </>
            )}
            {food ? <span className="ml-auto" /> : <InboxBell href={`${base}/notifications`} unread={unread} className={narrow ? "ml-auto" : "lg:ml-auto"} />}
            <AccountMenu name={leaderName(staff.email) ?? staff.email} leader={leaderSide} />
          </header>
          <main className="w-full max-w-[1080px] flex-1 px-4 pb-32 pt-6 lg:px-7 lg:pb-16">{children}</main>
        </div>
      </div>
      <OpenPayments campId={camp.id} payments={open} />
      {!leaderSide && !pastor && <PersonOnThisPage campId={camp.id} />}
      {keys && <OfflineReady id={`keys-${camp.id}`} pages={[`${base}/keys`, `${base}/check-in`]} />}
      {tracker}
      {/* On a computer nobody is made to, but they're asked to turn on notifications each visit. */}
      {!food && <NotifyPrompt who="staff" actions={{ save: staffPushSubscribeAction, remove: staffPushRemoveAction, prefs: staffNotifyPrefsAction }} />}
      <BottomBar base={base} leader={leader} pastor={pastor} medical={medical} keys={keys} food={food} requests={counts.requests} complaints={complaints} />
    </ToastProvider>
  );
}
