"use client";

import { useCallback, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Smartphone } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { CHANNELS, guessChannel, type Channel, type Payer, type Started } from "@/lib/camp/momo";
import { ErrorText, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";

/** Ghana mobile numbers are 10 digits with the leading 0; Moolre's SMS code is 6 digits (seen on MTN). */
const PHONE_DIGITS = 10;
const CODE_DIGITS = 6;

/** "+233 24 123 4567", "233241234567" or "0241234567" → "0241234567" (as far as it goes). */
const localDigits = (input: string) => {
  const d = input.replace(/\D/g, "");
  return (d.startsWith("233") && d.length > 3 ? `0${d.slice(3)}` : d).slice(0, PHONE_DIGITS);
};

/** 0241234567 → "024 123 4567", for the eye only; the digits are what is kept. */
const spaced = (d: string) => [d.slice(0, 3), d.slice(3, 6), d.slice(6)].filter(Boolean).join(" ");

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
  const [phone, setPhone] = useState(localDigits(defaultPhone));
  const [channel, setChannel] = useState<Channel | null>(guessChannel(defaultPhone));
  const [step, setStep] = useState<"number" | "code">("number");
  const [reference, setReference] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const payer = channel ? { phone, channel } : null;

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
                : `Your network sent a ${CODE_DIGITS}-digit code to ${phone}. Type it here to send the prompt.`}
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
            <div className="flex flex-col gap-1.5">
              <label htmlFor="momo-number" className="text-sm font-medium">
                Mobile money number
              </label>
              {/* One plain box (not a box per digit): paste, autofill and editing in the middle all just work. */}
              <input
                id="momo-number"
                type="tel"
                inputMode="numeric"
                autoComplete="tel-national"
                placeholder="024 123 4567"
                disabled={busy}
                className={`${inputClass} text-lg tabular-nums`}
                value={spaced(phone)}
                onChange={(e) => {
                  const v = localDigits(e.target.value);
                  setPhone(v);
                  const g = guessChannel(v);
                  if (g) setChannel(g);
                }}
              />
            </div>
          </>
        ) : (
          <div className="flex flex-col gap-1.5">
            <span className="text-sm font-medium">Code</span>
            <DigitBoxes label="SMS code" length={CODE_DIGITS} value={code} onChange={setCode} autoComplete="one-time-code" disabled={busy} />
          </div>
        )}

        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy || (step === "number" ? phone.length !== PHONE_DIGITS : code.length !== CODE_DIGITS)} aria-busy={busy} className={`${primaryButtonClass} h-[52px] w-full`}>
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

/**
 * One box per digit, over a single real input, so the phone's numbers-only keypad opens, paste works
 * and an SMS code can be filled in from the message. The boxes only show what the input holds.
 * `groups` are the positions after which a small gap is left (a phone number's 3-3-4).
 */
function DigitBoxes({
  label,
  length,
  value,
  onChange,
  autoComplete,
  groups = [],
  disabled,
  normalize,
}: {
  label: string;
  length: number;
  value: string;
  onChange: (digits: string) => void;
  autoComplete: string;
  groups?: number[];
  disabled?: boolean;
  /** Turns what was typed or pasted into the digits to keep (a pasted +233 number becomes 0…). */
  normalize?: (raw: string) => string;
}) {
  const [focused, setFocused] = useState(false);
  return (
    <div className="relative">
      <div className="flex justify-center" aria-hidden="true">
        {Array.from({ length }, (_, i) => (
          <span
            key={i}
            className={cn(
              "mx-[2px] flex h-12 min-w-0 max-w-[40px] flex-1 items-center justify-center rounded-[8px] border bg-white text-xl tabular-nums",
              groups.includes(i) && "ml-[10px]",
              focused && i === Math.min(value.length, length - 1) ? "border-cyan-signal shadow-[0_0_0_1px_var(--color-cyan-signal,#3ba6f1)]" : "border-stone-muted",
            )}
          >
            {value[i] ?? ""}
          </span>
        ))}
      </div>
      <input
        autoFocus
        type="text"
        inputMode="numeric"
        pattern="[0-9]*"
        autoComplete={autoComplete}
        aria-label={`${label}, ${length} digits`}
        disabled={disabled}
        value={value}
        onChange={(e) => onChange(normalize ? normalize(e.target.value) : e.target.value.replace(/\D/g, "").slice(0, length))}
        onFocus={(e) => {
          setFocused(true);
          const end = e.currentTarget.value.length;
          e.currentTarget.setSelectionRange(end, end);
        }}
        onBlur={() => setFocused(false)}
        // Transparent but real: 16px stops iPhone zooming in, and the caret stays hidden under the boxes.
        className="absolute inset-0 h-full w-full cursor-text bg-transparent text-[16px] text-transparent caret-transparent outline-none"
      />
    </div>
  );
}
