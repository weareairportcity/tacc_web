import Link from "next/link";
import { redirect } from "next/navigation";
import { ArrowRight, CalendarDays, MapPin, Users } from "lucide-react";
import { listCamps } from "@/lib/camp/camps";
import { getRoomType } from "@/lib/camp/rooms";
import { registrationPhase } from "@/lib/camp/registrations";
import type { Camp } from "@/lib/camp/types";
import { AdminTopBar } from "@/components/camp/AdminTopBar";
import { CampBanner, CampLogo } from "@/components/camp/photos";
import { CAMP_STATUS_ICONS, formatDate, headlineClass, secondaryButtonClass } from "@/components/camp/ui";
import { leaderName } from "@/lib/camp/leaders";
import { NoAccess, pageStaff } from "./access";
import { NewCamp } from "./NewCamp";
import { teamGate } from "./TeamGate";

/** What a coordinator reads about a camp's state, in words. */
function campState(camp: Camp) {
  if (camp.status === "draft") return "Draft · only coordinators can see it";
  if (camp.status === "archived") return "Archived";
  const phase = registrationPhase(camp);
  if (phase === "upcoming") return `Registration opens ${formatDate(camp.registration_opens_on)}`;
  if (phase === "open") return camp.registration_switch ? "Registration open" : `Registration open · closes ${formatDate(camp.registration_closes_on)}`;
  return "Registration closed";
}

export default async function CampAdminHome() {
  const staff = await pageStaff("coordinator", "leader", "pastor", "medical", "keys", "food");
  if (!staff) return <NoAccess />;
  const leader = staff.role === "leader" || staff.role === "medical" || staff.role === "keys" || staff.role === "food";
  const pastor = staff.role === "pastor";
  // Leaders and the Pastor see published camps only.
  const camps = (await listCamps()).filter((c) => (!leader && !pastor) || c.status !== "draft");
  // A leader with one camp running goes straight to their people.
  const running = camps.filter((c) => c.status === "open" || c.status === "closed");
  // The medical team goes straight to its search.
  if (staff.role === "medical" && running.length >= 1) redirect(`/leaders/${running[0].id}/medical`);
  // The food team goes straight to Food.
  if (staff.role === "food" && running.length >= 1) redirect(`/leaders/${running[0].id}/check-in`);
  // Key distributors go straight to Scan, in the camp their room type belongs to (a draft practice camp included).
  if (staff.role === "keys") {
    const type = staff.scope_value ? await getRoomType(staff.scope_value) : null;
    if (type) redirect(`/leaders/${type.camp_id}/check-in`);
  }
  if (leader && running.length === 1) redirect(`/leaders/${running[0].id}/people`);
  // The Pastor goes straight to the running camp's report.
  if (pastor && running.length >= 1) redirect(`/admin/camp/${running[0].id}/report`);
  // On a phone, Commune Team with notifications on comes first.
  const { tracker, gate } = staff.role === "food" ? { tracker: null, gate: null } : await teamGate(staff, running[0]?.name ?? "Commune");
  if (gate)
    return (
      <>
        {tracker}
        {gate}
      </>
    );

  return (
    <>
      {tracker}
      <AdminTopBar email={leaderName(staff.email) ?? staff.email} leader={leader} />
      <div className="mx-auto flex max-w-5xl flex-col gap-6 px-5 pb-16 pt-4">
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div className="flex flex-col gap-2">
            <h1 className={headlineClass}>
              Your <span className="text-cyan-edge">camps</span>
            </h1>
            {leader && staff.scope_value && <p className="text-sm text-warm-gray">{staff.scope_value}</p>}
          </div>
          {staff.role === "admin" && (
            <Link prefetch={false} href="/admin/camp/staff" className={secondaryButtonClass}>
              <Users className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Staff, logs and activity
            </Link>
          )}
        </div>

        {!leader && !pastor && <NewCamp />}

        {camps.length === 0 ? (
          <p className="rounded-[10px] border border-dashed border-stone-muted bg-white p-8 text-center text-sm text-warm-gray">
            No camps yet. Create one to start taking registrations.
          </p>
        ) : (
          <ul className="grid gap-4 sm:grid-cols-2">
            {camps.map((camp, i) => {
              const Icon = CAMP_STATUS_ICONS[camp.status];
              return (
                <li key={camp.id} className="cm-rise" style={{ animationDelay: `${i * 50}ms` }}>
                  <Link prefetch={false}
                    href={
                      staff.role === "medical"
                        ? `/leaders/${camp.id}/medical`
                        : staff.role === "keys" || staff.role === "food"
                          ? `/leaders/${camp.id}/check-in`
                          : leader
                            ? `/leaders/${camp.id}/people`
                            : `/admin/camp/${camp.id}`
                    }
                    className="cm-press flex h-full flex-col overflow-hidden rounded-2xl border border-stone-border bg-white shadow-seline-card"
                  >
                    <CampBanner camp={camp} className="h-28" settle={false} />
                    <span className="flex flex-1 flex-col gap-3 p-5">
                    <span className="flex items-center gap-2 text-[13px] text-warm-gray">
                      <Icon className="h-4 w-4 text-ink-black" strokeWidth={1.6} aria-hidden="true" />
                      {campState(camp)}
                    </span>
                    <span className="flex items-center gap-3">
                      <CampLogo camp={camp} size={36} />
                      <span className="font-display text-2xl leading-tight tracking-[-0.015em]">{camp.name}</span>
                    </span>
                    <span className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-warm-gray">
                      <span className="inline-flex items-center gap-1.5">
                        <CalendarDays className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                        {formatDate(camp.starts_on)} – {formatDate(camp.ends_on)}
                      </span>
                      {camp.venue && (
                        <span className="inline-flex items-center gap-1.5">
                          <MapPin className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                          {camp.venue}
                        </span>
                      )}
                    </span>
                    <span className="mt-auto flex items-center justify-between border-t border-stone-border pt-3 text-sm font-medium">
                      {leader ? "Your people" : "Open dashboard"}
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </span>
                    </span>
                  </Link>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </>
  );
}
