"use client";

import Link from "next/link";
import { Busy } from "@/components/camp/brand";
import { useMemo, useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { ChevronDown, Lock, LockOpen, Minus, Plus, Search, Trash2, Upload } from "lucide-react";
import type { CsvError } from "@/lib/camp/csv";
import type { Gender, RoomBlock, RoomType, RoomWithOccupants } from "@/lib/camp/types";
import { InlineConfirm, Sheet } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { ErrorText, Field, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { assignPersonAction, deleteRoomAction, importRoomsAction, reserveRoomAction, saveRoomAction, unassignAction } from "../../actions";
import { MoveRooms } from "./MoveRooms";
import { Arrived, BedBar } from "./Beds";
import { PersonLink } from "@/components/camp/shell/PersonOnThisPage";

type Draft = { id: string | null; label: string; room_type_id: string; gender: Gender; capacity: number; block_id: string | null; floor: number | null };

const who = (g: Gender) => (g === "male" ? "Men" : "Women");
const bedsWord = (n: number) => `${n} ${n === 1 ? "bed" : "beds"}`;
const ghost =
  "cm-press inline-flex h-10 items-center gap-2 rounded-full border border-stone-border bg-white px-4 text-[13px] font-medium text-ink-black transition-colors hover:border-stone-muted";
const segment = (on: boolean) =>
  cn(
    "cm-press flex h-9 items-center gap-1.5 rounded-full px-3.5 text-[13px] font-medium transition-colors",
    on ? "bg-soot text-white" : "text-ink-black hover:bg-stone-rail",
  );

/**
 * Every room and who's in it, as one list grouped by who and room type, so
 * 100+ rooms stay scannable. Search finds a room or a person. A row opens the
 * room in a side panel to rename, resize, take people out or delete.
 */
export function AllRooms({ campId, rooms, roomTypes, blocks }: { campId: string; rooms: RoomWithOccupants[]; roomTypes: RoomType[]; blocks: RoomBlock[] }) {
  const toast = useToast();
  const [gender, setGender] = useState<"" | Gender>("");
  const [type, setType] = useState("");
  const [q, setQ] = useState("");
  const [draft, setDraft] = useState<Draft | null>(null);
  const [importing, setImporting] = useState(false);
  const [moving, setMoving] = useState<{ typeId: string; from: "male" | "female"; id: string } | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();

  const query = q.trim().toLowerCase();
  const shown = useMemo(
    () =>
      rooms.filter(
        (r) =>
          (!gender || r.gender === gender) &&
          (!type || r.room_type_id === type) &&
          (!query || r.label.toLowerCase().includes(query) || r.occupants.some((o) => o.full_name.toLowerCase().includes(query))),
      ),
    [rooms, gender, type, query],
  );
  // Room type, then its blocks, then floor by floor. Rooms sort by number.
  const groups = useMemo(() => {
    const byNumber = (x: RoomWithOccupants, y: RoomWithOccupants) => x.label.localeCompare(y.label, undefined, { numeric: true, sensitivity: "base" });
    return roomTypes
      .map((t) => ({ type: t, rooms: shown.filter((r) => r.room_type_id === t.id).sort(byNumber) }))
      .filter((g) => g.rooms.length > 0);
  }, [shown, roomTypes]);
  const editing = draft?.id ? rooms.find((r) => r.id === draft.id) : null;
  const total = shown.reduce((n, r) => n + r.capacity, 0);
  const free = shown.reduce((n, r) => n + Math.max(0, r.capacity - r.occupied), 0);
  const arrived = shown.reduce((n, r) => n + r.occupants.filter((o) => o.checked_in).length, 0);
  const count = (g: "" | Gender) => rooms.filter((r) => (!g || r.gender === g) && (!type || r.room_type_id === type)).length;

  if (!roomTypes.length) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-[12px] border border-stone-border bg-white p-6">
        <p className="text-[17px] font-medium">Add a room type first</p>
        <p className="max-w-prose text-[15px] leading-relaxed text-warm-gray">Rooms belong to a type, which sets the price and beds.</p>
        <Link prefetch={false} href="?tab=types" className={`${primaryButtonClass} h-11 px-5`}>
          Go to Room types
        </Link>
      </div>
    );
  }

  const newRoom = (g: "" | Gender = gender, t = type) => {
    const typeId = t || roomTypes[0].id;
    setDraft({ id: null, label: "", room_type_id: typeId, gender: g || "female", capacity: roomTypes.find((x) => x.id === typeId)?.capacity ?? 4, block_id: null, floor: null });
  };
  const close = () => {
    setDraft(null);
    setConfirmDelete(false);
    setError("");
  };
  const save = () =>
    draft &&
    start(async () => {
      setError("");
      const { id, ...input } = draft;
      const r = await saveRoomAction(campId, id, input);
      if (!r.ok) return setError(r.error);
      toast(id ? `${input.label} saved` : `${input.label} added`);
      close();
    });

  return (
    <div className="flex flex-col gap-5">
      {/* One switch, one menu, one search box; the two ways to add rooms on the right. */}
      <div className="flex flex-wrap items-center gap-2">
        <div role="group" aria-label="Women or men" className="flex flex-none gap-1 rounded-full border border-stone-border bg-white p-[3px]">
          {(
            [
              ["", "Everyone"],
              ["female", "Women"],
              ["male", "Men"],
            ] as const
          ).map(([id, label]) => (
            <button key={id || "all"} type="button" aria-pressed={gender === id} onClick={() => setGender(id)} className={segment(gender === id)}>
              {label}
              <span className={cn("tabular-nums", gender === id ? "text-stone-muted" : "text-warm-gray")}>{count(id)}</span>
            </button>
          ))}
        </div>
        {roomTypes.length > 1 && (
          <label className="relative flex-none">
            <span className="sr-only">Room type</span>
            <select
              value={type}
              onChange={(e) => setType(e.target.value)}
              className={cn(
                "h-[42px] max-w-[min(100%,300px)] cursor-pointer appearance-none truncate rounded-full border bg-white pr-10 pl-4 text-[13px] font-medium transition-colors hover:border-stone-muted",
                type ? "border-soot" : "border-stone-border",
              )}
            >
              <option value="">All room types</option>
              {roomTypes.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
            <ChevronDown className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-warm-gray" strokeWidth={1.7} aria-hidden="true" />
          </label>
        )}
        <label className="relative min-w-[150px] flex-1 md:max-w-[300px]">
          <span className="sr-only">Find a room or a person</span>
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-ash-gray" strokeWidth={1.7} aria-hidden="true" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Room or person"
            className="h-[42px] w-full rounded-full border border-stone-border bg-white pr-4 pl-10 text-[13px] placeholder:text-ash-gray focus-visible:border-cyan-edge"
          />
        </label>
        <span className="ml-auto flex gap-2 max-md:w-full">
          <button type="button" onClick={() => setImporting(true)} className={cn(ghost, "max-md:flex-1 max-md:justify-center")}>
            <Upload className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Import
          </button>
          <button type="button" onClick={() => newRoom()} className={cn(ghost, "max-md:flex-1 max-md:justify-center")}>
            <Plus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> Add a room
          </button>
        </span>
      </div>

      {rooms.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-4 gap-y-1 text-[13px] text-warm-gray tabular-nums" aria-live="polite">
          <span>
            <strong className="font-semibold text-ink-black">{shown.length}</strong> {shown.length === 1 ? "room" : "rooms"}
          </span>
          <span>
            <strong className="font-semibold text-ink-black">{total}</strong> beds
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#2a6db0] text-[10px] font-semibold text-white" aria-hidden="true">M</span> Men
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-flex h-4 w-4 items-center justify-center rounded-full bg-[#8a3f86] text-[10px] font-semibold text-white" aria-hidden="true">W</span> Women
          </span>
          <span>
            <strong className="font-semibold text-ink-black">{free}</strong> free beds
          </span>
          <span className="flex items-center gap-1.5">
            <span className="h-[9px] w-[9px] rounded-full bg-[#2f9d2f]" aria-hidden="true" />
            <strong className="font-semibold text-ink-black">{arrived}</strong> arrived
          </span>
        </p>
      )}

      {shown.length === 0 ? (
        rooms.length === 0 ? (
          <div className="flex flex-col items-start gap-3 rounded-[12px] border border-stone-border bg-white p-6">
            <p className="text-[17px] font-medium">No rooms yet</p>
            <p className="max-w-prose text-[15px] leading-relaxed text-warm-gray">
              Rooms appear here when someone starts a group, and Place everyone makes the rest. At the venue, open a room and type its real number.
            </p>
            <span className="flex flex-wrap gap-2">
              <Link prefetch={false} href="?tab=assign" className={`${primaryButtonClass} h-11 px-5`}>
                Place people
              </Link>
              <button type="button" onClick={() => setImporting(true)} className={cn(ghost, "h-11")}>
                <Upload className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Import a list
              </button>
            </span>
          </div>
        ) : (
          <p className="rounded-[12px] border border-dashed border-stone-muted px-4 py-5 text-sm text-warm-gray">
            {query ? <>No room or person matches &ldquo;{q}&rdquo;.</> : "No rooms of this kind yet."}
          </p>
        )
      ) : (
        groups.map((g) => {
          return (
            <section key={g.type.id} aria-labelledby={`g-${g.type.id}`} className="flex flex-col gap-4">
              <div className="flex items-center justify-between gap-3 px-1">
                <h2 id={`g-${g.type.id}`} className="font-display text-[24px] leading-tight">
                  {g.type.name}
                </h2>
                <button
                  type="button"
                  onClick={() => newRoom("", g.type.id)}
                  aria-label={`Add a room to ${g.type.name}`}
                  className="cm-press -mr-2 inline-flex h-8 flex-none items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-cyan-deep hover:bg-cyan-tint"
                >
                  <Plus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> Add
                </button>
              </div>
              {blockRuns(g.rooms).map((run) => (
                <Building
                  key={run.id ?? "none"}
                  name={run.name}
                  rooms={run.rooms}
                  onOpen={(r) => setDraft({ id: r.id, label: r.label, room_type_id: r.room_type_id, gender: r.gender, capacity: r.capacity, block_id: r.block_id, floor: r.floor })}
                />
              ))}
            </section>
          );
        })
      )}

      {moving && <MoveRooms key={moving.id} roomTypeId={moving.typeId} from={moving.from} start={[moving.id]} onClose={() => setMoving(null)} />}
      <Sheet
        open={!!draft}
        onClose={close}
        title={draft?.id ? editing?.label || draft.label || "Room" : "Add a room"}
        subtitle={editing ? `${who(editing.gender)} · ${editing.room_type_name}${editing.block_name ? ` · ${editing.block_name}` : ""}${editing.floor ? ` · ${floorName(editing.floor)}` : ""}` : undefined}
        footer={
          !confirmDelete && (
            <>
              <button type="button" onClick={close} className="cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium">
                Cancel
              </button>
              <button type="button" onClick={save} disabled={pending || !draft?.label.trim()} className={`${primaryButtonClass} flex-1`}>
                <Busy pending={pending} text="Saving…">
                  {draft?.id ? "Save" : "Add room"}
                </Busy>
              </button>
            </>
          )
        }
      >
        {draft && (
          <>
            {editing && (
              <div className="flex flex-col gap-2 rounded-[12px] bg-stone-rail p-4">
                <span className="flex items-baseline justify-between text-[13px] tabular-nums">
                  <span>
                    <strong className="font-semibold">{editing.occupied}</strong> of {editing.capacity} beds taken
                  </span>
                  <span className="text-warm-gray">
                    {editing.occupants.filter((o) => o.checked_in).length} arrived
                  </span>
                </span>
                <BedBar capacity={editing.capacity} taken={editing.occupied} arrived={editing.occupants.filter((o) => o.checked_in).length} />
              </div>
            )}
            {editing && (
              <section className="flex items-start gap-3 rounded-[12px] border border-stone-border p-4">
                <Lock className={cn("mt-0.5 h-[18px] w-[18px] flex-none", editing.reserved_at ? "text-ink-black" : "text-ash-gray")} strokeWidth={1.7} aria-hidden="true" />
                <span className="flex flex-1 flex-col gap-0.5">
                  <strong className="text-sm font-semibold">{editing.reserved_at ? "Reserved" : "Open to everyone"}</strong>
                  <span className="text-[13px] leading-snug text-warm-gray">
                    {editing.reserved_at
                      ? "Only coordinators put people in this room."
                      : "Reserve it and only coordinators can put people in it."}
                  </span>
                </span>
                <button
                  type="button"
                  disabled={pending}
                  onClick={() =>
                    start(async () => {
                      const next = !editing.reserved_at;
                      const r = await reserveRoomAction(editing.id, next);
                      toast(r.ok ? `${editing.label} ${next ? "reserved" : "opened"}` : r.error, { tone: r.ok ? "ok" : "error" });
                    })
                  }
                  className="cm-press inline-flex h-11 flex-none items-center gap-1.5 rounded-full border border-stone-border bg-white px-4 text-[13px] font-medium"
                >
                  {editing.reserved_at ? <LockOpen className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> : <Lock className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />}
                  {editing.reserved_at ? "Open it" : "Reserve"}
                </button>
              </section>
            )}
            {editing && (
              <button
                type="button"
                onClick={() => {
                  setMoving({ typeId: editing.room_type_id, from: editing.gender, id: editing.id });
                  close();
                }}
                className="cm-press self-start rounded-full border border-stone-border bg-white px-4 py-2.5 text-[13px] font-medium"
              >
                Move this room to {editing.gender === "male" ? "women" : "men"}
              </button>
            )}
            {editing && editing.occupants.length > 0 && (
              <section className="flex flex-col">
                <h3 className="mb-1 text-[13px] font-semibold">In this room</h3>
                {editing.occupants.map((o) => (
                  <div key={o.registration_id} className="flex min-h-12 items-center gap-3 border-t border-stone-border text-sm">
                    {/* The same person panel as People and Requests. */}
                    <PersonLink id={o.registration_id} className="flex flex-1 items-center gap-1.5 underline-offset-[3px] hover:underline">
                      <Arrived on={!!o.checked_in} />
                      {o.full_name}
                    </PersonLink>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const r = await unassignAction(o.registration_id);
                          if (!r.ok) return toast(r.error, { tone: "error" });
                          toast(`${o.full_name.split(" ")[0]} taken out of ${editing.label}`, {
                            action: {
                              label: "Undo",
                              run: () =>
                                start(async () => {
                                  const u = await assignPersonAction(editing.id, o.registration_id);
                                  toast(u.ok ? "Undone" : u.error, { tone: u.ok ? "ok" : "error" });
                                }),
                            },
                          });
                        })
                      }
                      className="cm-press h-9 rounded-full border border-stone-border bg-white px-3.5 text-[13px] font-medium"
                    >
                      Take out
                    </button>
                  </div>
                ))}
              </section>
            )}
            {editing ? (
              <details className="group rounded-[12px] border border-stone-border">
                <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 px-4 text-sm font-medium [&::-webkit-details-marker]:hidden">
                  <span className="flex min-w-0 flex-col">
                    Room details
                    <span className="truncate text-[13px] font-normal text-warm-gray">
                      {draft.label || editing.label} · {who(draft.gender)} · {draft.floor ? floorName(draft.floor) : "Floor not set"} · {bedsWord(draft.capacity)}
                    </span>
                  </span>
                  <ChevronDown className="h-4 w-4 flex-none text-warm-gray transition-transform duration-200 group-open:rotate-180" strokeWidth={1.7} aria-hidden="true" />
                </summary>
                <div className="flex flex-col gap-5 border-t border-stone-border px-4 py-4">
            <Field label="Name or number">
                    <input autoFocus={!draft.id} className={inputClass} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="A03" />
                  </Field>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="Room type">
                      <select
                        className={inputClass}
                        value={draft.room_type_id}
                        onChange={(e) => setDraft({ ...draft, room_type_id: e.target.value, block_id: null, capacity: draft.id ? draft.capacity : roomTypes.find((t) => t.id === e.target.value)?.capacity ?? draft.capacity })}
                      >
                        {roomTypes.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.name}
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field label="For">
                      <select className={inputClass} value={draft.gender} onChange={(e) => setDraft({ ...draft, gender: e.target.value as Gender })}>
                        <option value="female">Women</option>
                        <option value="male">Men</option>
                      </select>
                    </Field>
                  </div>
                  {blocks.some((b) => b.room_type_id === draft.room_type_id) && (
                    <Field label="Block">
                      <select className={inputClass} value={draft.block_id ?? ""} onChange={(e) => setDraft({ ...draft, block_id: e.target.value || null })}>
                        <option value="">No block</option>
                        {blocks
                          .filter((b) => b.room_type_id === draft.room_type_id)
                          .map((b) => (
                            <option key={b.id} value={b.id}>
                              {b.name}
                            </option>
                          ))}
                      </select>
                    </Field>
                  )}
                  <Field label="Floor" hint="1 is the ground floor, which is men only.">
                    <select className={inputClass} value={draft.floor ?? ""} onChange={(e) => setDraft({ ...draft, floor: e.target.value ? Number(e.target.value) : null })}>
                      <option value="">Not set</option>
                      {[1, 2, 3, 4, 5, 6].map((n) => (
                        <option key={n} value={n}>
                          {floorName(n)}
                        </option>
                      ))}
                    </select>
                  </Field>
                  <div className="flex flex-col gap-1.5">
                    <span className="text-sm font-medium" id="beds-label">
                      Beds
                    </span>
                    <span className="flex flex-wrap items-center gap-3">
                      <Stepper
                        labelledBy="beds-label"
                        value={draft.capacity}
                        min={Math.max(1, editing?.occupied ?? 1)}
                        max={100}
                        onChange={(capacity) => setDraft({ ...draft, capacity })}
                      />
                      {editing && editing.occupied > 0 && <span className="text-[13px] text-warm-gray">Can&apos;t go below the {editing.occupied} already in it.</span>}
                    </span>
                  </div>
                </div>
              </details>
            ) : (
              <>
            <Field label="Name or number">
              <input autoFocus={!draft.id} className={inputClass} value={draft.label} onChange={(e) => setDraft({ ...draft, label: e.target.value })} placeholder="A03" />
            </Field>
            <div className="grid grid-cols-2 gap-3">
              <Field label="Room type">
                <select
                  className={inputClass}
                  value={draft.room_type_id}
                  onChange={(e) => setDraft({ ...draft, room_type_id: e.target.value, block_id: null, capacity: draft.id ? draft.capacity : roomTypes.find((t) => t.id === e.target.value)?.capacity ?? draft.capacity })}
                >
                  {roomTypes.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="For">
                <select className={inputClass} value={draft.gender} onChange={(e) => setDraft({ ...draft, gender: e.target.value as Gender })}>
                  <option value="female">Women</option>
                  <option value="male">Men</option>
                </select>
              </Field>
            </div>
            {blocks.some((b) => b.room_type_id === draft.room_type_id) && (
              <Field label="Block">
                <select className={inputClass} value={draft.block_id ?? ""} onChange={(e) => setDraft({ ...draft, block_id: e.target.value || null })}>
                  <option value="">No block</option>
                  {blocks
                    .filter((b) => b.room_type_id === draft.room_type_id)
                    .map((b) => (
                      <option key={b.id} value={b.id}>
                        {b.name}
                      </option>
                    ))}
                </select>
              </Field>
            )}
            <Field label="Floor" hint="1 is the ground floor, which is men only.">
              <select className={inputClass} value={draft.floor ?? ""} onChange={(e) => setDraft({ ...draft, floor: e.target.value ? Number(e.target.value) : null })}>
                <option value="">Not set</option>
                {[1, 2, 3, 4, 5, 6].map((n) => (
                  <option key={n} value={n}>
                    {floorName(n)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium" id="beds-label">
                Beds
              </span>
              <span className="flex flex-wrap items-center gap-3">
                <Stepper
                  labelledBy="beds-label"
                  value={draft.capacity}
                  min={1}
                  max={100}
                  onChange={(capacity) => setDraft({ ...draft, capacity })}
                />
              </span>
            </div>
              </>
            )}
            <ErrorText>{error}</ErrorText>
            {editing &&
              (confirmDelete ? (
                <InlineConfirm
                  question={`Delete ${editing.label}?`}
                  detail={editing.occupied ? `${editing.occupied} ${editing.occupied === 1 ? "person goes" : "people go"} back to waiting for a room.` : undefined}
                  confirmLabel="Yes, delete"
                  pending={pending}
                  onCancel={() => setConfirmDelete(false)}
                  onConfirm={() =>
                    start(async () => {
                      const r = await deleteRoomAction(editing.id);
                      if (!r.ok) return setError(r.error);
                      toast(`${editing.label} deleted`);
                      close();
                    })
                  }
                />
              ) : (
                <button type="button" onClick={() => setConfirmDelete(true)} className="mt-2 inline-flex min-h-10 items-center gap-1.5 self-start text-sm text-warm-gray hover:text-ink-black">
                  <Trash2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Delete this room
                </button>
              ))}
          </>
        )}
      </Sheet>

      <ImportRooms open={importing} onClose={() => setImporting(false)} campId={campId} roomTypes={roomTypes} />
    </div>
  );
}

/** Rooms split into runs by block, in the order blocks first appear; rooms with no block come last. */
export function blockRuns<R extends RoomWithOccupants>(rooms: R[]) {
  const runs = new Map<string, { id: string | null; name: string | null; rooms: R[] }>();
  for (const r of rooms) {
    const key = r.block_id ?? "";
    if (!runs.has(key)) runs.set(key, { id: r.block_id, name: r.block_name, rooms: [] });
    runs.get(key)!.rooms.push(r);
  }
  return [...runs.values()].sort((a, b) => (a.id ? 0 : 1) - (b.id ? 0 : 1) || (a.name ?? "").localeCompare(b.name ?? ""));
}

const floorName = (n: number | null) => (n == null ? "Floor not set" : n === 1 ? "Ground floor" : `${n}${n === 2 ? "nd" : n === 3 ? "rd" : "th"} floor`);

/** A block's rooms split by floor, lowest first; rooms without a floor come last. */
function floorRuns(rooms: RoomWithOccupants[]) {
  const runs = new Map<number | null, { floor: number | null; rooms: RoomWithOccupants[] }>();
  for (const r of rooms) {
    if (!runs.has(r.floor)) runs.set(r.floor, { floor: r.floor, rooms: [] });
    runs.get(r.floor)!.rooms.push(r);
  }
  return [...runs.values()].sort((a, b) => (a.floor ?? 99) - (b.floor ?? 99));
}

/** A floor's rooms as runs of one sex, in room-number order, so a change from men to women shows as a new group. */
function genderRuns(rooms: RoomWithOccupants[]) {
  const sorted = [...rooms].sort((a, b) => a.label.localeCompare(b.label, undefined, { numeric: true, sensitivity: "base" }));
  const runs: { gender: Gender; rooms: RoomWithOccupants[] }[] = [];
  for (const r of sorted) {
    const last = runs[runs.length - 1];
    if (last && last.gender === r.gender) last.rooms.push(r);
    else runs.push({ gender: r.gender, rooms: [r] });
  }
  return runs;
}

const MEN = "#2a6db0"; // 4.9:1 on white, so the white M on it is readable
const WOMEN = "#8a3f86";

/**
 * One block drawn as a building seen from the side: the top floor at the
 * top, the ground floor at the bottom, standing on a base line. Each floor is
 * a band with its name and counts on the left and its rooms along it, so a
 * floor can be found at a glance, on a phone too (the name sits above the rooms).
 */
export function Building<R extends RoomWithOccupants>({
  name,
  rooms,
  onOpen,
  mark,
  action = "Open to edit.",
}: {
  name: string | null;
  rooms: R[];
  onOpen: (r: R) => void;
  /** Something to show in a room's corner (Keys: a key once it's handed out), with words for screen readers. */
  mark?: (r: R) => { node: React.ReactNode; words: string } | null;
  action?: string;
}) {
  const floors = floorRuns(rooms).sort((a, b) => (b.floor ?? 0) - (a.floor ?? 0));
  const free = rooms.reduce((n, r) => n + Math.max(0, r.capacity - r.occupied), 0);
  return (
    <div className="overflow-hidden rounded-[16px] border border-stone-border bg-white shadow-seline-card">
      <header className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-stone-border bg-stone-rail/70 px-4 py-3.5 md:px-5">
        <h3 className="text-[17px] font-medium">{name ?? "Rooms without a block"}</h3>
        <p className="text-[13px] text-warm-gray tabular-nums">
          {rooms.length} {rooms.length === 1 ? "room" : "rooms"} · {bedsWord(free)} free
        </p>
      </header>
      {floors.map((fl) => {
        const flFree = fl.rooms.reduce((n, r) => n + Math.max(0, r.capacity - r.occupied), 0);
        return (
          <section
            key={fl.floor ?? "none"}
            aria-label={floorName(fl.floor)}
            className={cn(
              "grid gap-4 border-t border-stone-border px-4 py-5 first-of-type:border-t-0 md:grid-cols-[150px_1fr] md:gap-6 md:px-5",
              fl.floor === 1 && "bg-stone-rail/60",
            )}
          >
            <div className="flex flex-col gap-0.5 md:pt-0.5">
              <h4 className="font-display text-[22px] leading-tight">{floorName(fl.floor)}</h4>
              <p className="text-[13px] text-warm-gray tabular-nums">
                {fl.rooms.length} {fl.rooms.length === 1 ? "room" : "rooms"} · <strong className="font-medium text-ink-black">{flFree} free</strong>
              </p>
            </div>
            <div className="flex flex-col gap-4">
              {genderRuns(fl.rooms).map((run, i) => (
                <div key={i} className="flex flex-col gap-2">
                  <p className="flex items-center gap-2 text-[13px] font-medium">
                    <span className="inline-flex h-5 w-5 items-center justify-center rounded-full text-[11px] font-semibold text-white" style={{ background: run.gender === "male" ? MEN : WOMEN }} aria-hidden="true">
                      {run.gender === "male" ? "M" : "W"}
                    </span>
                    {run.gender === "male" ? "Men" : "Women"}
                    <span className="font-normal text-warm-gray tabular-nums">
                      {run.rooms.length} {run.rooms.length === 1 ? "room" : "rooms"}
                    </span>
                  </p>
                  <ul className="grid grid-cols-[repeat(auto-fill,minmax(84px,1fr))] gap-2 md:grid-cols-[repeat(auto-fill,92px)]">
                    {run.rooms.map((r) => (
                      <li key={r.id}>
                        <RoomTile room={r} onOpen={() => onOpen(r as R)} mark={mark?.(r as R) ?? null} action={action} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          </section>
        );
      })}
      <div aria-hidden="true" className="h-1.5 bg-stone-muted" />
    </div>
  );
}

/**
 * A room on its floor: the number and one dot per bed, in one row. A filled
 * dot is taken (blue for men, plum for women), green has arrived, a ring is
 * free. Names live in the tooltip and the side panel, not on the plan.
 */
function RoomTile({
  room: r,
  onOpen,
  mark = null,
  action = "Open to edit.",
}: {
  room: RoomWithOccupants;
  onOpen: () => void;
  mark?: { node: React.ReactNode; words: string } | null;
  action?: string;
}) {
  const men = r.gender === "male";
  const colour = men ? MEN : WOMEN;
  const arrived = r.occupants.filter((o) => o.checked_in).length;
  const people = r.occupants.map((o) => o.full_name).join(", ");
  return (
    <button
      type="button"
      onClick={onOpen}
      title={people || undefined}
      aria-label={`${r.label}, ${r.reserved_at ? "reserved, " : ""}${men ? "men" : "women"}, ${r.occupied} of ${r.capacity} beds taken${arrived ? `, ${arrived} arrived` : ""}${people ? `: ${people}` : ""}${mark ? `. ${mark.words}` : ""}. ${action}`}
      className="cm-press relative flex aspect-square w-full flex-col items-center justify-center gap-2 rounded-[10px] border border-stone-border bg-white px-2 py-2.5 transition-colors duration-150 hover:border-ink-black focus-visible:ring-2 focus-visible:ring-cyan-signal focus-visible:outline-none"
    >
      {r.reserved_at && <Lock className="absolute top-1.5 left-1.5 h-3 w-3" strokeWidth={2.2} aria-hidden="true" />}
      {mark && (
        <span className="absolute top-1.5 right-1.5" aria-hidden="true">
          {mark.node}
        </span>
      )}
      <span className="text-[14px] leading-none font-medium tabular-nums whitespace-nowrap">{r.label}</span>
      {/* One row up to 6 beds; bigger rooms split evenly (8 is 4 and 4) so no dot is left alone on a line. */}
      <span className="grid justify-center gap-[3px]" style={{ gridTemplateColumns: `repeat(${r.capacity <= 6 ? r.capacity : Math.ceil(Math.min(r.capacity, 16) / 2)}, 7px)` }} aria-hidden="true">
        {Array.from({ length: Math.min(r.capacity, 16) }, (_, i) => {
          const o = r.occupants[i];
          return (
            <span
              key={i}
              className="h-[7px] w-[7px] rounded-full"
              style={o ? { background: o.checked_in ? "#2f9d2f" : colour } : { boxShadow: `inset 0 0 0 1.25px ${colour}`, opacity: 0.8 }}
            />
          );
        })}
      </span>
    </button>
  );
}

export function Stepper({ value, min, max, onChange, labelledBy, label = "Number" }: { value: number; min: number; max: number; onChange: (n: number) => void; labelledBy?: string; label?: string }) {
  return (
    <span role="group" aria-labelledby={labelledBy} aria-label={labelledBy ? undefined : label} className="inline-flex w-max items-center rounded-full border border-stone-muted bg-white">
      <button type="button" aria-label="One fewer" disabled={value <= min} onClick={() => onChange(value - 1)} className="cm-press flex h-11 w-11 items-center justify-center disabled:opacity-30">
        <Minus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </button>
      <input
        inputMode="numeric"
        aria-labelledby={labelledBy}
        aria-label={labelledBy ? undefined : label}
        value={value}
        onChange={(e) => {
          const n = Number(e.target.value.replace(/\D/g, ""));
          if (Number.isFinite(n)) onChange(Math.min(max, Math.max(0, n)));
        }}
        className="h-11 w-12 bg-transparent text-center text-[17px] tabular-nums"
      />
      <button type="button" aria-label="One more" disabled={value >= max} onClick={() => onChange(value + 1)} className="cm-press flex h-11 w-11 items-center justify-center disabled:opacity-30">
        <Plus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
      </button>
    </span>
  );
}

export function ImportRooms({ open, onClose, campId, roomTypes }: { open: boolean; onClose: () => void; campId: string; roomTypes: RoomType[] }) {
  const toast = useToast();
  const [errors, setErrors] = useState<CsvError[]>([]);
  const [pending, start] = useOneAtATime();
  return (
    <Sheet open={open} onClose={onClose} title="Import rooms" subtitle="A spreadsheet saved as CSV">
      <p className="text-sm leading-relaxed">
        Columns: <strong className="font-semibold">label, room type, gender, beds</strong>. Room types: {roomTypes.map((t) => t.name).join(", ")}.
      </p>
      <label className={cn(primaryButtonClass, "cursor-pointer", pending && "opacity-60")}>
        <Upload className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
        <Busy pending={pending} text="Checking…">Choose a file</Busy>
        <input
          type="file"
          accept=".csv,text/csv"
          className="sr-only"
          disabled={pending}
          onChange={(e) => {
            const file = e.target.files?.[0];
            e.target.value = "";
            if (!file) return;
            setErrors([]);
            start(async () => {
              const r = await importRoomsAction(campId, await file.text());
              if (!r.ok) return setErrors([{ line: 0, message: r.error }]);
              if (r.data.errors.length) return setErrors(r.data.errors);
              toast(`Imported ${r.data.created} rooms`);
              onClose();
            });
          }}
        />
      </label>
      {errors.length > 0 && (
        <div role="alert" className="flex flex-col gap-2 rounded-[12px] border border-stone-border p-4 text-sm">
          <p className="font-semibold">Nothing was imported. Fix these first:</p>
          <ul className="max-h-60 overflow-y-auto">
            {errors.map((err, i) => (
              <li key={i}>
                {err.line > 0 && <span className="tabular-nums">Line {err.line}: </span>}
                {err.message}
              </li>
            ))}
          </ul>
        </div>
      )}
    </Sheet>
  );
}
