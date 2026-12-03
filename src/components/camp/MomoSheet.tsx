"use client";

import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Smartphone } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { ModalCard } from "@/components/camp/ModalCard";
import { CHANNELS, guessChannel, type Channel, type Payer, type Started } from "@/lib/camp/momo";
import { ErrorText, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";

/** Ghana mobile numbers are 10 digits with the leading 0; Moolre's SMS code is 6 digits (seen on MTN). */
const PHONE_DIGITS = 10;
const CODE_DIGITS = 6;
/** How long before a new code can be asked for. Moolre locks a number that asks too often. */
const RESEND_WAIT_S = 60;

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
  // One new code per sheet; a second go is usually what gets a number locked.
  const [wait, setWait] = useState(0);
  const [resent, setResent] = useState(false);
  const [resending, setResending] = useState(false);
  /** A number Moolre has locked: its button stays off until another number is typed. */
  const [locked, setLocked] = useState("");

  useEffect(() => {
    if (wait <= 0) return;
    const t = setTimeout(() => setWait((s) => s - 1), 1000);
    return () => clearTimeout(t);
  }, [wait]);

  const refused = (message: string) => {
    setError(message);
    if (/too many codes/i.test(message)) setLocked(phone);
  };

  const payer = channel ? { phone, channel } : null;

  const submit = async () => {
    if (!payer) return setError("Choose the mobile money network.");
    setError("");
    setBusy(true);
    try {
      if (step === "number") {
        const r = await flow.start(payer);
        if (!r.ok) return refused(r.error);
        if (!r.data.needsOtp) return flow.done({ ok: true, data: r.data.url });
        setReference(r.data.reference);
        setCode("");
        setResent(false);
        setWait(RESEND_WAIT_S);
        setStep("code");
      } else {
        const r = await flow.code(payer, reference, code);
        if (!r.ok) return refused(r.error);
        flow.done({ ok: true, data: r.data });
      }
    } finally {
      setBusy(false);
    }
  };

  // Starting again replaces the waiting payment, so the old code goes with it.
  const resend = async () => {
    if (!payer) return;
    setError("");
    setBusy(true);
    setResending(true);
    try {
      const r = await flow.start(payer);
      setCode("");
      if (!r.ok) {
        // The old payment may already be closed, so its code is no use: back to the start.
        setStep("number");
        return refused(r.error);
      }
      if (!r.data.needsOtp) return flow.done({ ok: true, data: r.data.url });
      setReference(r.data.reference);
      setResent(true);
    } finally {
      setBusy(false);
      setResending(false);
    }
  };

  return (
    <ModalCard label="Pay with mobile money" onCancel={() => flow.done({ ok: false, error: "" })}>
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
            <DigitBoxes key={reference} label="SMS code" length={CODE_DIGITS} value={code} onChange={setCode} autoComplete="one-time-code" disabled={busy} />
          </div>
        )}

        {step === "code" &&
          (resent ? (
            <p role="status" className="text-[14px] text-warm-gray">
              We asked for a new code. Use only the newest one. If none arrives, cancel and pay from another number.
            </p>
          ) : (
            <button
              type="button"
              disabled={busy || wait > 0}
              onClick={() => void resend()}
              className="cm-press -my-2 h-11 self-center rounded-full px-4 text-[14px] font-medium underline underline-offset-4 disabled:font-normal disabled:text-warm-gray disabled:no-underline"
            >
              {resending ? "Sending a new code…" : wait > 0 ? <span className="tabular-nums">No code? Send it again in {wait}s</span> : "Send the code again"}
            </button>
          ))}

        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={busy || (step === "number" ? phone.length !== PHONE_DIGITS || phone === locked : code.length !== CODE_DIGITS)} aria-busy={busy && !resending} className={`${primaryButtonClass} h-[52px] w-full`}>
          <Busy pending={busy && !resending} text="Sending…">{step === "number" ? "Send the prompt" : "Confirm code"}</Busy>
        </button>
        <button type="button" disabled={busy} onClick={() => flow.done({ ok: false, error: "" })} className={`${secondaryButtonClass} h-11 w-full`}>
          Cancel
        </button>
      </form>
    </ModalCard>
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
