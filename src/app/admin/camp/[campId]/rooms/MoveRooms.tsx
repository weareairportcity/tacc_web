"use client";

import { useEffect, useState } from "react";
import { Busy } from "@/components/camp/brand";
import { Sheet } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import type { MovePlan, Relocation } from "@/lib/camp/room-move";
import type { Gender } from "@/lib/camp/types";
import { moveRoomsAction, planMoveAction } from "../../actions";

const who = (g: Gender) => (g === "male" ? "men" : "women");
const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/**
 * Move rooms from one gender to the other: tick the rooms, see where the people
 * in them will go and what the places become, then confirm. Afterwards it lists
 * who changed room, for the coordinator to tell.
 */
export function MoveRooms({ roomTypeId, from, start = [], suggest = 0, onClose }: { roomTypeId: string; from: Gender; start?: string[]; suggest?: number; onClose: () => void }) {
  const toast = useToast();
  const to: Gender = from === "male" ? "female" : "male";
  const [picked, setPicked] = useState<string[]>(start);
  const [plan, setPlan] = useState<{ key: string; data: MovePlan } | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState<Relocation[] | null>(null);
  const [pending, run] = useOneAtATime();
  const key = [...picked].sort().join(",");

  useEffect(() => {
    let live = true;
    const t = setTimeout(() => {
      void planMoveAction(roomTypeId, from, key ? key.split(",") : []).then((r) => {
        if (!live) return;
        if (!r.ok) return void setError(r.error);
        setError("");
        setPlan({ key, data: r.data });
        // Opened to fill a shortfall: tick that many empty-most rooms to start with.
        if (!key && suggest > 0) setPicked([...r.data.rooms].sort((a, b) => a.occupied - b.occupied).slice(0, suggest).map((x) => x.id));
      });
    }, 300);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [roomTypeId, from, key, suggest]);

  const data = plan?.data ?? null;
  const fresh = !!plan && plan.key === key;
  const move = () =>
    run(async () => {
      const r = await moveRoomsAction(roomTypeId, from, picked);
      if (!r.ok) return void toast(r.error, { tone: "error" });
      toast(`${count(r.data.rooms.length, "room", "rooms")} moved to ${who(to)}`);
      if (!r.data.relocations.length) return onClose();
      setDone(r.data.relocations);
    });

  const lines = (list: Relocation[]) => list.map((r) => `${r.name}: ${r.from} → ${r.to ?? "no room yet"}`);

  if (done) {
    return (
      <Sheet
        open
        onClose={onClose}
        title="Tell these people"
        subtitle="Their room number changed. Nothing has been sent to them."
        footer={
          <>
            <button type="button" onClick={() => void navigator.clipboard.writeText(lines(done).join("\n")).then(() => toast("List copied"))} className={`${secondaryButtonClass} h-12 px-5`}>
              Copy list
            </button>
            <button type="button" onClick={onClose} className={`${primaryButtonClass} flex-1`}>
              Done
            </button>
          </>
        }
      >
        <ul className="flex flex-col rounded-[10px] border border-stone-border bg-white">
          {done.map((r) => (
            <li key={r.registration_id} className="border-t border-stone-border px-4 py-3 text-[15px] first:border-t-0">
              <span className="font-medium">{r.name}</span>
              <span className="block text-[13px] tabular-nums text-warm-gray">
                {r.from} → {r.to ?? "no room yet"}
              </span>
            </li>
          ))}
        </ul>
      </Sheet>
    );
  }

  return (
    <Sheet
      open
      onClose={onClose}
      title={`Move rooms to ${who(to)}`}
      subtitle={data ? `${data.type_name} · from ${who(from)}` : "Loading rooms…"}
      footer={
        <>
          <button type="button" onClick={onClose} className="cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium">
            Cancel
          </button>
          <button type="button" onClick={move} disabled={pending || !fresh || !picked.length || !!data?.blocked} className={`${primaryButtonClass} flex-1`}>
            <Busy pending={pending} text="Moving…">
              {picked.length ? `Move ${count(picked.length, "room", "rooms")} to ${who(to)}` : "Choose rooms"}
            </Busy>
          </button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {error && (
          <p role="alert" className="text-[14px] text-[#b42318]">
            {error}
          </p>
        )}
        {data && fresh && picked.length > 0 && (
          <>
            {data.blocked && (
              <p role="alert" className="rounded-[10px] border border-[#b42318] bg-[#fef3f2] px-4 py-3 text-[14px]">
                {data.blocked}
              </p>
            )}
            {data.warnings.map((w) => (
              <p key={w} role="alert" className="rounded-[10px] border border-[#b45309] bg-[#fffbeb] px-4 py-3 text-[14px]">
                {w}
              </p>
            ))}
            <p className="text-[14px] tabular-nums">
              {(["female", "male"] as const)
                .filter((g) => data.places[g].before !== null)
                .map((g) => `${who(g) === "men" ? "Men" : "Women"}: ${data.places[g].before} → ${data.places[g].after} places`)
                .join(" · ") || `${count(data.beds, "bed", "beds")} move`}
            </p>
            {data.relocations.length > 0 && (
              <section aria-label="Where people go" className="flex flex-col gap-2">
                <p className="text-[15px] font-medium">{count(data.relocations.length, "person moves", "people move")} to another room</p>
                <ul className="flex max-h-[28dvh] flex-col overflow-y-auto rounded-[10px] border border-stone-border bg-white">
                  {lines(data.relocations).map((l, i) => (
                    <li key={data.relocations[i].registration_id} className="border-t border-stone-border px-3 py-2 text-[13px] first:border-t-0">
                      {l}
                    </li>
                  ))}
                </ul>
              </section>
            )}
          </>
        )}
        {data && (
          <ul aria-label={`Rooms for ${who(from)}`} className="flex flex-col rounded-[10px] border border-stone-border bg-white">
            {[...data.rooms]
              .sort((a, b) => a.occupied - b.occupied || a.label.localeCompare(b.label, undefined, { numeric: true }))
              .map((r) => {
                const on = picked.includes(r.id);
                return (
                  <li key={r.id} className="border-t border-stone-border first:border-t-0">
                    <label className="flex min-h-12 cursor-pointer items-center gap-3 px-3 py-2">
                      <input type="checkbox" checked={on} onChange={() => setPicked(on ? picked.filter((x) => x !== r.id) : [...picked, r.id])} className="h-5 w-5 flex-none accent-[#1c1917]" />
                      <span className="flex min-w-0 flex-1 flex-col">
                        <span className="text-[15px] font-medium tabular-nums">{r.label}</span>
                        <span className="text-[13px] text-warm-gray">
                          {r.occupied === 0 ? "Empty" : count(r.occupied, "person", "people")}
                          {r.floor ? ` · floor ${r.floor}` : ""}
                          {r.key_out ? " · key handed out" : ""}
                        </span>
                      </span>
                      <span className="flex-none text-[13px] tabular-nums text-warm-gray">{count(r.capacity, "bed", "beds")}</span>
                    </label>
                  </li>
                );
              })}
          </ul>
        )}
      </div>
    </Sheet>
  );
}
