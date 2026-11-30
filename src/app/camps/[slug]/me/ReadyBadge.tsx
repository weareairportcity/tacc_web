"use client";

import { useEffect, useRef } from "react";
import { Check } from "lucide-react";

/**
 * The check on "You're all set". It pops once on this phone, when they first
 * see it, and is still afterwards: the Home page is opened often, so a
 * celebration that replays every visit would turn into noise.
 */
export function ReadyBadge({ slug }: { slug: string }) {
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    const key = `commune.ready.${slug}`;
    try {
      if (localStorage.getItem(key)) return;
      localStorage.setItem(key, "1");
    } catch {
      // Without storage it just stays still.
      return;
    }
    ref.current?.classList.add("cm-badge-pop");
  }, [slug]);
  return (
    <span ref={ref} className="flex h-12 w-12 flex-none items-center justify-center rounded-full bg-cyan-signal">
      <Check className="h-6 w-6 text-ink-black" strokeWidth={2.4} aria-hidden="true" />
    </span>
  );
}
