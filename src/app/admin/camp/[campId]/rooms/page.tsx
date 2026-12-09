import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { getCampBoard, listRoomsWithOccupants } from "@/lib/camp/assignments";
import { getCamp, ID } from "@/lib/camp/camps";
import { listKeyDistributors, listKeyRooms } from "@/lib/camp/room-keys";
import { listRoomSmsPending } from "@/lib/camp/room-sms";
import { listRoomBlocks, listRoomTypes } from "@/lib/camp/rooms";
import { ScanLine } from "lucide-react";
import { headlineClass, secondaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { NoAccess, pageStaff } from "../../access";
import { AllRooms } from "./AllRooms";
import { AssignBoard } from "./AssignBoard";
import { KeyBearers } from "./KeyBearers";
import { Distributors, MoveRooms } from "./KeySplit";
import { RoomTypesTab } from "./RoomTypesTab";

export const metadata: Metadata = { title: "Rooms" };

// Texting rooms sends one mNotify request per room, a few at a time.
export const maxDuration = 60;

// All rooms is the default. On wide screens these are the sidebar's subtabs under Rooms (see ROOM_TABS in nav.tsx); the pill below is for phones.
const TABS = [
  ["", "All rooms"],
  ["assign", "Place people"],
  ["keys", "Keys"],
  ["types", "Room types"],
] as const;
type Tab = (typeof TABS)[number][0];

/** Rooms: people waiting on one side, rooms on the other. All rooms to edit them; room types are prices and beds. */
export default async function RoomsPage({
  params,
  searchParams,
}: {
  params: Promise<{ campId: string }>;
  searchParams: Promise<{ tab?: string; view?: string; pool?: string; who?: string; type?: string }>;
}) {
  const staff = await pageStaff("coordinator");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const query = await searchParams;
  const tab: Tab = TABS.some(([t]) => t && t === query.tab) ? (query.tab as Tab) : "";

  const [camp, roomTypes, blocks] = await Promise.all([getCamp(campId), listRoomTypes(campId), listRoomBlocks(campId)]);
  if (!camp) notFound();

  const [lanes, smsPending] =
    tab === "assign" ? await Promise.all([getCampBoard(camp.id), listRoomSmsPending(camp.id)]) : [[], []];
  const waiting = lanes.reduce((n, l) => n + l.waiting, 0);

  let body: React.ReactNode;
  if (tab === "types") body = <RoomTypesTab campId={camp.id} roomTypes={roomTypes} blocks={blocks} />;
  else if (tab === "keys") {
    const rows = await listKeyRooms(camp.id, { kind: "all" });
    const team = await listKeyDistributors(camp.id, rows);
    const view = query.view === "distributors" || query.view === "move" ? query.view : "";
    const types = [...roomTypes]
      .sort((a, b) => a.capacity - b.capacity || a.name.localeCompare(b.name))
      .map((t) => ({ id: t.id, name: t.name, rooms: rows.filter((r) => r.room_type_id === t.id).length }));
    const inner =
      view === "distributors" ? (
        <Distributors campId={camp.id} types={types} team={team} />
      ) : view === "move" ? (
        <MoveRooms campId={camp.id} types={types} rows={rows} team={team} />
      ) : (
        <KeyBearers campId={camp.id} rows={rows} team={team} />
      );
    const keys = (
      <>
        <nav aria-label="Keys" className="flex gap-6 overflow-x-auto border-b border-stone-border">
          {(
            [
              ["", "Room keys"],
              ["distributors", "Distributors"],
              ["move", "Move rooms"],
            ] as const
          ).map(([v, label]) => (
            <Link prefetch={false}
              key={v}
              href={v ? `?tab=keys&view=${v}` : "?tab=keys"}
              aria-current={view === v ? "page" : undefined}
              className={cn("-mb-px flex h-11 flex-none items-center border-b-2 text-sm font-medium", view === v ? "border-soot text-ink-black" : "border-transparent text-warm-gray hover:text-ink-black")}
            >
              {label}
            </Link>
          ))}
        </nav>
        {inner}
      </>
    );
    // A draft camp is a practice camp: its distributors rehearse by scanning passes off this screen.
    body =
      camp.status === "draft" ? (
        <>
          <Link prefetch={false} href={`/admin/camp/${camp.id}/practice`} className={`${secondaryButtonClass} h-11 self-start`}>
            <ScanLine className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> Practice passes to scan
          </Link>
          {keys}
        </>
      ) : (
        keys
      );
  } else if (tab === "") body = <AllRooms campId={camp.id} rooms={await listRoomsWithOccupants(camp.id)} roomTypes={roomTypes} blocks={blocks} />;
  else
    body = (
      <AssignBoard
        campId={camp.id}
        lanes={lanes}
        roomTypes={roomTypes}
        smsPending={smsPending.length}
        smsByApp={smsPending.slice(0, 250).filter((p) => p.has_push).length}
        startPool={query.pool ?? null}
        startWho={query.who === "male" || query.who === "female" ? query.who : ""}
        startType={query.type ?? ""}
      />
    );

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <h1 className={`${headlineClass} text-[34px] md:text-[40px]`}>
          {tab === "types" ? (
            "Room types"
          ) : tab === "keys" ? (
            "Keys"
          ) : tab === "" ? (
            "All rooms"
          ) : !lanes.length ? (
            "Rooms"
          ) : waiting > 0 ? (
            <>
              <span className="text-cyan-edge tabular-nums">{waiting}</span> still {waiting === 1 ? "needs" : "need"} a room
            </>
          ) : (
            <>
              Everyone has a <span className="text-cyan-edge">room</span>
            </>
          )}
        </h1>
        <nav aria-label="Rooms" className="flex max-w-full gap-1 overflow-x-auto rounded-full border border-stone-border bg-white p-[3px] lg:hidden">
          {TABS.map(([t, label]) => (
            <Link prefetch={false}
              key={t || "assign"}
              href={t ? `?tab=${t}` : "?"}
              aria-current={tab === t ? "page" : undefined}
              className={cn(
                "cm-press flex h-9 flex-none items-center rounded-full px-4 text-sm font-medium transition-colors",
                tab === t ? "bg-soot text-white" : "text-ink-black hover:bg-stone-rail",
              )}
            >
              {label}
            </Link>
          ))}
        </nav>
      </header>
      {body}
    </div>
  );
}
