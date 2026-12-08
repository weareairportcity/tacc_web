"use client";

import { useEffect, useRef, useState } from "react";
import { Check, KeyRound, RotateCcw } from "lucide-react";
import type { LivePerson, PracticeLive } from "@/lib/camp/practice-live";
import { formatAccraClock } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { practiceLiveAction } from "../../actions";

// How often it asks, and how long nothing may happen before it stops asking.
const EVERY = 5000;
const QUIET = 10 * 60_000;

const first = (name: string) => name.split(" ")[0];

/** Beside the pass: the distributor's rooms filling up as they practise, and what just happened. */
export function LivePanel({ campId, whoId, name, initial }: { campId: string; whoId: string; name: string; initial: PracticeLive }) {
  const [live, setLive] = useState(initial);
  const [lost, setLost] = useState(false);
  const version = useRef(initial.version);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused) return;
    let busy = false;
    let changed = Date.now();
    const timer = setInterval(async () => {
      if (busy || document.visibilityState !== "visible") return;
      if (Date.now() - changed > QUIET) return setPaused(true);
      busy = true;
      const r = await practiceLiveAction(campId, whoId, version.current).catch(() => null);
      busy = false;
      setLost(!r?.ok);
      if (r?.ok && r.data) {
        changed = Date.now();
        version.current = r.data.version;
        setLive(r.data);
      }
    }, EVERY);
    return () => clearInterval(timer);
  }, [campId, whoId, paused]);

  const everyone = [...live.rooms.flatMap((r) => r.people), ...live.noRoom];
  const here = everyone.filter((p) => p.here).length;
  const out = live.rooms.filter((r) => r.key).length;

  // The key makes a person turn green once: a new element, so the animation runs.
  const chip = (p: LivePerson, holder: boolean) => (
    <li
      key={`${p.id}:${p.here}`}
      title={p.name}
      className={cn(
        "flex h-8 items-center gap-1 rounded-full border px-2.5 text-[13px]",
        p.here ? "cm-pop border-[#086e08] bg-[#086e08] font-medium text-white" : "border-stone-border bg-white text-warm-gray",
      )}
    >
      {p.here && <Check className="h-3.5 w-3.5" strokeWidth={2.4} aria-hidden="true" />}
      {first(p.name)}
      {holder && <KeyRound className="h-3.5 w-3.5" strokeWidth={2} aria-label="has the key" />}
      <span className="sr-only">{p.here ? ", checked in" : ", not here yet"}</span>
    </li>
  );

  return (
    <section aria-label="Live" className="flex flex-col gap-4 rounded-2xl border border-stone-border bg-white p-5">
      <header className="flex flex-col gap-2">
        <h2 className="font-display text-2xl font-normal tracking-[-0.017em]">
          <span className="tabular-nums">{here}</span> of <span className="tabular-nums">{everyone.length}</span> here
        </h2>
        <span aria-hidden="true" className="h-1.5 overflow-hidden rounded-full bg-stone-border">
          <span className="block h-full rounded-full bg-st-paid transition-[width] duration-500" style={{ width: `${everyone.length ? (here / everyone.length) * 100 : 0}%` }} />
        </span>
        {paused && (
          <button type="button" onClick={() => setPaused(false)} className="cm-press h-11 rounded-full bg-soot text-sm font-medium text-white">
            Paused after 10 quiet minutes. Carry on
          </button>
        )}
        <p className="text-[13px] text-warm-gray" role="status">
          {lost ? "Lost the connection. Trying again." : `${name} · ${out} of ${live.rooms.length} keys out · updates by itself`}
        </p>
      </header>

      <div className="flex flex-col gap-1" aria-live="polite">
        <h3 className="text-sm font-semibold">Just now</h3>
        {live.events.length === 0 ? (
          <p className="py-1 text-sm text-warm-gray">Nothing yet. Check-ins and keys appear here.</p>
        ) : (
          <ol className="flex flex-col">
            {live.events.map((e) => (
              <li key={e.id} className="cm-pop flex items-start gap-2.5 border-b border-stone-border py-2 last:border-b-0">
                <span aria-hidden="true" className={cn("mt-0.5 flex h-5 w-5 flex-none items-center justify-center rounded-full text-white", e.tone === "in" ? "bg-[#086e08]" : e.tone === "key" ? "bg-soot" : "bg-warm-gray")}>
                  {e.tone === "in" ? <Check className="h-3 w-3" strokeWidth={3} /> : e.tone === "key" ? <KeyRound className="h-3 w-3" strokeWidth={2.4} /> : <RotateCcw className="h-3 w-3" strokeWidth={2.4} />}
                </span>
                <span className="min-w-0 flex-1 text-sm leading-snug">
                  {e.text}
                  <span className="block text-xs text-warm-gray">
                    by {e.by} · {formatAccraClock(e.at)}
                  </span>
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      <div className="flex flex-col gap-3 border-t border-stone-border pt-4">
        {live.rooms.map((r) => (
          <div key={r.id} className="flex flex-col gap-1.5">
            <h3 className="flex items-baseline justify-between gap-2 text-sm font-semibold">
              {r.label}
              <span className="truncate text-xs font-normal text-warm-gray">{r.key ? `Key: ${r.key}` : r.people.length ? "Key with distributor" : "Empty"}</span>
            </h3>
            {r.people.length > 0 && <ul className="flex flex-wrap gap-1.5">{r.people.map((p) => chip(p, r.key === p.name))}</ul>}
          </div>
        ))}
        {live.noRoom.length > 0 && (
          <div className="flex flex-col gap-1.5">
            <h3 className="text-sm font-semibold">No room yet</h3>
            <ul className="flex flex-wrap gap-1.5">{live.noRoom.map((p) => chip(p, false))}</ul>
          </div>
        )}
      </div>
    </section>
  );
}
