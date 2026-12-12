"use client";
import { leaveTo } from "@/components/camp/leave";

import { Busy } from "@/components/camp/brand";
import { HowToPayPicker, PaidThrough, useHowToPay, type Fees } from "@/components/camp/HowToPay";
import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { Lock } from "lucide-react";
import { cedisToPesewas, feeFor, moolreFeeFor, formatCedis, pesewasToCedisInput } from "@/lib/camp/money";
import { ErrorText, Field, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { payViaLinkAction, payViaLinkOtpAction } from "../../actions";
import { useMomoFlow } from "@/components/camp/MomoSheet";

export function PayForSomeone({
  slug,
  token,
  balance,
  fees,
  dueOn,
  moolre = false,
  wholeOnly = false,
}: {
  slug: string;
  token: string;
  balance: number;
  fees: Fees;
  dueOn: string;
  moolre?: boolean;
  /** TEMPORARY (reopened.ts): only the whole balance, no part payments. */
  wholeOnly?: boolean;
}) {
  const how = useHowToPay(fees);
  const momo = useMomoFlow();
  const feeBps = how.rate;
  const [part, setPart] = useState(false);
  const [amount, setAmount] = useState(pesewasToCedisInput(balance));
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();
  let pesewas: number | null = null;
  try {
    pesewas = cedisToPesewas(amount);
  } catch {}
  const valid = pesewas !== null && pesewas >= 100 && pesewas <= balance;
  const fee = valid ? (moolre ? moolreFeeFor(pesewas!) : feeFor(pesewas!, feeBps)) : 0;

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError("");
          if (moolre) {
            const m = await momo.run({
              summary: valid ? formatCedis(pesewas!) : undefined,
              start: (payer) => payViaLinkAction(slug, token, amount, name, "momo", payer),
              code: (payer, reference, code) => payViaLinkOtpAction(slug, token, reference, code, payer),
            });
            if (!m.ok) return m.error ? setError(m.error) : undefined;
            return leaveTo(m.data);
          }
          const r = await payViaLinkAction(slug, token, amount, name, how.method);
          if (!r.ok) return setError(r.error);
          await leaveTo(r.data.url);
        });
      }}
    >
      {momo.sheet}
      {!moolre && <HowToPayPicker state={how} disabled={pending} />}
      <fieldset className="flex flex-col gap-2">
        <legend className="mb-2 text-sm font-medium">How much will you pay?</legend>
        {(wholeOnly ? ([false] as const) : ([false, true] as const)).map((isPart) => {
          const picked = part === isPart;
          return (
            <label
              key={String(isPart)}
              className={`cm-press flex min-h-16 cursor-pointer items-center gap-3 rounded-[14px] border px-4 py-3 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cyan-signal ${picked ? "border-soot bg-white ring-1 ring-soot" : "border-stone-muted bg-white"}`}
            >
              <input
                type="radio"
                name="pay-how-much"
                checked={picked}
                disabled={pending}
                onChange={() => {
                  setPart(isPart);
                  // Part starts empty, so they type their own figure.
                  setAmount(isPart ? "" : pesewasToCedisInput(balance));
                }}
                className="h-5 w-5 flex-none accent-soot"
              />
              <span className="flex min-w-0 flex-col gap-0.5">
                <span className="text-[16px] font-medium tabular-nums">{isPart ? "Pay part now" : `Pay all ${formatCedis(balance)}`}</span>
                <span className="text-[13px] leading-snug text-warm-gray">{isPart ? `Any amount. The rest can be paid later, by ${dueOn}.` : "Finishes the payment."}</span>
              </span>
            </label>
          );
        })}
      </fieldset>
      {part && (
        <Field label="How much?" hint={valid ? `+ ${formatCedis(fee)} fee` : `Between ${formatCedis(100)} and ${formatCedis(balance)}`}>
          <span className="relative flex">
            <span className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-sm text-warm-gray">GHS</span>
            <input autoFocus required inputMode="decimal" className={`${inputClass} pl-12 text-lg tabular-nums`} value={amount} onChange={(e) => setAmount(e.target.value)} />
          </span>
        </Field>
      )}
      <Field label="Your name (optional)">
        <input autoComplete="name" className={inputClass} value={name} onChange={(e) => setName(e.target.value)} maxLength={80} />
      </Field>
      <ErrorText>{error}</ErrorText>
      <button type="submit" disabled={pending || !valid} aria-busy={pending} className={`${primaryButtonClass} h-[52px] w-full`}>
        <Busy pending={pending} text={moolre ? "Starting payment…" : "Opening expressPay…"}>{valid ? `Pay ${formatCedis(pesewas! + fee)}` : "Enter an amount"}</Busy>
      </button>
      <p className="flex items-center justify-center gap-1.5 text-center text-[13px] text-warm-gray">
        <Lock className="h-3.5 w-3.5 flex-none" strokeWidth={1.6} aria-hidden="true" />
        {moolre ? "A MoMo prompt goes to the phone you choose" : <PaidThrough state={how} />}
      </p>
    </form>
  );
}
