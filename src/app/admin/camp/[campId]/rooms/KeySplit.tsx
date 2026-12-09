"use client";

import { useMemo, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Check, Copy, KeyRound, UserPlus, X } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { useToast } from "@/components/camp/toast";
import { ErrorText, Field, inputClass, primaryButtonClass, secondaryButtonClass, titleClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import type { KeyDistributor, KeyRoom } from "@/lib/camp/room-keys";
import { cn } from "@/lib/utils";
import { addKeyDistributorAction, moveKeyRoomsAction } from "../../actions";

type Type = { id: string; name: string; rooms: number };
const plural = (n: number) => `${n} ${n === 1 ? "room" : "rooms"}`;

/** Keys › Distributors: who looks after each room type, and adding one. */
export function Distributors({ campId, types, team }: { campId: string; types: Type[]; team: KeyDistributor[] }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [typeId, setTypeId] = useState("");
  const [error, setError] = useState("");
  const [made, setMade] = useState<{ code: string; name: string; rooms: number; taken: Record<string, number> } | null>(null);
  const [copied, setCopied] = useState(false);
  const [pending, start] = useOneAtATime();
  const type = types.find((t) => t.id === typeId);
  const already = team.filter((d) => d.room_type_id === typeId).length;

  return (
    <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,360px)_minmax(0,1fr)]">
      <section className="flex flex-col gap-4 rounded-[10px] border border-stone-border bg-white p-5">
        <h2 className={titleClass}>Add a key distributor</h2>
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              setError("");
              const r = await addKeyDistributorAction(campId, typeId, name);
              if (!r.ok) return setError(r.error);
              setMade(r.data);
              setCopied(false);
              setName("");
              setTypeId("");
              router.refresh();
            });
          }}
        >
          <Field label="Their full name">
            <input required className={inputClass} value={name} onChange={(e) => setName(e.target.value)} autoComplete="off" />
          </Field>
          <Field
            label="Room type they look after"
            hint={type ? (already ? `They'll take an even share of its ${plural(type.rooms)} from the ${already === 1 ? "person" : `${already} people`} there now.` : `They'll have all ${plural(type.rooms)}.`) : undefined}
          >
            <select required className={inputClass} value={typeId} onChange={(e) => setTypeId(e.target.value)}>
              <option value="">Choose a room type</option>
              {types.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.name}
                </option>
              ))}
            </select>
          </Field>
          {error && <ErrorText>{error}</ErrorText>}
          <button type="submit" disabled={pending || !name.trim() || !typeId} className={`${primaryButtonClass} h-11`}>
            <Busy pending={pending}>
              <UserPlus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> Add and make their code
            </Busy>
          </button>
        </form>
        {made && (
          <div role="status" className="flex flex-col gap-2 border-t border-stone-border pt-4">
            <p className="text-sm">
              <span className="font-medium">{made.name}</span> now has {plural(made.rooms)}
              {Object.keys(made.taken).length ? ` (${Object.entries(made.taken).map(([from, n]) => `${n} from ${from}`).join(", ")})` : ""}.
            </p>
            <div className="flex items-center gap-2">
              <code className="flex-1 rounded-[6px] border border-stone-border bg-stone-canvas px-3 py-2.5 text-center font-mono text-lg tracking-widest">{made.code}</code>
              <button
                type="button"
                onClick={() => navigator.clipboard.writeText(made.code).then(() => setCopied(true))}
                className={`${secondaryButtonClass} h-11`}
              >
                {copied ? <Check className="h-4 w-4" strokeWidth={2} aria-hidden="true" /> : <Copy className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />}
                {copied ? "Copied" : "Copy"}
              </button>
            </div>
            <p className="text-[13px] leading-relaxed text-warm-gray">Shown only now. Send it to them; they sign in at commune.theairportcitychurch.com/leaders.</p>
          </div>
        )}
      </section>

      <section aria-label="Who looks after what" className="flex flex-col gap-3">
        {types.map((t) => {
          const mine = team.filter((d) => d.room_type_id === t.id);
          return (
            <div key={t.id} className="overflow-hidden rounded-[10px] border border-stone-border bg-white">
              <div className="flex items-baseline justify-between gap-3 border-b border-stone-border bg-stone-canvas px-4 py-2.5">
                <h3 className="font-medium">{t.name}</h3>
                <span className="flex-none text-[13px] tabular-nums text-warm-gray">{plural(t.rooms)}</span>
              </div>
              {mine.length === 0 ? (
                <p className="px-4 py-3 text-sm text-warm-gray">Nobody yet.</p>
              ) : (
                <ul>
                  {mine.map((d) => (
                    <li key={d.id} className="flex items-baseline justify-between gap-3 border-b border-stone-border px-4 py-3 text-sm last:border-b-0">
                      <span className="truncate font-medium">{d.name}</span>
                      <span className="flex-none tabular-nums text-warm-gray">
                        {plural(d.rooms)} · {d.keys_out} {d.keys_out === 1 ? "key" : "keys"} out
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          );
        })}
        <p className="text-[13px] text-warm-gray">
          To replace or turn off a code, go to{" "}
          <Link prefetch={false} href="/admin/camp/staff#key-distributors" className="font-medium text-cyan-deep underline-offset-2 hover:underline">
            Staff
          </Link>
          .
        </p>
      </section>
    </div>
  );
}

/** Rooms not given to one person: shared between several, or nobody's. */
const NOBODY = "";
const columnOf = (r: KeyRoom) => (r.distributors.length === 1 ? r.distributors[0] : NOBODY);

/**
 * Keys › Move rooms: one column per distributor of a room type. Tap rooms to
 * pick them, then drag any picked one (all picked move together) or use the
 * "Move to" buttons, which also work on a phone and from the keyboard.
 */
export function MoveRooms({ campId, types, rows, team }: { campId: string; types: Type[]; rows: KeyRoom[]; team: KeyDistributor[] }) {
  const router = useRouter();
  const toast = useToast();
  const withPeople = types.filter((t) => team.some((d) => d.room_type_id === t.id));
  const [typeId, setTypeId] = useState((withPeople.find((t) => team.filter((d) => d.room_type_id === t.id).length > 1) ?? withPeople[0])?.id ?? "");
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [over, setOver] = useState<string | null>(null);
  const [pending, start] = useOneAtATime();
  const people = team.filter((d) => d.room_type_id === typeId);
  const rooms = useMemo(() => rows.filter((r) => r.room_type_id === typeId), [rows, typeId]);
  const columns = [...people.map((d) => d.name), ...(rooms.some((r) => columnOf(r) === NOBODY) ? [NOBODY] : [])];

  const move = (ids: string[], to: string) => {
    const moving = ids.filter((id) => rooms.some((r) => r.id === id && columnOf(r) !== to));
    if (!moving.length) return;
    start(async () => {
      const r = await moveKeyRoomsAction(campId, moving, to);
      if (!r.ok) return toast(r.error, { tone: "error" });
      setPicked(new Set());
      router.refresh();
      toast(`Moved ${plural(r.data.moved)} to ${to}`, {
        action: {
          label: "Undo",
          run: () => {
            const back = new Map<string | null, string[]>();
            for (const b of r.data.before) back.set(b.owner, [...(back.get(b.owner) ?? []), b.room_id]);
            void Promise.all([...back].map(([owner, list]) => moveKeyRoomsAction(campId, list, owner))).then((all) => {
              const failed = all.find((x) => !x.ok);
              if (failed && !failed.ok) toast(failed.error, { tone: "error" });
              router.refresh();
            });
          },
        },
      });
    });
  };
  const toggle = (ids: string[], on: boolean) =>
    setPicked((now) => {
      const next = new Set(now);
      for (const id of ids) if (on) next.add(id);
      else next.delete(id);
      return next;
    });

  if (!withPeople.length)
    return <p className="rounded-[10px] border border-dashed border-stone-muted bg-white p-8 text-center text-sm text-warm-gray">Add a key distributor first, under Distributors.</p>;

  return (
    <div className="flex flex-col gap-4">
      <div role="group" aria-label="Room type" className="flex flex-wrap gap-2">
        {withPeople.map((t) => (
          <button
            key={t.id}
            type="button"
            aria-pressed={t.id === typeId}
            onClick={() => {
              setTypeId(t.id);
              setPicked(new Set());
            }}
            className={cn("cm-press h-11 rounded-full border px-4 text-sm font-medium", t.id === typeId ? "border-soot bg-soot text-white" : "border-stone-border bg-white hover:bg-stone-rail")}
          >
            {t.name}
          </button>
        ))}
      </div>
      <p className="text-sm text-warm-gray">
        Drag a room to another person, or tap several and move them together. A room whose key is out moves too.
        {people.length < 2 && " Only one person looks after this room type; add another under Distributors to share it."}
      </p>

      {picked.size > 0 && (
        <div className="sticky top-2 z-30 flex flex-wrap items-center gap-2 rounded-[12px] border border-soot bg-white px-3 py-2.5 shadow-[0_12px_45px_rgba(17,12,46,0.12)]">
          <span className="text-sm font-medium tabular-nums">{plural(picked.size)} picked</span>
          <span className="text-sm text-warm-gray">Move to</span>
          {people.map((d) => (
            <button key={d.id} type="button" disabled={pending} onClick={() => move([...picked], d.name)} className={`${secondaryButtonClass} h-10`}>
              {d.name}
            </button>
          ))}
          <button type="button" onClick={() => setPicked(new Set())} aria-label="Clear picked rooms" className="cm-press ml-auto flex h-10 w-10 items-center justify-center rounded-full hover:bg-stone-rail">
            <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      )}

      <div className={cn("grid items-start gap-3 sm:grid-cols-2", columns.length > 2 && "xl:grid-cols-3", pending && "opacity-60")}>
        {columns.map((name) => {
          const mine = rooms.filter((r) => columnOf(r) === name);
          const all = mine.length > 0 && mine.every((r) => picked.has(r.id));
          return (
            <section
              key={name || "nobody"}
              aria-label={name || "Not split yet"}
              onDragOver={(e) => {
                if (!name) return;
                e.preventDefault();
                setOver(name);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setOver(null);
              }}
              onDrop={(e) => {
                e.preventDefault();
                setOver(null);
                const ids = e.dataTransfer.getData("text/plain").split(",").filter(Boolean);
                if (name) move(ids, name);
              }}
              className={cn("flex min-h-40 flex-col gap-3 rounded-[10px] border bg-white p-4 transition-colors", over === name ? "border-cyan-edge bg-cyan-tint" : "border-stone-border", !name && "border-dashed")}
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="min-w-0 truncate font-medium">
                  {name || "Not split yet"} <span className="font-normal tabular-nums text-warm-gray">{mine.length}</span>
                </h3>
                {mine.length > 0 && (
                  <button type="button" onClick={() => toggle(mine.map((r) => r.id), !all)} className="cm-press h-9 flex-none rounded-full px-3 text-[13px] font-medium text-cyan-deep hover:bg-cyan-tint">
                    {all ? "Pick none" : "Pick all"}
                  </button>
                )}
              </div>
              {mine.length === 0 ? (
                <p className="text-sm text-warm-gray">No rooms. Drop some here.</p>
              ) : (
                <ul className="flex flex-wrap gap-1.5">
                  {mine.map((r) => {
                    const on = picked.has(r.id);
                    return (
                      <li key={r.id}>
                        <button
                          type="button"
                          draggable
                          aria-pressed={on}
                          aria-label={`Room ${r.label}, ${r.gender === "male" ? "men" : "women"}${r.holder ? `, key with ${r.holder.full_name}` : ""}`}
                          onClick={() => toggle([r.id], !on)}
                          onDragStart={(e) => {
                            // Dragging a picked room takes the other picked ones with it.
                            e.dataTransfer.setData("text/plain", (on ? [...picked] : [r.id]).join(","));
                            e.dataTransfer.effectAllowed = "move";
                          }}
                          onDragEnd={() => setOver(null)}
                          className={cn(
                            "cm-press flex h-11 cursor-grab items-center gap-1.5 rounded-[8px] border px-2.5 text-[13px] font-medium tabular-nums active:cursor-grabbing",
                            on ? "border-soot bg-soot text-white" : "border-stone-border bg-white hover:border-stone-muted",
                          )}
                        >
                          {r.label}
                          <span className={cn("text-[11px] font-normal", on ? "text-stone-muted" : "text-warm-gray")}>{r.gender === "male" ? "M" : "W"}</span>
                          {r.holder && <KeyRound className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </section>
          );
        })}
      </div>
    </div>
  );
}
