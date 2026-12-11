"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Check, Copy, UtensilsCrossed } from "lucide-react";
import type { LeaderCode } from "@/lib/camp/leaders";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { InlineConfirm } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { formatDay } from "@/components/camp/ui";
import { newFoodCodeAction, turnOffLeaderCodeAction } from "../actions";

/**
 * The food team's eight codes. Whoever types one is asked their name, and their
 * food scans carry it in the history. They scan passes for food and nothing else.
 * A code is shown once, when it's made.
 */
export function FoodCodes({ slots, codes }: { slots: string[]; codes: LeaderCode[] }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useOneAtATime();
  const [shown, setShown] = useState<{ slot: string; code: string }[]>([]);
  const [confirm, setConfirm] = useState<string | null>(null);
  const when = (iso: string | null) => (iso ? formatDay(iso) : "never");
  const bySlot = new Map(codes.filter((c) => c.scope_kind === "food").map((c) => [c.scope_value, c]));
  const missing = slots.filter((s) => !bySlot.has(s));

  const make = (list: string[]) =>
    start(async () => {
      const made: { slot: string; code: string }[] = [];
      for (const slot of list) {
        const r = await newFoodCodeAction(slot);
        if (!r.ok) {
          toast(r.error, { tone: "error" });
          break;
        }
        made.push({ slot, code: r.data.code });
      }
      setConfirm(null);
      if (made.length) {
        setShown((s) => [...s.filter((x) => !made.some((m) => m.slot === x.slot)), ...made]);
        toast(made.length === 1 ? "Code made. Copy it now: it won't be shown again." : `${made.length} codes made. Copy them now: they won't be shown again.`);
        router.refresh();
      }
    });

  const copyAll = () =>
    navigator.clipboard?.writeText(shown.map((s) => `${s.slot}: ${s.code}`).join("\n")).then(() => toast("Codes copied"));

  return (
    <div className="flex flex-col gap-3">
      {shown.length > 0 && (
        <div className="flex flex-col gap-2 rounded-[10px] border border-stone-border bg-white px-4 py-3 text-sm">
          <p className="flex items-center gap-2">
            <Check className="h-4 w-4 text-st-paid" strokeWidth={2.4} aria-hidden="true" />
            <span className="flex-1">Copy these now. They won&apos;t be shown again.</span>
            {shown.length > 1 && (
              <button type="button" onClick={copyAll} className="cm-press h-9 rounded-full border border-stone-border bg-white px-3.5 text-[13px] font-medium">
                Copy all
              </button>
            )}
          </p>
          <ul className="flex flex-col">
            {shown.map((s) => (
              <li key={s.slot} className="flex items-center justify-between gap-3 border-t border-stone-border py-2 first:border-t-0">
                <span>{s.slot}</span>
                <button
                  type="button"
                  onClick={() => navigator.clipboard?.writeText(s.code).then(() => toast("Code copied"))}
                  className="cm-press flex h-9 items-center gap-2 rounded-full bg-stone-canvas px-3.5 font-mono text-sm tracking-[0.1em]"
                >
                  {s.code} <Copy className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
      {missing.length > 0 && (
        <div className="flex flex-wrap items-center gap-3 rounded-[10px] border border-stone-border bg-white p-4 text-sm">
          <span className="flex-1 text-warm-gray">
            {missing.length === slots.length ? "No food team codes yet." : `${missing.length} of ${slots.length} codes not made yet.`}
          </span>
          <button type="button" disabled={pending} onClick={() => make(missing)} className="cm-press h-11 rounded-full bg-soot px-5 text-sm font-medium text-white disabled:opacity-60">
            {pending ? "Making…" : missing.length === 1 ? `Make ${missing[0]}` : `Make ${missing.length} codes`}
          </button>
        </div>
      )}
      {slots.some((s) => bySlot.has(s)) && (
        <ul className="overflow-hidden rounded-[10px] border border-stone-border bg-white text-sm">
          {slots.map((slot) => {
            const code = bySlot.get(slot);
            if (!code) return null;
            return (
              <li key={slot} className="flex flex-wrap items-center gap-3 border-t border-stone-border px-4 py-3 first:border-t-0">
                <UtensilsCrossed className="h-4 w-4 flex-none" strokeWidth={1.6} aria-hidden="true" />
                <span className="flex min-w-0 flex-1 flex-col">
                  <span className="font-medium">
                    {slot}
                    {code.holder_name && <span className="font-normal text-warm-gray"> · {code.holder_name}</span>}
                  </span>
                  <span className="text-xs text-warm-gray">
                    Made {when(code.created_at)} · last used {when(code.last_used_at)}
                  </span>
                </span>
                {confirm === slot ? (
                  <span className="w-full">
                    <InlineConfirm
                      question={`Make a new code for ${slot}?`}
                      detail="The old code stops working at once, and whoever is using it is signed out."
                      confirmLabel="Yes"
                      pending={pending}
                      onCancel={() => setConfirm(null)}
                      onConfirm={() => make([slot])}
                    />
                  </span>
                ) : (
                  <span className="flex gap-1.5">
                    <button type="button" disabled={pending} onClick={() => setConfirm(slot)} className="cm-press h-9 rounded-full border border-stone-border bg-white px-3.5 text-[13px] font-medium">
                      New code
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() =>
                        start(async () => {
                          const r = await turnOffLeaderCodeAction(code.id);
                          if (!r.ok) return toast(r.error, { tone: "error" });
                          setShown((s) => s.filter((x) => x.slot !== slot));
                          toast(`${slot}'s code is turned off`);
                          router.refresh();
                        })
                      }
                      className="cm-press h-9 rounded-full px-3 text-[13px] text-warm-gray"
                    >
                      Turn off
                    </button>
                  </span>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
