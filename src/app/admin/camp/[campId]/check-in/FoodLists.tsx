"use client";

import { useCallback, useEffect, useState } from "react";
import { ChevronRight, RotateCcw, UtensilsCrossed } from "lucide-react";
import type { Arrival, FoodEvent } from "@/lib/camp/checkin";
import { scannedBy } from "@/lib/camp/scanned-by";
import { CommuneLoader } from "@/components/camp/brand";
import { Sheet } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { formatAccraClock, formatAccraDay } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { foodDaysAction, foodHistoryAction, foodListAction, undoScanAction } from "../../actions";

const today = () => new Date().toISOString().slice(0, 10);
/** "Friday": Ghana is on UTC, so the date is the day. */
const weekday = (day: string) => new Intl.DateTimeFormat("en-GB", { weekday: "long", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));
const shortDate = (day: string) => new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${day}T12:00:00Z`));

type History = { id: string; full_name: string; fellowship: string; room_label: string | null; meals: { day: string; given_at: string; given_by: string }[]; events: FoodEvent[] };

/**
 * Who came for food, a tab for each day (Friday, Saturday…), newest first.
 * A name opens their food: each day's scan with Undo for a mistake, and the
 * history, which keeps every scan and every take-back.
 */
export function FoodLists({ campId, version, onUndone }: { campId: string; version: number; onUndone: (day: string) => void }) {
  const toast = useToast();
  const [days, setDays] = useState<string[]>([today()]);
  const [day, setDay] = useState(today());
  const [list, setList] = useState<Arrival[] | null>(null);
  const [ended, setEnded] = useState(false);
  const [open, setOpen] = useState<string | null>(null);
  const [loading, start] = useOneAtATime();

  const load = useCallback(
    async (d: string, offset = 0) => {
      const r = await foodListAction(campId, d, offset).catch(() => null);
      if (!r?.ok) return toast("Couldn't load the list. Check the signal and try again.", { tone: "error" });
      setList((l) => (offset ? [...(l ?? []), ...r.data] : r.data));
      setEnded(r.data.length < 50);
    },
    [campId, toast],
  );

  // The days, and the list for the one showing: again after each scan or take-back on this phone.
  useEffect(() => {
    let live = true;
    foodDaysAction(campId)
      .then((r) => live && r.ok && setDays(r.data))
      .catch(() => null);
    // The list arrives after the request, not during the effect.
    const t = setTimeout(() => void load(day), 0);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [campId, day, version, load]);

  return (
    <section className="flex flex-col gap-3">
      <div role="tablist" aria-label="Day" className="flex gap-1 overflow-x-auto rounded-full border border-stone-border bg-white p-[3px]">
        {days.map((d) => (
          <button
            key={d}
            type="button"
            role="tab"
            aria-selected={day === d}
            onClick={() => {
              setList(null);
              setDay(d);
            }}
            className={cn("cm-press flex h-10 flex-1 flex-none items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-4 text-sm font-medium", day === d && "bg-soot text-white")}
          >
            {weekday(d)}
            <span className={cn("text-[12px] font-normal", day === d ? "text-stone-muted" : "text-warm-gray")}>{shortDate(d)}</span>
          </button>
        ))}
      </div>
      <div className="flex items-baseline justify-between px-1">
        <h3 className="text-sm font-semibold">
          {weekday(day)}
          {day === today() && <span className="font-normal text-warm-gray"> · today</span>}
        </h3>
        <button type="button" disabled={loading} onClick={() => start(() => load(day))} className="cm-press inline-flex h-11 items-center rounded-full border border-stone-border bg-white px-5 text-sm font-medium disabled:opacity-60">
          {loading ? "Loading…" : "Refresh list"}
        </button>
      </div>
      {list === null ? (
        <div className="flex justify-center py-6">
          <CommuneLoader />
        </div>
      ) : list.length === 0 ? (
        <p className="rounded-[12px] border border-stone-border bg-white px-4 py-3.5 text-sm text-warm-gray">Nobody had food {day === today() ? "yet today" : `on ${weekday(day)}`}.</p>
      ) : (
        <ul className="overflow-hidden rounded-[12px] border border-stone-border bg-white">
          {list.map((p) => (
            <li key={p.id} className="border-t border-stone-border first:border-t-0">
              <button type="button" onClick={() => setOpen(p.id)} className="cm-row flex min-h-14 w-full items-center gap-3 px-4 text-left">
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="truncate text-[15px] font-medium">{p.full_name}</span>
                  <span className="truncate text-[13px] text-warm-gray">
                    {p.fellowship} · {p.room_label ?? "No room"}
                  </span>
                  {p.fed_by && <span className="truncate text-[13px] text-warm-gray">Given by {scannedBy(p.fed_by)}</span>}
                </span>
                {p.fed_at && <span className="text-[13px] tabular-nums text-warm-gray">{formatAccraClock(p.fed_at)}</span>}
                <ChevronRight className="h-4 w-4 flex-none text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {list && !ended && list.length > 0 && (
        <button type="button" disabled={loading} onClick={() => start(() => load(day, list.length))} className="cm-press inline-flex h-11 w-full items-center justify-center rounded-full border border-stone-border bg-white px-5 text-sm font-medium disabled:opacity-60">
          {loading ? "Loading…" : "Show 50 more"}
        </button>
      )}
      <FoodSheet
        campId={campId}
        personId={open}
        onClose={() => setOpen(null)}
        onUndone={(d) => {
          onUndone(d);
          void load(day);
        }}
      />
    </section>
  );
}

/** One person's food: each day's scan (with Undo), and the full history underneath. */
export function FoodSheet({ campId, personId, onClose, onUndone }: { campId: string; personId: string | null; onClose: () => void; onUndone: (day: string) => void }) {
  const toast = useToast();
  const [h, setH] = useState<History | null>(null);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();

  const fetchIt = useCallback(async (id: string) => {
    const r = await foodHistoryAction(campId, id).catch(() => null);
    if (!r?.ok) return setError(r?.error ?? "No signal. Try again.");
    setError("");
    setH(r.data);
  }, [campId]);

  useEffect(() => {
    if (!personId) return;
    let live = true;
    foodHistoryAction(campId, personId)
      .then((r) => {
        if (!live) return;
        if (r.ok) {
          setH(r.data);
          setError("");
        } else setError(r.error);
      })
      .catch(() => live && setError("No signal. Try again."));
    return () => {
      live = false;
      setH(null);
    };
  }, [campId, personId]);

  const undo = (d: string) =>
    start(async () => {
      if (!h) return;
      const r = await undoScanAction(campId, h.id, "food", d).catch(() => null);
      if (!r?.ok) return toast(r?.error ?? "No signal. Try again.", { tone: "error" });
      toast(`${h.full_name.split(" ")[0]}: ${weekday(d)}'s food taken back`);
      onUndone(d);
      await fetchIt(h.id);
    });

  return (
    <Sheet open={!!personId} onClose={onClose} title={h?.full_name ?? "Loading…"} subtitle={h ? `${h.fellowship} · ${h.room_label ?? "No room"}` : null}>
      {error ? (
        <p role="alert" className="text-sm text-[#bd2c1a]">
          {error}
        </p>
      ) : !h ? (
        <div className="flex justify-center py-6">
          <CommuneLoader />
        </div>
      ) : (
        <div className="flex flex-col gap-5">
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">Food</h3>
            {h.meals.length === 0 ? (
              <p className="text-sm text-warm-gray">No food scanned now.</p>
            ) : (
              <ul className="overflow-hidden rounded-[12px] border border-stone-border bg-white">
                {h.meals.map((m) => (
                  <li key={m.day} className="flex items-center gap-3 border-t border-stone-border px-4 py-3 first:border-t-0">
                    <UtensilsCrossed className="h-[18px] w-[18px] flex-none text-[#086e08]" strokeWidth={1.8} aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="text-[15px] font-medium">{weekday(m.day)}</span>
                      <span className="text-[13px] text-warm-gray">
                        {formatAccraClock(m.given_at)} · by {scannedBy(m.given_by)}
                      </span>
                    </span>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => undo(m.day)}
                      className="cm-press inline-flex h-11 flex-none items-center gap-1.5 rounded-full border border-stone-border bg-white px-4 text-sm font-medium disabled:opacity-60"
                    >
                      <RotateCcw className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" /> Undo
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold">History</h3>
            {h.events.length === 0 ? (
              <p className="text-sm text-warm-gray">Nothing yet.</p>
            ) : (
              <ol className="flex flex-col">
                {h.events.map((e, i) => (
                  <li key={i} className="flex gap-3 border-t border-stone-border py-2.5 text-sm first:border-t-0">
                    <span className={cn("mt-1.5 h-2 w-2 flex-none rounded-full", e.undone ? "bg-[#bd2c1a]" : "bg-st-paid")} aria-hidden="true" />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="font-medium">
                        {e.undone ? `${weekday(e.day)}'s food taken back` : `Had food on ${weekday(e.day)}`}
                      </span>
                      <span className="text-[13px] text-warm-gray">
                        {formatAccraDay(e.at)} at {formatAccraClock(e.at)} · by {scannedBy(e.actor)}
                      </span>
                    </span>
                  </li>
                ))}
              </ol>
            )}
          </section>
        </div>
      )}
    </Sheet>
  );
}
