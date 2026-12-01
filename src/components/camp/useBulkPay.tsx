"use client";

import { useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Busy } from "@/components/camp/brand";
import { useMomoFlow } from "@/components/camp/MomoSheet";
import { ErrorText, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { MOMO_NEEDED } from "@/lib/camp/momo";
import { cedisToPesewas, formatCedis, pesewasToCedisInput } from "@/lib/camp/money";
import { cn } from "@/lib/utils";
import { payForPeopleAction, payForPeopleOtpAction } from "@/app/admin/camp/actions";

/** Who is being paid for, and what each still owes (pesewas): the sheet offers to pay all of it or part. */
export type PayWho = { id: string; name: string; owed: number };

type Chosen = { amounts?: Record<string, number> } | null;

/**
 * Someone paying for others (a coordinator, leader or pastor). Same answer as before (where to go next),
 * but first it can ask how much (all of each balance, or part), and with Moolre it then asks for the
 * MoMo number in a sheet. Pass `who` to ask how much. Render `sheet` once.
 */
export function useBulkPay(campId: string) {
  const momo = useMomoFlow();
  const [asking, setAsking] = useState<{ who: PayWho[]; done: (c: Chosen) => void } | null>(null);
  const ask = useCallback(
    (who: PayWho[]) =>
      new Promise<Chosen>((resolve) =>
        // Called from inside a transition: a timer takes the sheet's state update out of it (see useMomoFlow).
        setTimeout(
          () =>
            setAsking({
              who,
              done: (c) => {
                setAsking(null);
                resolve(c);
              },
            }),
          0,
        ),
      ),
    [],
  );

  const pay = async (ids: string[], note: string, who?: PayWho[]): Promise<{ ok: true; data: string } | { ok: false; error: string }> => {
    let amounts: Record<string, number> | undefined;
    if (who && who.length) {
      const chosen = await ask(who);
      if (!chosen) return { ok: false, error: "" };
      amounts = chosen.amounts;
    }
    const first = await payForPeopleAction(campId, ids, note, undefined, amounts);
    if (first.ok) return { ok: true, data: first.data.url };
    if (first.error !== MOMO_NEEDED) return first;
    return momo.run({
      summary: amounts ? `${formatCedis(Object.values(amounts).reduce((n, v) => n + v, 0))} · ${ids.length} ${ids.length === 1 ? "person" : "people"}` : `${ids.length} ${ids.length === 1 ? "person" : "people"}`,
      start: (payer) => payForPeopleAction(campId, ids, note, payer, amounts),
      code: (payer, reference, code) => payForPeopleOtpAction(campId, reference, code, payer),
    });
  };
  const sheet: ReactNode = (
    <>
      {momo.sheet}
      {asking ? <HowMuchSheet who={asking.who} done={asking.done} /> : null}
    </>
  );
  return { pay, sheet };
}

/** All of what's owed, or part of it: with a box for each person's amount. */
function HowMuchSheet({ who, done }: { who: PayWho[]; done: (c: Chosen) => void }) {
  const [part, setPart] = useState(false);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(who.map((p) => [p.id, pesewasToCedisInput(p.owed)])));
  const [error, setError] = useState("");
  const total = who.reduce((n, p) => n + p.owed, 0);

  const parsed = who.map((p) => {
    try {
      return cedisToPesewas(values[p.id] ?? "");
    } catch {
      return null;
    }
  });
  const problem = part
    ? who.map((p, i) => (parsed[i] === null || parsed[i]! < 100 ? `Enter at least GHS 1.00 for ${p.name}.` : parsed[i]! > p.owed ? `${p.name} only owes ${formatCedis(p.owed)}.` : "")).find(Boolean) ?? ""
    : "";
  const partTotal = parsed.reduce<number>((n, v) => n + (v ?? 0), 0);

  const go = () => {
    if (!part) return done({});
    if (problem) return setError(problem);
    done({ amounts: Object.fromEntries(who.map((p, i) => [p.id, parsed[i]!])) });
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="How much to pay">
      <form
        className="flex max-h-[90vh] w-full max-w-[460px] flex-col gap-4 overflow-y-auto rounded-t-[20px] bg-white p-5 sm:rounded-[20px]"
        onSubmit={(e) => {
          e.preventDefault();
          go();
        }}
      >
        <div className="flex flex-col gap-0.5">
          <h2 className="text-[18px] font-medium">How much are you paying?</h2>
          <p className="text-[14px] text-warm-gray">
            {who.length === 1 ? `${who[0].name} owes ${formatCedis(who[0].owed)}.` : `${who.length} people owe ${formatCedis(total)} in all.`}
          </p>
        </div>
        <div role="radiogroup" aria-label="Pay all or part" className="grid grid-cols-2 gap-1 rounded-full border border-stone-border bg-stone-canvas p-1">
          {([false, true] as const).map((isPart) => (
            <label
              key={String(isPart)}
              className={cn("cm-press flex h-11 cursor-pointer items-center justify-center rounded-full text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cyan-signal", part === isPart && "bg-soot text-white")}
            >
              <input
                type="radio"
                name="pay-how-much"
                checked={part === isPart}
                onChange={() => {
                  setPart(isPart);
                  setError("");
                }}
                className="sr-only"
              />
              {isPart ? "Pay part" : "Pay in full"}
            </label>
          ))}
        </div>
        {part && (
          <ul className="flex flex-col gap-3">
            {who.map((p) => (
              <li key={p.id} className="flex flex-col gap-1.5">
                <label htmlFor={`part-${p.id}`} className="flex items-baseline justify-between gap-3 text-sm font-medium">
                  <span className="min-w-0 truncate">{p.name}</span>
                  <span className="flex-none font-normal text-warm-gray tabular-nums">owes {formatCedis(p.owed)}</span>
                </label>
                <span className="relative flex">
                  <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-warm-gray">GHS</span>
                  <input
                    id={`part-${p.id}`}
                    inputMode="decimal"
                    className={`${inputClass} pl-12 text-lg tabular-nums`}
                    value={values[p.id] ?? ""}
                    onChange={(e) => {
                      setValues((v) => ({ ...v, [p.id]: e.target.value }));
                      setError("");
                    }}
                  />
                </span>
              </li>
            ))}
          </ul>
        )}
        <ErrorText>{error}</ErrorText>
        <button type="submit" className={`${primaryButtonClass} h-[52px] w-full`}>
          <Busy pending={false} text="">{part ? `Continue · ${formatCedis(problem ? 0 : partTotal)}` : `Continue · ${formatCedis(total)}`}</Busy>
        </button>
        <button type="button" onClick={() => done(null)} className={`${secondaryButtonClass} h-11 w-full`}>
          Cancel
        </button>
      </form>
    </div>,
    document.body,
  );
}
