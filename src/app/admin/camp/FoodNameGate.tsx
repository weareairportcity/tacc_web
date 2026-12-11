"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Busy } from "@/components/camp/brand";
import { inputClass, primaryButtonClass } from "@/components/camp/ui";
import { foodNameAction } from "./session";

/**
 * A food team code with no name yet: the name comes first, whatever brought them here
 * (an old copy of the sign-in page skips the step). Their food scans carry it.
 */
export function FoodNameGate({ slot }: { slot: string }) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  return (
    <div className="mx-auto flex min-h-dvh max-w-[400px] flex-col justify-center gap-6 px-6 py-10">
      <h1 className="font-display text-[34px] leading-[1.1] tracking-[-0.022em]">What&apos;s your name?</h1>
      <p className="-mt-3 text-[15px] leading-relaxed text-warm-gray">{slot}. Everyone you scan for food shows your name in the history.</p>
      <form
        className="flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          setPending(true);
          const r = await foodNameAction(name).catch(() => ({ ok: false as const, error: "No signal. Try again." }));
          if (!r.ok) {
            setPending(false);
            return setError(r.error);
          }
          router.refresh();
        }}
      >
        <input
          required
          autoFocus
          autoComplete="name"
          autoCapitalize="words"
          minLength={2}
          maxLength={80}
          placeholder="Your full name"
          aria-label="Your name"
          className={`${inputClass} h-14 text-lg`}
          value={name}
          onChange={(e) => setName(e.target.value)}
        />
        {error && (
          <p role="alert" className="text-sm text-[#bd2c1a]">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending} aria-busy={pending} className={`${primaryButtonClass} h-[52px]`}>
          <Busy pending={pending} text="Saving…">Continue</Busy>
        </button>
      </form>
    </div>
  );
}
