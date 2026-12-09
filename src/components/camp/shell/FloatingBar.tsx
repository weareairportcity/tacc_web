"use client";

import Link, { useLinkStatus } from "next/link";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Commune's bottom navigation on phones: a floating pill, always full size
 * with its labels (people aren't used to icon-only bars). No blur, no
 * shrinking and no hiding, so it's always there to touch and never lags.
 */
export function FloatingBar({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  return (
    <nav
      aria-label={label}
      className={cn(
        "cm-floatbar fixed bottom-[max(12px,env(safe-area-inset-bottom))] left-1/2 z-40 flex w-[min(calc(100vw-24px),400px)] -translate-x-1/2 items-stretch rounded-full border border-stone-border bg-white p-1.5 shadow-[0_8px_28px_rgba(17,12,46,0.14)]",
        className,
      )}
    >
      {children}
    </nav>
  );
}

/** The icon and label. While its page is loading it already looks selected, so a tap answers at once. */
function Face({ label, icon: Icon, on }: { label: string; icon: LucideIcon; on: boolean }) {
  const { pending } = useLinkStatus();
  const lit = on || pending;
  return (
    <>
      <span className={cn("flex h-9 w-14 items-center justify-center rounded-full", lit && "bg-soot text-white")}>
        <Icon className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
      </span>
      <span className={cn("text-[11px] leading-4", lit ? "font-semibold text-ink-black" : "font-medium text-warm-gray")}>{label}</span>
    </>
  );
}

export function BarItem({ href, label, icon, on, dot, dotLabel }: { href: string; label: string; icon: LucideIcon; on: boolean; dot?: boolean; dotLabel?: string }) {
  return (
    <Link prefetch={false} href={href} aria-current={on ? "page" : undefined} className="relative flex min-h-14 min-w-0 flex-1 flex-col items-center justify-center rounded-full active:opacity-70">
      <Face label={label} icon={icon} on={on} />
      {dot && (
        <span className="absolute right-[calc(50%-26px)] top-1.5 h-2.5 w-2.5 rounded-full border-2 border-white bg-cyan-signal">
          <span className="sr-only">{dotLabel}</span>
        </span>
      )}
    </Link>
  );
}
