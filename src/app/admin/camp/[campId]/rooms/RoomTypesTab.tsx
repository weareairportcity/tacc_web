"use client";

import { Busy } from "@/components/camp/brand";
import { useEffect, useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { CircleSlash, Infinity as InfinityIcon, Pencil, Plus, Trash2 } from "lucide-react";
import { formatCedis, pesewasToCedisInput } from "@/lib/camp/money";
import type { Gender, RoomBlock, RoomType } from "@/lib/camp/types";
import { InlineConfirm, Sheet } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { ErrorText, Field, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { placesLeft, remainingBeds } from "@/components/camp/places";
import { deleteRoomBlockAction, deleteRoomTypeAction, saveRoomBlockAction, saveRoomTypeAction, setPlacesLeftAction, planPlacesAction, applyPlacesAction } from "../../actions";
import type { PlacesPlan } from "@/lib/camp/rooms";
import { Stepper } from "./AllRooms";
import { MoveRooms } from "./MoveRooms";

const ghost =
  "cm-press inline-flex h-10 items-center gap-2 rounded-full border border-stone-border bg-white px-4 text-[13px] font-medium text-ink-black transition-colors hover:border-stone-muted";
const who = (g: Gender) => (g === "male" ? "Men" : "Women");
const placesOf = (t: RoomType, g: Gender) => placesLeft(g === "male" ? t.places_male : t.places_female);
const totalOf = (t: RoomType, g: Gender) => placesLeft(g === "male" ? t.total_male : t.total_female);
const takenOf = (t: RoomType, g: Gender) => Number((g === "male" ? t.taken_male : t.taken_female) ?? 0);

type Venue = "plenty" | "total" | "few" | "none";
const venueOf = (left: number | null, total: number | null): Venue =>
  left === null ? "plenty" : total != null ? "total" : left === 0 ? "none" : "few";

/**
 * Room types and how many places the venue says are left, per gender. They
 * can type remaining places, or how many rooms there are (beds = rooms ×
 * beds a room, minus people who have fully paid). Remaining counts down as
 * people pay; at 0 it shows Full.
 */
export function RoomTypesTab({ campId, roomTypes, blocks }: { campId: string; roomTypes: RoomType[]; blocks: RoomBlock[] }) {
  const toast = useToast();
  const [places, setPlaces] = useState<{ type: RoomType; gender: Gender } | null>(null);
  const [move, setMove] = useState<{ typeId: string; from: Gender; suggest: number } | null>(null);
  const [edit, setEdit] = useState<{ id: string | null; name: string; price: string; capacity: number; subtext: string } | null>(null);
  const [blockEdit, setBlockEdit] = useState<{ type: RoomType; id: string | null; name: string } | null>(null);
  const [pending, start] = useOneAtATime();

  /** Saves what the venue said, with Undo back to what it was. */
  const savePlaces = (type: RoomType, gender: Gender, value: number | null, total: number | null, asRooms = false) =>
    start(async () => {
      const beforeLeft = placesOf(type, gender);
      const beforeTotal = totalOf(type, gender);
      const r = await setPlacesLeftAction(type.id, gender, value, total, asRooms);
      if (!r.ok) return toast(r.error, { tone: "error" });
      const beds = asRooms && total != null ? total * type.capacity : total;
      const left = beds != null ? Math.max(0, beds - takenOf(type, gender)) : value;
      toast(`${type.name} · ${who(gender)}: ${left === null ? "no limit" : left === 0 ? "full" : beds != null ? `${left} of ${beds} beds left` : `${left} left`}`, {
        action: {
          label: "Undo",
          run: () =>
            start(async () => {
              const u = await setPlacesLeftAction(type.id, gender, beforeLeft, beforeTotal);
              toast(u.ok ? "Undone" : u.error, { tone: u.ok ? "ok" : "error" });
            }),
        },
      });
      setPlaces(null);
    });
  const add = () => setEdit({ id: null, name: "", price: "", capacity: 4, subtext: "" });

  return (
    <div className="flex flex-col gap-5">
      {roomTypes.length === 0 ? (
        <div className="flex flex-col items-start gap-3 rounded-[12px] border border-stone-border bg-white p-6">
          <p className="text-[17px] font-medium">No room types yet</p>
          <p className="max-w-prose text-[15px] leading-relaxed text-warm-gray">
            A room type is what people choose when they register, like &ldquo;Hostel&rdquo; or &ldquo;Two in a room with AC&rdquo;. It sets the price and how many beds a room has.
          </p>
          <button type="button" onClick={add} className={`${primaryButtonClass} h-11 px-5`}>
            <Plus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> Add a room type
          </button>
        </div>
      ) : (
        <>
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="max-w-prose text-[14px] leading-relaxed text-warm-gray">
              What people choose when they register. The number you set is the truth: change it and you choose which rooms to add or remove to match. Remaining beds count down as people pay in full.
            </p>
            <button type="button" onClick={add} className={ghost}>
              <Plus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> Add a room type
            </button>
          </div>
          <ul className="grid gap-4 md:grid-cols-2">
            {roomTypes.map((t) => (
              <li key={t.id} className="flex flex-col rounded-[12px] border border-stone-border bg-white shadow-seline-card">
                <div className="flex items-start justify-between gap-3 px-5 pt-5">
                  <div className="min-w-0">
                    <h2 className="font-display text-[22px] leading-tight text-balance">{t.name}</h2>
                    {t.subtext?.trim() ? <p className="mt-1 text-[14px] leading-snug text-warm-gray">{t.subtext.trim()}</p> : null}
                  </div>
                  <button
                    type="button"
                    onClick={() => setEdit({ id: t.id, name: t.name, price: pesewasToCedisInput(t.price_pesewas), capacity: t.capacity, subtext: t.subtext ?? "" })}
                    aria-label={`Edit ${t.name}`}
                    className={cn(ghost, "h-9 flex-none px-3.5")}
                  >
                    <Pencil className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" /> Edit
                  </button>
                </div>
                <dl className="flex gap-8 px-5 pt-3 pb-5">
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-[12px] text-warm-gray">Price</dt>
                    <dd className="font-display text-[26px] leading-none tabular-nums">{formatCedis(t.price_pesewas).replace(/\.00$/, "")}</dd>
                  </div>
                  <div className="flex flex-col gap-0.5">
                    <dt className="text-[12px] text-warm-gray">Beds a room</dt>
                    <dd className="font-display text-[26px] leading-none tabular-nums">{t.capacity}</dd>
                  </div>
                </dl>
                <div className="flex flex-col gap-2 border-t border-stone-border px-5 py-3.5">
                  <span className="flex items-center justify-between gap-3">
                    <span className="text-[12px] text-warm-gray">Blocks</span>
                    <button
                      type="button"
                      onClick={() => setBlockEdit({ type: t, id: null, name: "" })}
                      aria-label={`Add a block to ${t.name}`}
                      className="cm-press -mr-2 inline-flex h-8 items-center gap-1 rounded-full px-2.5 text-[13px] font-medium text-cyan-deep hover:bg-cyan-tint"
                    >
                      <Plus className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> Add block
                    </button>
                  </span>
                  {blocks.filter((b) => b.room_type_id === t.id).length === 0 ? (
                    <p className="text-[13px] text-warm-gray">No blocks yet. Rooms of this type aren&apos;t grouped.</p>
                  ) : (
                    <ul className="flex flex-wrap gap-2">
                      {blocks
                        .filter((b) => b.room_type_id === t.id)
                        .map((b) => (
                          <li key={b.id}>
                            <button
                              type="button"
                              onClick={() => setBlockEdit({ type: t, id: b.id, name: b.name })}
                              aria-label={`Edit ${b.name}`}
                              className="cm-press inline-flex h-9 items-center gap-1.5 rounded-full border border-stone-border bg-white px-3.5 text-[13px] font-medium hover:border-stone-muted"
                            >
                              {b.name}
                              <Pencil className="h-3 w-3 text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
                            </button>
                          </li>
                        ))}
                    </ul>
                  )}
                </div>
                <ul className="mt-auto border-t border-stone-border">
                  {(["female", "male"] as const).map((g) => {
                    const n = remainingBeds(t, g);
                    const total = totalOf(t, g);
                    const taken = takenOf(t, g);
                    return (
                      <li key={g} className="flex min-h-14 items-center gap-3 border-t border-stone-border px-5 py-2 text-sm first:border-t-0">
                        <span className="w-14 flex-none font-medium">{who(g)}</span>
                        <span className="flex-1">
                          {n === null ? (
                            <span className="inline-flex items-center gap-1.5 text-warm-gray">
                              <InfinityIcon className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> No limit
                            </span>
                          ) : n === 0 ? (
                            <span className="inline-flex items-center gap-1.5 font-medium">
                              <CircleSlash className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                              {fullLine(taken, total)}
                            </span>
                          ) : total != null ? (
                            <span className="inline-flex items-center gap-2 font-medium">
                              <span className="cm-pulse h-[7px] w-[7px] rounded-full bg-cyan-signal" aria-hidden="true" />
                              <span className="tabular-nums">{`${n} of ${total} beds left`}</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-2 font-medium">
                              <span className="cm-pulse h-[7px] w-[7px] rounded-full bg-cyan-signal" aria-hidden="true" />
                              <span className="tabular-nums">{`Only ${n} ${n === 1 ? "place" : "places"} left`}</span>
                            </span>
                          )}
                        </span>
                        <button
                          type="button"
                          onClick={() => setMove({ typeId: t.id, from: g, suggest: 0 })}
                          aria-label={`Move ${who(g).toLowerCase()}'s rooms in ${t.name} to ${g === "male" ? "women" : "men"}`}
                          className="cm-press h-9 flex-none rounded-full px-3 text-[13px] font-medium text-warm-gray hover:bg-stone-canvas hover:text-soot"
                        >
                          Move
                        </button>
                        <button
                          type="button"
                          onClick={() => setPlaces({ type: t, gender: g })}
                          aria-label={`Change places left for ${who(g).toLowerCase()} in ${t.name}`}
                          className="cm-press -mr-2 h-9 flex-none rounded-full px-3 text-[13px] font-medium text-cyan-deep hover:bg-cyan-tint"
                        >
                          Change
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </li>
            ))}
          </ul>
        </>
      )}

      {places && (
        <PlacesSheet
          key={`${places.type.id}.${places.gender}`}
          type={places.type}
          gender={places.gender}
          pending={pending}
          blocks={blocks.filter((b) => b.room_type_id === places.type.id)}
          onClose={() => setPlaces(null)}
          onSave={(value, total, asRooms) => savePlaces(places.type, places.gender, value, total, asRooms)}
          onMove={(suggest) => {
            setMove({ typeId: places.type.id, from: places.gender === "male" ? "female" : "male", suggest });
            setPlaces(null);
          }}
        />
      )}
      {move && <MoveRooms key={`${move.typeId}.${move.from}`} roomTypeId={move.typeId} from={move.from} suggest={move.suggest} onClose={() => setMove(null)} />}
      {blockEdit && <BlockSheet key={`${blockEdit.type.id}.${blockEdit.id ?? "new"}`} draft={blockEdit} onClose={() => setBlockEdit(null)} />}
      {edit && <EditTypeSheet campId={campId} draft={edit} onClose={() => setEdit(null)} canDelete={!!edit.id} />}
    </div>
  );
}

function countWord(n: number, one: string, many: string) {
  return `${n} ${n === 1 ? one : many}`;
}

function fullLine(taken: number, total: number | null) {
  if (taken === 0) return total != null ? "Full" : "Full. Can't be picked";
  const people = countWord(taken, "person", "people");
  const over = total != null ? taken - total : 0;
  return over > 0 ? `Full · ${people} · ${over} over` : `Full · ${people}`;
}

function PlacesSheet({
  type,
  gender,
  pending: busyOutside,
  blocks,
  onClose,
  onSave,
  onMove,
}: {
  type: RoomType;
  gender: Gender;
  pending: boolean;
  blocks: RoomBlock[];
  onMove: (rooms: number) => void;
  onClose: () => void;
  onSave: (value: number | null, total: number | null, asRooms?: boolean) => void;
}) {
  const current = placesOf(type, gender);
  const currentTotal = totalOf(type, gender);
  const taken = takenOf(type, gender);
  const bedsARoom = type.capacity;
  const roomsFromTotal = currentTotal != null && bedsARoom > 0 ? Math.max(1, Math.round(currentTotal / bedsARoom)) : null;
  const maxRooms = Math.max(1, Math.floor(10_000 / bedsARoom));
  const [venue, setVenue] = useState<Venue>(current === null ? "few" : venueOf(current, currentTotal));
  const [leftN, setLeftN] = useState(current && current > 0 ? current : 5);
  const [roomsN, setRoomsN] = useState(roomsFromTotal ?? 5);
  const bedsTotal = roomsN * bedsARoom;
  const leftover = Math.max(0, bedsTotal - taken);
  const totalToSave = venue === "total" ? roomsN : null;
  const toast = useToast();
  const [applying, startApply] = useOneAtATime();
  const pending = busyOutside || applying;
  // The rooms this number needs: found on the server a moment after the number stops changing.
  const [plan, setPlan] = useState<PlacesPlan | null>(null);
  const [planError, setPlanError] = useState("");
  const [labels, setLabels] = useState<string[]>([]);
  const [typed, setTyped] = useState(false);
  const [blockId, setBlockId] = useState("");
  const [floor, setFloor] = useState("");
  const [removing, setRemoving] = useState<string[]>([]);
  useEffect(() => {
    if (venue !== "total") return;
    let live = true;
    const t = setTimeout(() => {
      void planPlacesAction(type.id, gender, roomsN).then((r) => {
        if (!live) return;
        if (!r.ok) return void setPlanError(r.error);
        setPlanError("");
        setPlan(r.data);
        setLabels(r.data.labels);
        setTyped(false);
        // Empty rooms first, then the fewest people: the ones that disturb nobody.
        const order = [...r.data.rooms].sort((a, b) => a.occupied - b.occupied || b.label.localeCompare(a.label, undefined, { numeric: true }));
        setRemoving(order.slice(0, r.data.remove).map((x) => x.id));
      });
    }, 350);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [venue, roomsN, type.id, gender]);
  const mismatch = venue === "total" && !!plan && plan.target === roomsN * bedsARoom && (plan.add.length > 0 || plan.remove > 0);
  const belowPaid = venue === "total" && !!plan && plan.target < plan.taken;
  const picked = plan ? plan.rooms.filter((r) => removing.includes(r.id)) : [];
  const pickedPeople = picked.reduce((n, r) => n + r.occupied, 0);
  const roomsOk = !mismatch || (plan!.add.length ? labels.length === plan!.add.length && labels.every((l) => l.trim()) : picked.length === plan!.remove && picked.reduce((n, r) => n + r.capacity, 0) >= plan!.removeBeds);
  const apply = () =>
    startApply(async () => {
      const r = await applyPlacesAction(
        type.id,
        gender,
        roomsN,
        plan!.add.length ? labels.map((label) => ({ label: label.trim(), block_id: blockId || null, floor: floor ? Number(floor) : null })) : [],
        plan!.remove ? removing : [],
      );
      if (!r.ok) return void toast(r.error, { tone: "error" });
      const { added, removed, unassigned } = r.data;
      toast(
        `${type.name} · ${who(gender)} saved${added ? ` · ${countWord(added, "room", "rooms")} added` : ""}${removed ? ` · ${countWord(removed, "room", "rooms")} removed` : ""}${unassigned ? ` · ${countWord(unassigned, "person", "people")} back to Unassigned` : ""}`,
      );
      onClose();
    });
  const value = venue === "plenty" ? null : venue === "none" ? 0 : venue === "total" ? roomsN : leftN;
  const unchanged =
    venue === "plenty"
      ? current === null
      : venue === "none"
        ? current === 0 && currentTotal == null
        : venue === "few"
          ? current === leftN && currentTotal == null
          : roomsFromTotal === roomsN && !mismatch;
  const choice = (v: Venue, label: string, extra?: React.ReactNode) => (
    <label className={cn("flex cursor-pointer flex-col gap-3 rounded-[12px] px-4 py-3.5", venue === v ? "border border-cyan-edge bg-cyan-tint shadow-[0_0_0_1px_#2f90da]" : "border border-stone-border hover:border-stone-muted")}>
      <span className="flex items-center gap-3 text-[15px] font-medium">
        <input type="radio" name="venue" checked={venue === v} onChange={() => setVenue(v)} className="h-[18px] w-[18px] accent-[#2f90da]" />
        {label}
      </span>
      {venue === v && extra}
    </label>
  );
  const chips = (n: number, set: (n: number) => void, qs: number[], label: string, max: number) => (
    <span className="flex flex-wrap items-center gap-2 pl-[30px]">
      <Stepper value={n} min={1} max={max} label={label} onChange={set} />
      {qs.map((q) => (
        <button key={q} type="button" onClick={() => set(q)} className={cn("cm-press h-9 rounded-full border px-3 text-[13px]", n === q ? "border-cyan-edge bg-white font-medium text-cyan-deep" : "border-stone-border bg-white")}>
          {q}
        </button>
      ))}
    </span>
  );
  return (
    <Sheet
      open
      onClose={onClose}
      title={`${type.name} · ${who(gender)}`}
      subtitle="What did the venue say?"
      footer={
        <>
          <button type="button" onClick={onClose} className="cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium">
            Cancel
          </button>
          <button
            type="button"
            disabled={pending || unchanged || belowPaid || (venue === "total" && (!plan || plan.target !== roomsN * bedsARoom || !roomsOk))}
            onClick={() => (mismatch ? apply() : onSave(value, totalToSave, venue === "total"))}
            className={`${primaryButtonClass} flex-1`}
          >
            <Busy pending={pending} text="Saving…">
              {mismatch ? (plan!.add.length ? `Save and add ${countWord(plan!.add.length, "room", "rooms")}` : `Save and remove ${countWord(plan!.remove, "room", "rooms")}`) : "Save"}
            </Busy>
          </button>
        </>
      }
    >
      <div role="radiogroup" className="flex flex-col gap-2">
        {choice("plenty", "Plenty of rooms. No limit")}
        {choice(
          "total",
          "This is the total",
          <>
            {chips(roomsN, (n) => setRoomsN(Math.min(maxRooms, n)), [5, 10, 20].filter((q) => q <= maxRooms), "Rooms", maxRooms)}
            <p className="pl-[30px] text-[13px] leading-relaxed text-warm-gray">
              {countWord(roomsN, "room", "rooms")} × {countWord(bedsARoom, "bed", "beds")} = {countWord(bedsTotal, "bed", "beds")}.{" "}
              {taken === 0
                ? "Counts down as people pay in full."
                : leftover === 0
                  ? `${countWord(taken, "person", "people")} fully paid${taken > bedsTotal ? ` · ${taken - bedsTotal} over` : ""}. It will show as Full. People already registered keep their place.`
                  : `${countWord(taken, "person", "people")} fully paid. ${countWord(leftover, "bed", "beds")} left.`}
            </p>
          </>,
        )}
        {choice("few", "Only a few left", chips(leftN, setLeftN, [5, 10, 20], "Places left", 9999))}
        {choice("none", "No more. Show it as Full")}
      </div>
      {venue === "total" && planError && <p role="alert" className="text-[14px] text-[#b42318]">{planError}</p>}
      {belowPaid && plan && (
        <p role="alert" className="rounded-[10px] border border-[#b42318] bg-[#fef3f2] px-4 py-3 text-[14px]">
          {countWord(plan.taken, "person has", "people have")} paid in full for {who(gender).toLowerCase()}, so this can&apos;t go below {plan.taken} beds ({Math.ceil(plan.taken / bedsARoom)} rooms). Everyone who paid needs a bed.
        </p>
      )}
      {mismatch && plan && !belowPaid && plan.add.length > 0 && (
        <section aria-label="Rooms to add" className="flex flex-col gap-3 rounded-[12px] border border-stone-border bg-white p-4">
          <p className="text-[15px] font-medium">
            {countWord(plan.add.length, "room needs", "rooms need")} adding
          </p>
          <p className="text-[13px] leading-relaxed text-warm-gray">
            There are {countWord(plan.rooms.length, "room", "rooms")} ({countWord(plan.beds, "bed", "beds")}) for {who(gender).toLowerCase()} now, and {countWord(roomsN, "room", "rooms")} ({countWord(plan.target, "bed", "beds")}) are on sale. Add{" "}
            {plan.add.length === 1 ? "this room" : "these rooms"} so every place has a bed.
          </p>
          <button type="button" onClick={() => onMove(plan.add.length)} className="cm-press self-start rounded-full border border-stone-border bg-white px-4 py-2 text-left text-[13px] font-medium text-cyan-deep">
            Move {plan.add.length === 1 ? "a room" : "rooms"} from {gender === "male" ? "women" : "men"} instead
          </button>
          <div role="group" aria-label="How to number them" className="grid grid-cols-2 gap-1 rounded-full border border-stone-border bg-white p-1">
            {([[false, "Number them for me"], [true, "I'll type the numbers"]] as const).map(([t, label]) => (
              <button
                key={label}
                type="button"
                aria-pressed={typed === t}
                onClick={() => {
                  setTyped(t);
                  setLabels(t ? plan.add.map(() => "") : plan.labels);
                }}
                className={cn("cm-press h-10 rounded-full px-3 text-[13px] font-medium", typed === t ? "bg-soot text-white" : "text-warm-gray")}
              >
                {label}
              </button>
            ))}
          </div>
          <ul className="flex flex-col gap-2">
            {labels.map((l, i) => (
              <li key={i} className="flex items-center gap-3">
                <input
                  aria-label={`Room number ${i + 1}`}
                  className={inputClass}
                  value={l}
                  placeholder="Room number"
                  onChange={(e) => setLabels(labels.map((x, j) => (j === i ? e.target.value : x)))}
                />
                <span className="flex-none text-[13px] tabular-nums text-warm-gray">{countWord(plan.add[i], "bed", "beds")}</span>
              </li>
            ))}
          </ul>
          <div className="grid grid-cols-2 gap-3">
            {blocks.length > 0 && (
              <label className="flex flex-col gap-1 text-[13px] text-warm-gray">
                Block
                <select className={inputClass} value={blockId} onChange={(e) => setBlockId(e.target.value)}>
                  <option value="">No block</option>
                  {blocks.map((b) => (
                    <option key={b.id} value={b.id}>
                      {b.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label className="flex flex-col gap-1 text-[13px] text-warm-gray">
              Floor (optional)
              <input inputMode="numeric" className={inputClass} value={floor} onChange={(e) => setFloor(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="Floor" />
            </label>
          </div>
        </section>
      )}
      {mismatch && plan && !belowPaid && plan.remove > 0 && (
        <section aria-label="Rooms to remove" className="flex flex-col gap-3 rounded-[12px] border border-stone-border bg-white p-4">
          <p className="text-[15px] font-medium">Some rooms are being removed</p>
          <p className="text-[13px] leading-relaxed text-warm-gray">
            There are {countWord(plan.rooms.length, "room", "rooms")} ({countWord(plan.beds, "bed", "beds")}) for {who(gender).toLowerCase()}, and only {countWord(roomsN, "room", "rooms")} ({countWord(plan.target, "bed", "beds")}) are on sale. Choose{" "}
            <strong className="font-medium">{plan.remove}</strong> to remove. Empty rooms are ticked first.
          </p>
          <ul className="flex max-h-[40dvh] flex-col overflow-y-auto rounded-[10px] border border-stone-border">
            {[...plan.rooms]
              .sort((a, b) => a.occupied - b.occupied || a.label.localeCompare(b.label, undefined, { numeric: true }))
              .map((r) => {
                const on = removing.includes(r.id);
                return (
                  <li key={r.id} className="border-t border-stone-border first:border-t-0">
                    <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2">
                      <input
                        type="checkbox"
                        checked={on}
                        onChange={() => setRemoving(on ? removing.filter((x) => x !== r.id) : [...removing, r.id])}
                        className="h-5 w-5 flex-none accent-[#1c1917]"
                        aria-label={`Remove room ${r.label}`}
                      />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[15px] font-medium tabular-nums">{r.label}</span>
                        <span className="truncate text-[13px] text-warm-gray">{r.occupied === 0 ? "Empty" : `${countWord(r.occupied, "person", "people")}: ${r.people.slice(0, 3).join(", ")}${r.people.length > 3 ? "…" : ""}`}</span>
                      </span>
                      <span className="flex-none text-[13px] tabular-nums text-warm-gray">{countWord(r.capacity, "bed", "beds")}</span>
                    </label>
                  </li>
                );
              })}
          </ul>
          <p className="text-[13px] text-warm-gray tabular-nums">
            {picked.length} of {plan.remove} chosen
          </p>
          {pickedPeople > 0 && (
            <p role="alert" className="rounded-[10px] border border-[#b42318] bg-[#fef3f2] px-4 py-3 text-[14px]">
              <strong className="font-medium">{countWord(pickedPeople, "person is", "people are")} in the rooms you chose.</strong> They go back to Unassigned and will need a new room. Their payment and place stay.
            </p>
          )}
        </section>
      )}
      <p className="text-[13px] leading-relaxed text-warm-gray">The number here is the truth. Change it and you choose which rooms to add or remove to match. Editing a single room never changes it. Remaining beds count down as people pay in full. At 0 it shows Full and can&apos;t be picked; people already registered keep their place.</p>
    </Sheet>
  );
}

function EditTypeSheet({ campId, draft: initial, onClose, canDelete }: { campId: string; draft: { id: string | null; name: string; price: string; capacity: number; subtext: string }; onClose: () => void; canDelete: boolean }) {
  const toast = useToast();
  const [draft, setDraft] = useState(initial);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();
  return (
    <Sheet
      open
      onClose={onClose}
      title={draft.id ? initial.name : "Add a room type"}
      footer={
        !confirm && (
          <>
            <button type="button" onClick={onClose} className="cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium">
              Cancel
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError("");
                  const r = await saveRoomTypeAction(campId, draft.id, draft);
                  if (!r.ok) return setError(r.error);
                  toast(`${draft.name.trim()} saved`);
                  onClose();
                })
              }
              className={`${primaryButtonClass} flex-1`}
            >
              <Busy pending={pending} text="Saving…">Save</Busy>
            </button>
          </>
        )
      }
    >
      <Field label="Name">
        <input autoFocus className={inputClass} value={draft.name} onChange={(e) => setDraft({ ...draft, name: e.target.value })} placeholder="Hostel" />
      </Field>
      <Field label="Subtext" hint="Shown under the name when people register. You can leave it empty.">
        <textarea
          rows={2}
          maxLength={160}
          className={`${inputClass} h-auto py-2.5 leading-relaxed`}
          value={draft.subtext}
          onChange={(e) => setDraft({ ...draft, subtext: e.target.value })}
          placeholder="Shared bathroom, near the chapel…"
        />
      </Field>
      <Field label="Price" hint={draft.id ? "People already registered keep the price they signed up at." : undefined}>
        <span className="relative flex">
          <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-warm-gray">GHS</span>
          <input inputMode="decimal" className={`${inputClass} pl-12 tabular-nums`} value={draft.price} onChange={(e) => setDraft({ ...draft, price: e.target.value })} />
        </span>
      </Field>
      <div className="flex flex-col gap-1.5">
        <span className="text-sm font-medium" id="type-beds">
          Beds in a room
        </span>
        <Stepper labelledBy="type-beds" value={draft.capacity} min={1} max={100} onChange={(capacity) => setDraft({ ...draft, capacity })} />
      </div>
      <ErrorText>{error}</ErrorText>
      {canDelete &&
        (confirm ? (
          <InlineConfirm
            question={`Delete ${initial.name}?`}
            detail="Only possible while nobody has registered for it."
            confirmLabel="Yes, delete"
            pending={pending}
            onCancel={() => setConfirm(false)}
            onConfirm={() =>
              start(async () => {
                const r = await deleteRoomTypeAction(draft.id!);
                if (!r.ok) {
                  setConfirm(false);
                  return setError(r.error);
                }
                toast(`${initial.name} deleted`);
                onClose();
              })
            }
          />
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="inline-flex min-h-10 items-center gap-1.5 self-start text-sm">
            <Trash2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Delete room type
          </button>
        ))}
    </Sheet>
  );
}

function BlockSheet({ draft: initial, onClose }: { draft: { type: RoomType; id: string | null; name: string }; onClose: () => void }) {
  const toast = useToast();
  const [name, setName] = useState(initial.name);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();
  return (
    <Sheet
      open
      onClose={onClose}
      title={initial.id ? initial.name : "Add a block"}
      subtitle={initial.type.name}
      footer={
        !confirm && (
          <>
            <button type="button" onClick={onClose} className="cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium">
              Cancel
            </button>
            <button
              type="button"
              disabled={pending || !name.trim()}
              onClick={() =>
                start(async () => {
                  setError("");
                  const r = await saveRoomBlockAction(initial.type.id, initial.id, name);
                  if (!r.ok) return setError(r.error);
                  toast(initial.id ? `${name.trim()} saved` : `${name.trim()} added`);
                  onClose();
                })
              }
              className={`${primaryButtonClass} flex-1`}
            >
              <Busy pending={pending} text="Saving…">{initial.id ? "Save" : "Add block"}</Busy>
            </button>
          </>
        )
      }
    >
      <Field label="Block name" hint="Shown with the room number, like “David Yaw Anti Owusu Block”.">
        <input autoFocus className={inputClass} value={name} onChange={(e) => setName(e.target.value)} placeholder="David Yaw Anti Owusu Block" />
      </Field>
      <ErrorText>{error}</ErrorText>
      {initial.id &&
        (confirm ? (
          <InlineConfirm
            question={`Delete ${initial.name}?`}
            detail="Its rooms stay. They just aren't in a block any more."
            confirmLabel="Yes, delete"
            pending={pending}
            onCancel={() => setConfirm(false)}
            onConfirm={() =>
              start(async () => {
                const r = await deleteRoomBlockAction(initial.id!);
                if (!r.ok) {
                  setConfirm(false);
                  return setError(r.error);
                }
                toast(`${initial.name} deleted`);
                onClose();
              })
            }
          />
        ) : (
          <button type="button" onClick={() => setConfirm(true)} className="inline-flex min-h-10 items-center gap-1.5 self-start text-sm">
            <Trash2 className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Delete block
          </button>
        ))}
    </Sheet>
  );
}
