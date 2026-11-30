"use client";

import { useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Smartphone } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { CHANNELS, guessChannel, type Channel, type Payer, type Started } from "@/lib/camp/momo";
import { ErrorText, Field, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";

type Result<T> = { ok: true; data: T } | { ok: false; error: string };

/** What a pay button hands the sheet: how to start the payment, and how to send the SMS code if one is asked for. */
export type MomoFlow = {
  /** One line above the number, e.g. "GHS 350.00 · 2 people". */
  summary?: string;
  start: (payer: Payer) => Promise<Result<Started>>;
  /** Resolves to the page to wait on. */
  code: (payer: Payer, reference: string, code: string) => Promise<Result<string>>;
};

/**
 * Moolre sends a MoMo prompt to a phone, so the payer says which number and
 * network first. `run` resolves with where to go next, or an empty error if
 * they closed the sheet. Render `sheet` once near the button.
 */
export function useMomoFlow(defaultPhone = "") {
  const [open, setOpen] = useState<(MomoFlow & { done: (r: Result<string>) => void }) | null>(null);
  const run = useCallback(
    (flow: MomoFlow) =>
      new Promise<Result<string>>((resolve) =>
        // Pay buttons call this from inside a transition, and React holds a transition's updates
        // until it ends. The transition waits for this sheet, so opening it there never showed it
        // ("Starting payment…" forever). A timer takes the update out of the transition.
        setTimeout(
          () =>
            setOpen({
              ...flow,
              done: (r) => {
                setOpen(null);
                resolve(r);
              },
            }),
          0,
        ),
      ),
    [],
  );
  const sheet: ReactNode = open ? <MomoSheet flow={open} defaultPhone={defaultPhone} /> : null;
  return { run, sheet };
}

function MomoSheet({ flow, defaultPhone }: { flow: MomoFlow & { done: (r: Result<string>) => void }; defaultPhone: string }) {
  const [phone, setPhone] = useState(defaultPhone);
  const [channel, setChannel] = useState<Channel | null>(guessChannel(defaultPhone));
  const [step, setStep] = useState<"number" | "code">("number");
  const [reference, setReference] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const payer = channel ? { phone: phone.trim(), channel } : null;

  const submit = async () => {
    if (!payer) return setError("Choose the mobile money network.");
    setError("");
    setBusy(true);
    try {
      if (step === "number") {
        const r = await flow.start(payer);
        if (!r.ok) return setError(r.error);
        if (!r.data.needsOtp) return flow.done({ ok: true, data: r.data.url });
        setReference(r.data.reference);
        setStep("code");
      } else {
        const r = await flow.code(payer, reference, code);
        if (!r.ok) return setError(r.error);
        flow.done({ ok: true, data: r.data });
      }
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/40 p-0 sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label="Pay with mobile money">
      <form
        className="flex w-full max-w-[420px] flex-col gap-4 rounded-t-[20px] bg-white p-5 sm:rounded-[20px]"
        onSubmit={(e) => {
          e.preventDefault();
          void submit();
        }}
      >
        <div className="flex items-start gap-3">
          <Smartphone className="mt-1 h-5 w-5 flex-none" strokeWidth={1.6} aria-hidden="true" />
          <div className="flex flex-col gap-0.5">
            <h2 className="text-[18px] font-medium">{step === "number" ? "Pay with mobile money" : "Enter the code we texted you"}</h2>
            <p className="text-[14px] text-warm-gray">
              {step === "number"
                ? `${flow.summary ? `${flow.summary}. ` : ""}A payment prompt goes to this phone. Approve it with your MoMo PIN.`
                : `Your network sent a code to ${phone.trim()}. Type it here to send the prompt.`}
            </p>
          </div>
        </div>

        {step === "number" ? (
          <>
            <div role="radiogroup" aria-label="Network" className="grid grid-cols-3 gap-1 rounded-full border border-stone-border bg-stone-canvas p-1">
              {CHANNELS.map((c) => (
                <label
                  key={c.value}
                  className={cn("cm-press flex h-11 cursor-pointer items-center justify-center rounded-full text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cyan-signal", channel === c.value && "bg-soot text-white")}
                >
                  <input type="radio" name="momo-network" value={c.value} checked={channel === c.value} disabled={busy} onChange={() => setChannel(c.value)} className="sr-only" />
                  {c.label}
                </label>
              ))}
            </div>
            <Field label="Mobile money number">
              <input
                autoFocus
                required
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                placeholder="0241234567"
                className={`${inputClass} text-lg tabular-nums`}
                value={phone}
                onChange={(e) => {
                  setPhone(e.target.value);
                  const g = guessChannel(e.target.value);
                  if (g) setChannel(g);
                }}
              />
            </Field>
          </>
        ) : (
          <Field label="Code">
            <input autoFocus required inputMode="numeric" autoComplete="one-time-code" maxLength={12} className={`${inputClass} text-lg tabular-nums tracking-widest`} value={code} onChange={(e) => setCode(e.target.value)} />
          </Field>
        )}

        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy || (step === "number" ? !phone.trim() : !code.trim())} aria-busy={busy} className={`${primaryButtonClass} h-[52px] w-full`}>
          <Busy pending={busy} text="Sending…">{step === "number" ? "Send the prompt" : "Confirm code"}</Busy>
        </button>
        <button type="button" disabled={busy} onClick={() => flow.done({ ok: false, error: "" })} className={`${secondaryButtonClass} h-11 w-full`}>
          Cancel
        </button>
      </form>
    </div>,
    document.body,
  );
}
