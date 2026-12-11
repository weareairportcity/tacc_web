"use client";

import { useEffect, useMemo, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { ArrowLeftRight, KeyRound, LayoutGrid, List, MessageSquare, Pencil, Phone, Search, Settings2 } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { Sheet } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { formatAccraWhen, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import type { KeyDistributor, KeyEvent, KeyRoom } from "@/lib/camp/room-keys";
import { cn } from "@/lib/utils";
import { giveKeyAction, keyHistoryAction, renameKeyRoomAction, swapKeyRoomsAction, takeKeyAction } from "../../actions";
import { PersonPanel, type Mode } from "../people/PersonPanel";
import { Building, blockRuns } from "./AllRooms";
import { overlayKeys, useKeyQueue, usePendingRooms, type KeyConflict, type QueuedKey } from "./keys-offline";

const localPhone = (p: string) => (/^233\d{9}$/.test(p) ? `0${p.slice(3, 5)} ${p.slice(5, 8)} ${p.slice(8)}` : p);

type Show = "all" | "distributor" | "bearer";

const ago = (iso: string) => {
  const mins = Math.round((Date.now() - Date.parse(iso)) / 60_000);
  if (mins < 2) return "just now";
  if (mins < 60) return `${mins} min ago`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h ago`;
  const days = Math.round(hours / 24);
  return days === 1 ? "yesterday" : `${days} days ago`;
};

const half = (g: KeyDistributor["gender"]) => (g === "male" ? " · men's side" : g === "female" ? " · women's side" : "");
const theirs = (d: KeyDistributor, r: KeyRoom) => r.room_type_id === d.room_type_id && r.distributors.includes(d.name);

/** Where a key is that isn't handed out: with its distributor, by name (coordinators), or "key distributor" (the distributor's own view). */
export const keyWith = (r: KeyRoom, distributor: boolean) =>
  r.holder ? r.holder.full_name : distributor ? "With key distributor" : r.distributors.length ? `With ${r.distributors.join(" or ")}` : "With the coordinators";

/**
 * Each room's key: with the key distributors, or with one person in the room
 * (the room rep). Every room shows, empty ones too, as the building plan
 * (one dot per bed, as on Rooms › All rooms) or as a list. Search by room or
 * name; show all, or only the keys still with the distributors, or only those
 * handed out. Tap a room to hand its key over (to someone checked in, so fully
 * paid), take it back, and see its history. Coordinators see every room; a
 * key distributor their own (their room type, or its men's or women's half).
 */
export function KeyBearers({ campId, rows: serverRows, distributor = false, team }: { campId: string; rows: KeyRoom[]; distributor?: boolean; team?: KeyDistributor[] }) {
  const router = useRouter();
  const keys = useKeyQueue(campId, distributor);
  const rows = useMemo(() => overlayKeys(serverRows, keys.queue), [serverRows, keys.queue]);
  const waiting = usePendingRooms(keys.queue);
  const params = useSearchParams();
  const [q, setQ] = useState("");
  const [show, setShow] = useState<Show>("all");
  const [view, setView] = useState<"plan" | "list">("plan");
  // Coordinators: one distributor's rooms only.
  const [whoId, setWhoId] = useState<string | null>(null);
  const who = team?.find((d) => d.id === whoId) ?? null;
  const [roomId, setRoomId] = useState<string | null>(params.get("room"));
  const [person, setPerson] = useState<{ id: string; mode: Mode } | null>(null);
  const room = rows.find((r) => r.id === roomId) ?? null;

  const term = q.trim().toLowerCase();
  const matching = useMemo(
    () =>
      rows.filter(
        (r) =>
          (!who || theirs(who, r)) &&
          (!term ||
          r.label.toLowerCase().includes(term) ||
          r.room_type_name.toLowerCase().includes(term) ||
          r.occupants.some((o) => o.full_name.toLowerCase().includes(term) || o.fellowship.toLowerCase().includes(term))),
      ),
    [rows, term, who],
  );
  const counts = { all: matching.length, distributor: matching.filter((r) => !r.holder).length, bearer: matching.filter((r) => r.holder).length };
  const shown = matching.filter((r) => show === "all" || (show === "bearer" ? r.holder : !r.holder));
  const SHOWS: [Show, string][] = [
    ["all", "All rooms"],
    ["distributor", "With key distributor"],
    ["bearer", "With room rep"],
  ];

  return (
    <div className="flex flex-col gap-4">
      <p className="text-[15px] text-warm-gray">
        {rows.length} {rows.length === 1 ? "room" : "rooms"}, {rows.filter((r) => r.occupied > 0).length} with people in. {rows.filter((r) => r.holder).length}{" "}
        {rows.filter((r) => r.holder).length === 1 ? "key is" : "keys are"} handed out.
      </p>

      {distributor && !keys.online && (
        <p role="status" className="rounded-[10px] border border-stone-border bg-stone-canvas px-4 py-3 text-[14px]">
          No signal. You can hand out keys for the rooms given to you; they&apos;re sent as soon as you&apos;re back online. Rooms you share with someone else wait for signal, so a key is never given twice.
        </p>
      )}
      {keys.queue.length > 0 && (
        <p role="status" className="rounded-[10px] border border-stone-border bg-cyan-tint px-4 py-3 text-[14px]">
          {keys.queue.length} {keys.queue.length === 1 ? "hand-out is" : "hand-outs are"} waiting to send ({keys.queue.map((o) => o.room_label).join(", ")}). {keys.online ? "Sending now." : "They go as soon as you have signal."}
        </p>
      )}
      {keys.conflicts.length > 0 && (
        <ul className="flex flex-col gap-2" aria-label="Hand-outs that could not be done">
          {keys.conflicts.map((c: KeyConflict) => (
            <li key={c.id} className="flex items-start justify-between gap-3 rounded-[10px] border border-[#b42318] bg-[#fef3f2] px-4 py-3 text-[14px]">
              <span>
                <strong className="font-medium">Room {c.room_label} was not handed out.</strong> {c.message}
              </span>
              <button type="button" onClick={() => keys.dismiss(c.id)} className="cm-press flex-none font-medium underline underline-offset-2">
                Got it
              </button>
            </li>
          ))}
        </ul>
      )}

      {team && (
        <section aria-labelledby="key-team" className="flex flex-col gap-2.5">
          <div className="flex items-center justify-between gap-3">
            <h2 id="key-team" className="text-[17px] font-medium">
              Key distributors <span className="font-normal text-warm-gray tabular-nums">{team.length}</span>
            </h2>
            <Link prefetch={false} href="/admin/camp/staff#key-distributors" className="cm-press inline-flex h-9 items-center gap-1.5 rounded-full px-3 text-[13px] font-medium text-cyan-deep hover:bg-cyan-tint">
              <Settings2 className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> Manage codes
            </Link>
          </div>
          {team.length === 0 ? (
            <p className="rounded-[10px] border border-stone-border bg-white px-4 py-3.5 text-[15px] text-warm-gray">No key distributors yet. Make their codes in Staff.</p>
          ) : (
            <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
              {team.map((d) => {
                const on = whoId === d.id;
                return (
                  <li key={d.id}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => setWhoId(on ? null : d.id)}
                      className={cn(
                        "cm-press flex w-full flex-col gap-1 rounded-[12px] border bg-white px-4 py-3 text-left transition-colors",
                        on ? "border-soot ring-1 ring-soot" : "border-stone-border hover:border-stone-muted",
                      )}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className="truncate font-medium">{d.name}</span>
                        <span className="flex-none text-[12px] text-warm-gray" suppressHydrationWarning>
                          {d.last_seen ? `Seen ${ago(d.last_seen)}` : "Not signed in yet"}
                        </span>
                      </span>
                      <span className="truncate text-[13px] text-warm-gray">
                        {d.room_type_name}
                        {half(d.gender)}
                      </span>
                      <span className="flex flex-wrap gap-x-3 gap-y-0.5 text-[13px] tabular-nums">
                        <span>
                          <strong className="font-medium">{d.keys_in}</strong> <span className="text-warm-gray">keys in hand</span>
                        </span>
                        <span>
                          <strong className="font-medium">{d.keys_out}</strong> <span className="text-warm-gray">out</span>
                        </span>
                        <span>
                          <strong className="font-medium">{d.checked_in}</strong> <span className="text-warm-gray">of {d.coming} checked in</span>
                        </span>
                      </span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          {who && (
            <p className="text-[14px] text-warm-gray">
              Showing {who.name}&apos;s {who.rooms} {who.rooms === 1 ? "room" : "rooms"}.{" "}
              <button type="button" onClick={() => setWhoId(null)} className="font-medium text-cyan-deep underline-offset-2 hover:underline">
                Show every room
              </button>
            </p>
          )}
        </section>
      )}

      <label className="relative flex">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-warm-gray" strokeWidth={1.6} aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Room, name or fellowship" aria-label="Search rooms and people" className={`${inputClass} pl-10`} />
      </label>

      <div className="flex flex-wrap items-center gap-2">
      <div role="tablist" aria-label="Where the key is" className="flex gap-1 overflow-x-auto rounded-full border border-stone-border bg-white p-1 shadow-seline-card">
        {SHOWS.map(([s, label]) => (
          <button
            key={s}
            type="button"
            role="tab"
            aria-selected={show === s}
            onClick={() => setShow(s)}
            className={cn("cm-press inline-flex h-9 flex-none items-center gap-1.5 rounded-full px-4 text-sm font-medium", show === s ? "bg-soot text-white" : "text-warm-gray hover:text-soot")}
          >
            {label}
            <span className={cn("tabular-nums", show === s ? "text-white/70" : "text-ash-gray")}>{counts[s]}</span>
          </button>
        ))}
      </div>
      <div role="group" aria-label="Show as" className="ml-auto flex gap-1 rounded-full border border-stone-border bg-white p-1">
        {(
          [
            ["plan", "Plan", LayoutGrid],
            ["list", "List", List],
          ] as const
        ).map(([v, label, Icon]) => (
          <button
            key={v}
            type="button"
            aria-pressed={view === v}
            onClick={() => setView(v)}
            className={cn("cm-press inline-flex h-9 items-center gap-1.5 rounded-full px-3.5 text-sm font-medium", view === v ? "bg-soot text-white" : "text-warm-gray")}
          >
            <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> {label}
          </button>
        ))}
      </div>
      </div>

      {shown.length === 0 ? (
        <p className="rounded-[10px] border border-stone-border bg-white px-4 py-3.5 text-[15px] text-warm-gray">
          {rows.length === 0 ? "No rooms yet." : term ? "No room or person matches that search." : show === "bearer" ? "No keys handed out yet." : "Every key here is handed out."}
        </p>
      ) : view === "plan" ? (
        <div className="flex flex-col gap-4">
          <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-warm-gray">
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[9px] w-[9px] rounded-full bg-[#2f9d2f]" aria-hidden="true" /> Arrived
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[9px] w-[9px] rounded-full bg-[#8a3f86]" aria-hidden="true" />
              <span className="h-[9px] w-[9px] rounded-full bg-[#2a6db0]" aria-hidden="true" /> Placed, not here yet
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="h-[9px] w-[9px] rounded-full shadow-[inset_0_0_0_1.25px_#78716c]" aria-hidden="true" /> Free bed
            </span>
            <span className="inline-flex items-center gap-1.5">
              <KeyRound className="h-3.5 w-3.5 text-cyan-edge" strokeWidth={2} aria-hidden="true" /> Key handed out
            </span>
          </p>
          {blockRuns(shown).map((b) => (
            <Building
              key={b.id ?? "none"}
              name={b.name}
              rooms={b.rooms}
              onOpen={(r) => setRoomId(r.id)}
              action="Open for its key."
              mark={(r) =>
                r.holder
                  ? { node: <KeyRound className="h-3.5 w-3.5 text-cyan-edge" strokeWidth={2} />, words: `Key with ${r.holder.full_name}` }
                  : { node: null, words: `Key ${keyWith(r, distributor).toLowerCase()}` }
              }
            />
          ))}
        </div>
      ) : (
        <ul className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">
          {shown.map((r) => (
            <li key={r.id} className="border-t border-stone-border first:border-t-0">
              <button type="button" onClick={() => setRoomId(r.id)} className="cm-row flex min-h-14 w-full items-center gap-3 px-4 py-2 text-left text-sm">
                <KeyRound className={cn("h-[18px] w-[18px] flex-none", r.holder ? "text-cyan-edge" : "text-ash-gray")} strokeWidth={1.6} aria-hidden="true" />
                {/* The room leads; where its key is follows. */}
                <span className="flex flex-none flex-col">
                  <span className="text-[16px] leading-tight font-medium tabular-nums whitespace-nowrap">{r.label}</span>
                  <span className="text-[13px] tabular-nums text-warm-gray">
                    {r.occupied} of {r.capacity} · {r.gender === "male" ? "men" : "women"}
                  </span>
                </span>
                <span className="flex min-w-0 flex-1 flex-col items-end text-right">
                  <span className={cn("max-w-full truncate font-medium", r.holder ? "text-ink-black" : "text-warm-gray")}>
                    {r.holder ? `Key with ${r.holder.full_name}` : keyWith(r, distributor)}
                  </span>
                  <span className="max-w-full truncate text-[13px] text-warm-gray">
                    {r.holder
                      ? `Given by ${r.given_by ?? "a coordinator"}`
                      : r.suggested
                        ? `Suggested: ${r.occupants.find((o) => o.registration_id === r.suggested)?.full_name ?? ""}`
                        : "Empty room"}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}

      {room && (
        <RoomKey
          key={room.id}
          campId={campId}
          room={room}
          rooms={rows}
          distributor={distributor}
          waiting={waiting.has(room.id)}
          online={keys.online}
          add={keys.add}
          onClose={() => setRoomId(null)}
          onPerson={(id, mode) => setPerson({ id, mode })}
          onChanged={() => router.refresh()}
        />
      )}

      {!distributor && (
        <PersonPanel key={`${person?.id}-${person?.mode}`} campId={campId} id={person?.id ?? null} startMode={person?.mode} onClose={() => setPerson(null)} onChanged={() => router.refresh()} />
      )}
    </div>
  );
}

/** One room: the toggle, who gets the key, everyone in the room, and the key's history. */
function RoomKey({
  campId,
  room,
  rooms,
  distributor,
  waiting,
  online,
  add,
  onClose,
  onPerson,
  onChanged,
}: {
  campId: string;
  room: KeyRoom;
  rooms: KeyRoom[];
  distributor: boolean;
  waiting: boolean;
  online: boolean;
  add: (op: Omit<QueuedKey, "id" | "tries">) => void;
  onClose: () => void;
  onPerson: (id: string, mode: Mode) => void;
  onChanged: () => void;
}) {
  const toast = useToast();
  const [pending, start] = useOneAtATime();
  const [side, setSide] = useState<"distributor" | "bearer">(room.holder ? "bearer" : "distributor");
  // Who gets it: the holder, else the suggested bearer if they're here, else the first one here.
  const here = room.occupants.filter((o) => o.checked_in);
  const suggested = room.occupants.find((o) => o.registration_id === room.suggested);
  const [pick, setPick] = useState<string | null>(room.holder?.registration_id ?? (suggested?.checked_in ? suggested.registration_id : (here[0]?.registration_id ?? null)));
  const [history, setHistory] = useState<KeyEvent[] | null>(null);

  useEffect(() => {
    let live = true;
    void keyHistoryAction(campId, room.id).then((r) => live && setHistory(r.ok ? r.data : []));
    return () => {
      live = false;
    };
  }, [campId, room.id, room.holder?.registration_id]);

  const picked = room.occupants.find((o) => o.registration_id === pick) ?? null;
  const changingBearer = side === "bearer" && picked && picked.registration_id !== room.holder?.registration_id;
  const takingBack = side === "distributor" && room.holder;

  // A distributor can queue a hand-out with no signal only for a room given to them alone.
  const canQueue = distributor && room.mine && !!room.key_owner;
  const readOnly = !room.mine;

  const queueIt = () => {
    if (takingBack) add({ kind: "take", room_id: room.id, room_label: room.label, expected: room.holder?.registration_id ?? null });
    else if (changingBearer && picked) add({ kind: "give", room_id: room.id, registration_id: picked.registration_id, person_name: picked.full_name, room_label: room.label });
    toast(`Saved for room ${room.label}. It's sent as soon as you have signal.`);
    onClose();
  };

  const save = () =>
    start(async () => {
      if (!online) {
        if (!canQueue) return void toast("No signal. This room's key is shared with another distributor, so it can only be handed out with signal. That way it can't be given twice.", { tone: "error" });
        return queueIt();
      }
      try {
        if (takingBack) {
          const r = await takeKeyAction(campId, room.id);
          if (!r.ok) return void toast(r.error, { tone: "error" });
          toast(`Key for ${room.label} taken back`);
        } else if (changingBearer && picked) {
          const r = await giveKeyAction(campId, room.id, picked.registration_id);
          if (!r.ok) return void toast(r.error, { tone: "error" });
          toast(`Key for ${room.label} given to ${picked.full_name}`);
        }
      } catch {
        // The signal went while sending: the same rule applies.
        if (!canQueue) return void toast("The signal dropped. Try again when you have signal.", { tone: "error" });
        return queueIt();
      }
      onChanged();
      onClose();
    });

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Room ${room.label}`}
      subtitle={`${room.room_type_name} · ${room.gender === "male" ? "men" : "women"} · ${room.occupied} of ${room.capacity} beds`}
      footer={
        !readOnly && !waiting && (takingBack || changingBearer) && (
          <button type="button" onClick={save} disabled={pending} aria-busy={pending} className={`${primaryButtonClass} h-12 w-full gap-2`}>
            <Busy pending={pending} text="Saving…">
              <KeyRound className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
              {takingBack ? `Take the key back from ${room.holder!.full_name}` : `Give the key to ${picked!.full_name}`}
            </Busy>
          </button>
        )
      }
    >
      <div className="flex flex-col gap-5">
        <div role="radiogroup" aria-label="Where the key is" className="grid grid-cols-2 gap-1 rounded-full border border-stone-border bg-white p-1">
          {(
            [
              ["distributor", distributor || !room.distributors.length ? "With key distributor" : `With ${room.distributors.join(" or ")}`],
              ["bearer", "With room rep"],
            ] as const
          ).map(([s, label]) => (
            <button
              key={s}
              type="button"
              role="radio"
              aria-checked={side === s}
              onClick={() => setSide(s)}
              className={cn("cm-press h-10 rounded-full px-3 text-sm font-medium", side === s ? "bg-soot text-white" : "text-warm-gray")}
            >
              {label}
            </button>
          ))}
        </div>

        {readOnly && (
          <p className="rounded-[10px] border border-stone-border bg-stone-canvas px-4 py-3 text-[14px]">
            You can look at this room, but only {room.key_owner ?? "a coordinator"} hands out its key.
          </p>
        )}
        {waiting && (
          <p className="rounded-[10px] border border-stone-border bg-cyan-tint px-4 py-3 text-[14px]">This room has a hand-out waiting to send. It goes as soon as you have signal.</p>
        )}
        {room.holder && (
          <p className="text-[14px] text-warm-gray">
            {room.holder.full_name} has had it since {room.given_at ? formatAccraWhen(room.given_at) : "earlier"}, given by {room.given_by ?? "a coordinator"}.
          </p>
        )}
        {side === "bearer" && !here.length && (
          <p className="rounded-[10px] border border-stone-border bg-white px-4 py-3 text-[14px]">
            {room.occupants.length ? "Nobody in this room is checked in yet. Check someone in first, then hand them the key." : "Nobody is in this room yet. People are placed here as they're checked in."}
          </p>
        )}

        <ul className="flex flex-col" aria-label="People in the room">
          {room.occupants.map((o) => {
            const holds = o.registration_id === room.holder?.registration_id;
            const choosable = side === "bearer" && o.checked_in;
            return (
              <li key={o.registration_id} className="flex items-center gap-3 border-t border-stone-border py-3 first:border-t-0 first:pt-0">
                {side === "bearer" && (
                  <input
                    type="radio"
                    name={`key-${room.id}`}
                    checked={pick === o.registration_id}
                    disabled={!choosable}
                    onChange={() => setPick(o.registration_id)}
                    aria-label={`Give the key to ${o.full_name}`}
                    className="h-5 w-5 flex-none accent-[#1c1917]"
                  />
                )}
                <button
                  type="button"
                  onClick={() => (choosable ? setPick(o.registration_id) : !distributor && onPerson(o.registration_id, "view"))}
                  className="flex min-w-0 flex-1 flex-col text-left"
                >
                  <span className="flex items-center gap-1.5 text-[15px] font-medium">
                    <span className="truncate">{o.full_name}</span>
                    {holds && <KeyRound className="h-4 w-4 flex-none text-cyan-edge" strokeWidth={1.8} aria-label="Holds the key" />}
                  </span>
                  <span className="truncate text-[13px] text-warm-gray">
                    {o.fellowship} · {o.checked_in ? "Checked in" : "Not checked in yet"}
                    {o.phone ? ` · ${localPhone(o.phone)}` : ""}
                  </span>
                </button>
                {!distributor && (
                  <button
                    type="button"
                    onClick={() => onPerson(o.registration_id, "message")}
                    aria-label={`Message ${o.full_name}`}
                    className="cm-press inline-flex h-10 w-10 items-center justify-center rounded-full border border-stone-border bg-white"
                  >
                    <MessageSquare className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                  </button>
                )}
                {o.phone && (
                  <a href={`tel:+${o.phone}`} aria-label={`Call ${o.full_name}`} className={`${secondaryButtonClass} h-10 w-10 px-0`}>
                    <Phone className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                  </a>
                )}
              </li>
            );
          })}
        </ul>

        {!readOnly && <RoomChanges campId={campId} room={room} rooms={rooms} online={online} onDone={() => { onChanged(); onClose(); }} />}

        <section className="flex flex-col gap-2" aria-label="Key history">
          <h3 className="text-[13px] font-semibold">History</h3>
          {history === null ? (
            <p className="text-[13px] text-warm-gray">Loading…</p>
          ) : history.length === 0 ? (
            <p className="text-[13px] text-warm-gray">The key hasn&apos;t left the key distributors yet.</p>
          ) : (
            <ol className="flex flex-col gap-1.5 text-[13px]">
              {history.map((h, i) => (
                <li key={i} className="flex gap-2">
                  <span className="w-28 flex-none tabular-nums text-warm-gray">{formatAccraWhen(h.at)}</span>
                  <span>{h.action === "give" ? `Given to ${h.bearer} by ${h.by}` : `Taken back from ${h.bearer} by ${h.by}`}</span>
                </li>
              ))}
            </ol>
          )}
        </section>
      </div>
    </Sheet>
  );
}

/**
 * The room itself: change its number (the door says something else), or move
 * everyone in it to another of your rooms. A room with people swaps: each lot
 * takes the other's room, and keys stay with the rooms. Needs signal.
 */
function RoomChanges({ campId, room, rooms, online, onDone }: { campId: string; room: KeyRoom; rooms: KeyRoom[]; online: boolean; onDone: () => void }) {
  const toast = useToast();
  const [pending, start] = useOneAtATime();
  const [open, setOpen] = useState<null | "rename" | "move">(null);
  const [label, setLabel] = useState(room.label);
  const [target, setTarget] = useState<string | null>(null);
  // Rooms this lot can go to: yours, same type and side, with beds for them, and beds here for whoever's there.
  const choices = rooms
    .filter((r) => r.id !== room.id && r.mine && r.room_type_id === room.room_type_id && r.gender === room.gender)
    .filter((r) => r.capacity >= room.occupied && r.occupied <= room.capacity)
    .sort((a, b) => a.occupied - b.occupied || a.label.localeCompare(b.label, undefined, { numeric: true }));
  const to = choices.find((r) => r.id === target) ?? null;
  const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;

  const rename = () =>
    start(async () => {
      const r = await renameKeyRoomAction(campId, room.id, label);
      if (!r.ok) return void toast(r.error, { tone: "error" });
      toast(`${r.data.from} is now ${r.data.to}.${r.data.told ? ` ${people(r.data.told)} told.` : ""}`);
      onDone();
    });
  const move = () =>
    start(async () => {
      if (!to) return;
      const r = await swapKeyRoomsAction(campId, room.id, to.id);
      if (!r.ok) return void toast(r.error, { tone: "error" });
      toast(r.data.swapped ? `${r.data.from} and ${r.data.to} swapped. ${people(r.data.moved)} told.` : `Everyone moved from ${r.data.from} to ${r.data.to} and told.`);
      onDone();
    });

  const rowClass = "cm-press flex min-h-12 w-full items-center gap-3 rounded-[10px] border border-stone-border bg-white px-4 text-left text-[15px] font-medium";
  return (
    <section className="flex flex-col gap-2" aria-label="Change this room">
      <h3 className="text-[13px] font-semibold">This room</h3>
      {!online && <p className="text-[13px] text-warm-gray">Changing a room needs signal.</p>}

      <button type="button" disabled={!online} aria-expanded={open === "rename"} onClick={() => setOpen(open === "rename" ? null : "rename")} className={rowClass}>
        <Pencil className="h-4 w-4 flex-none" strokeWidth={1.6} aria-hidden="true" /> Change the room number
      </button>
      {open === "rename" && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-stone-border bg-stone-canvas p-3">
          <label className="text-[13px] text-warm-gray" htmlFor={`label-${room.id}`}>
            What the door says
          </label>
          <input id={`label-${room.id}`} value={label} onChange={(e) => setLabel(e.target.value)} autoComplete="off" className={`${inputClass} h-12 text-base`} />
          <p className="text-[13px] text-warm-gray">{room.occupied ? `The ${people(room.occupied)} in it are told the new number.` : "Nobody is in it yet."}</p>
          <button type="button" disabled={pending || !label.trim() || label.trim() === room.label} onClick={rename} className={`${primaryButtonClass} h-12 w-full`}>
            <Busy pending={pending} text="Saving…">{`Rename to ${label.trim() || "…"}`}</Busy>
          </button>
        </div>
      )}

      {room.occupied > 0 && (
        <button type="button" disabled={!online} aria-expanded={open === "move"} onClick={() => setOpen(open === "move" ? null : "move")} className={rowClass}>
          <ArrowLeftRight className="h-4 w-4 flex-none" strokeWidth={1.6} aria-hidden="true" /> Move everyone to another room
        </button>
      )}
      {open === "move" && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-stone-border bg-stone-canvas p-3">
          {choices.length === 0 ? (
            <p className="text-[14px]">None of your other rooms has {room.occupied} beds for them.</p>
          ) : (
            <>
              <p className="text-[13px] text-warm-gray">Pick a room. If it has people, the two rooms swap.</p>
              <ul role="radiogroup" aria-label="Move to" className="flex max-h-64 flex-col gap-1.5 overflow-y-auto">
                {choices.map((r) => (
                  <li key={r.id}>
                    <label className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-[10px] border bg-white px-3", target === r.id ? "border-soot" : "border-stone-border")}>
                      <input type="radio" name={`move-${room.id}`} checked={target === r.id} onChange={() => setTarget(r.id)} className="h-5 w-5 flex-none accent-[#1c1917]" />
                      <span className="font-display text-lg">{r.label}</span>
                      <span className="flex-1 text-right text-[13px] text-warm-gray">{r.occupied ? `${people(r.occupied)} · swap` : "Empty"}</span>
                    </label>
                  </li>
                ))}
              </ul>
              {to && (
                <p className="text-[14px] leading-relaxed">
                  {to.occupied
                    ? `${room.label}'s ${people(room.occupied)} go to ${to.label}, and ${to.label}'s ${people(to.occupied)} come here. Keys stay with the rooms. Everyone is told.`
                    : `${room.label}'s ${people(room.occupied)} go to ${to.label}. ${room.label} is left empty. Everyone is told.`}
                </p>
              )}
              <button type="button" disabled={pending || !to} onClick={move} className={`${primaryButtonClass} h-12 w-full`}>
                <Busy pending={pending} text="Moving…">{to ? (to.occupied ? `Swap ${room.label} and ${to.label}` : `Move everyone to ${to.label}`) : "Pick a room"}</Busy>
              </button>
            </>
          )}
        </div>
      )}
    </section>
  );
}
