"use client";

import { useState } from "react";
import { Busy } from "@/components/camp/brand";
import { foodNameAction, leaderSignInAction } from "../session";

const failed = { ok: false as const, error: "Something went wrong. Please try again." };
const field =
  "h-16 w-full rounded-[12px] border border-white/20 bg-white/5 px-4 text-white placeholder:text-white/30 focus:outline-2 focus:outline-offset-2 focus:outline-cyan-signal";
const submit =
  "cm-press inline-flex h-[52px] w-full items-center justify-center gap-2 rounded-full border border-cyan-edge bg-cyan-signal text-base font-medium text-ink-black disabled:opacity-60";

/** The code, then, for a food team code, whose hands it's in: that name goes on their food scans. */
export function LeaderSignIn({ next }: { next: string }) {
  const [code, setCode] = useState("");
  const [name, setName] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [pending, setPending] = useState(false);
  // A full page load, so it always lands on a page (see the coordinators' SignInForm).
  const go = () => window.location.replace(next);

  if (name !== null) {
    return (
      <form
        className="cm-rise flex flex-col gap-4"
        onSubmit={async (e) => {
          e.preventDefault();
          setError("");
          setPending(true);
          const r = await foodNameAction(name).catch(() => failed);
          if (!r.ok) {
            setPending(false);
            return setError(r.error);
          }
          go();
        }}
      >
        <label className="flex flex-col gap-2">
          <span className="text-sm font-medium">What&apos;s your name?</span>
          <input
            required
            autoFocus
            autoComplete="name"
            autoCapitalize="words"
            minLength={2}
            maxLength={80}
            placeholder="Your full name"
            aria-describedby="name-hint"
            className={`${field} text-xl`}
            value={name}
            onChange={(e) => setName(e.target.value)}
          />
          <span id="name-hint" className="text-[13px] text-stone-muted">
            Food team. Everyone you scan for food shows your name in the history.
          </span>
        </label>
        {error && (
          <p role="alert" className="text-sm text-white">
            {error}
          </p>
        )}
        <button type="submit" disabled={pending} aria-busy={pending} className={submit}>
          <Busy pending={pending} text="Saving…">Continue</Busy>
        </button>
      </form>
    );
  }

  return (
    <form
      className="cm-rise flex flex-col gap-4"
      style={{ animationDelay: "60ms" }}
      onSubmit={async (e) => {
        e.preventDefault();
        setError("");
        setPending(true);
        // A failed request mustn't leave the button on "Signing in…" for ever.
        const r = await leaderSignInAction(code).catch(() => failed);
        if (!r.ok) {
          setPending(false);
          return setError(r.error);
        }
        if (r.askName !== undefined) {
          setPending(false);
          return setName(r.askName);
        }
        go();
      }}
    >
      <label className="flex flex-col gap-2">
        <span className="text-sm font-medium">Your leader code</span>
        <input
          required
          autoComplete="one-time-code"
          autoCapitalize="characters"
          spellCheck={false}
          placeholder="ABCDE-FGHJK"
          aria-describedby="code-hint"
          className={`${field} text-center font-mono text-2xl uppercase tracking-[0.18em]`}
          value={code}
          onChange={(e) => setCode(e.target.value)}
        />
        <span id="code-hint" className="text-[13px] text-stone-muted">
          From the camp admin. Dashes and spaces are fine.
        </span>
      </label>
      {error && (
        <p role="alert" className="text-sm text-white">
          {error}
        </p>
      )}
      <button type="submit" disabled={pending} aria-busy={pending} className={submit}>
        <Busy pending={pending} text="Signing in…">Sign in</Busy>
      </button>
    </form>
  );
}
