import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { getCamp, ID } from "@/lib/camp/camps";
import { scopeFor } from "@/lib/camp/reports";
import { listKeyRooms } from "@/lib/camp/room-keys";
import { headlineClass } from "@/components/camp/ui";
import { NoAccess, pageStaff } from "../../access";
import { KeyBearers } from "../rooms/KeyBearers";

export const metadata: Metadata = { title: "Keys" };

/**
 * A key distributor's keys: every room of their room type with someone in
 * it. Coordinators have the same list under Rooms › Keys (a key
 * notification's link sends them there).
 */
export default async function KeysPage({ params, searchParams }: { params: Promise<{ campId: string }>; searchParams: Promise<{ room?: string }> }) {
  const staff = await pageStaff("coordinator", "keys");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const { room } = await searchParams;
  if (staff.role !== "keys") redirect(`/admin/camp/${campId}/rooms?tab=keys${room && ID.test(room) ? `&room=${room}` : ""}`);
  const camp = await getCamp(campId);
  if (!camp) notFound();
  const scope = scopeFor(staff);
  const rows = await listKeyRooms(camp.id, scope);
  // Say men's or women's only when all their rooms are; rooms can be moved between people.
  const genders = new Set(rows.map((r) => r.gender));
  const half = genders.size === 1 && scope.kind === "room_type" && (scope.gender || rows.some((r) => r.key_owner)) ? (genders.has("male") ? " · men's rooms" : " · women's rooms") : "";
  const type = rows[0] ? `${rows[0].room_type_name}${half}` : "";
  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-1">
        <h1 className={`${headlineClass} text-[34px]`}>Keys</h1>
        {type && <p className="text-[15px] text-warm-gray">{type}</p>}
      </header>
      <KeyBearers campId={camp.id} rows={rows} distributor />
    </div>
  );
}
