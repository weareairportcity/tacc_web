"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Busy } from "@/components/camp/brand";
import { ErrorText, Field, inputClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { confirmPhoneChangeAction, startPhoneChangeAction } from "../../actions";

const local = (p: string) => (/^233\d{9}$/.test(p) ? `0${p.slice(3)}` : p);
// Enter in these boxes mustn't submit the details form around them.
const noSubmit = (go: () => void) => (e: React.KeyboardEvent) => {
  if (e.key === "Enter") {
    e.preventDefault();
    go();
  }
};

/**
 * Your details › phone number. "Change" asks for the new number, texts it a
 * 6-digit code, and switches once the code is typed back. A number someone
 * else registered with is refused. Children's numbers are their guardian's,
 * so they're changed by a coordinator.
 */
export function PhoneChange({ slug, phone }: { slug: string; phone: string }) {
  const router = useRouter();
  const [now, setNow] = useState(phone);
  const [step, setStep] = useState<"idle" | "number" | "code">("idle");
  const [next, setNext] = useState("");
  const [code, setCode] = useState("");
  const [sent, setSent] = useState<{ token: string; to: string } | null>(null);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, start] = useOneAtATime();
  const child = now.startsWith("child:");

  const send = () =>
    start(async () => {
      setError("");
      const r = await startPhoneChangeAction(slug, next);
      if (!r.ok) return setError(r.error);
      setSent(r.data);
      setCode("");
      setStep("code");
    });
  const confirm = () =>
    start(async () => {
      if (!sent) return;
      setError("");
      const r = await confirmPhoneChangeAction(slug, sent.token, code);
      if (!r.ok) return setError(r.error);
      setNow(r.data.phone);
      setStep("idle");
      setDone(true);
      router.refresh();
    });
  const cancel = () => {
    setStep("idle");
    setError("");
    setSent(null);
  };

  if (step === "idle")
    return (
      <Field label="Phone number" hint={child ? "This is your parent or guardian's number. To change it, ask a coordinator." : done ? "Changed. We've told your old number." : "Your codes and camp texts come here."}>
        <div className="flex gap-2">
          <input readOnly aria-readonly className={`${inputClass} flex-1 bg-stone-canvas text-[#57534e]`} value={child ? "Your parent or guardian's" : local(now)} />
          {!child && (
            <button type="button" onClick={() => { setDone(false); setNext(""); setStep("number"); }} className={`${secondaryButtonClass} h-12 flex-none px-5`}>
              Change
            </button>
          )}
        </div>
      </Field>
    );

  return (
    <div className="flex flex-col gap-3 rounded-[12px] border border-stone-border bg-stone-canvas p-4">
      {step === "number" ? (
        <>
          <Field label="Your new phone number" hint="We'll text it a code to check it's yours.">
            <input
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              autoFocus
              className={inputClass}
              value={next}
              onChange={(e) => setNext(e.target.value)}
              onKeyDown={noSubmit(send)}
              placeholder="024 555 0101"
            />
          </Field>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={send} disabled={pending || !next.trim()} className={primaryButtonClass}>
              <Busy pending={pending}>Text me a code</Busy>
            </button>
            <button type="button" onClick={cancel} className={secondaryButtonClass}>
              Cancel
            </button>
          </div>
        </>
      ) : (
        <>
          <Field label={`The code we texted to ${sent?.to ?? "your new number"}`} hint="It expires in 15 minutes.">
            <input
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              className={`${inputClass} tracking-[0.3em] tabular-nums`}
              value={code}
              onChange={(e) => setCode(e.target.value.replace(/\D/g, "").slice(0, 6))}
              onKeyDown={noSubmit(confirm)}
              placeholder="000000"
            />
          </Field>
          {error && <ErrorText>{error}</ErrorText>}
          <div className="flex flex-wrap gap-2">
            <button type="button" onClick={confirm} disabled={pending || code.length !== 6} className={primaryButtonClass}>
              <Busy pending={pending}>Use this number</Busy>
            </button>
            <button type="button" onClick={() => { setError(""); setStep("number"); }} className={secondaryButtonClass}>
              Different number
            </button>
            <button type="button" onClick={cancel} className={secondaryButtonClass}>
              Cancel
            </button>
          </div>
        </>
      )}
    </div>
  );
}
