"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import type { LucideIcon } from "lucide-react";
import { cn } from "@/lib/utils";

const IDLE_MS = 3200;

/**
 * Commune's bottom navigation on phones: a floating pill. While it's being
 * used it's full size with its labels; after a few quiet seconds it shrinks
 * to icons and sits a little smaller and fainter, and any touch, focus or
 * page change brings it back. It steps out of the way while a text box has
 * the keyboard. Motion is off under reduced-motion.
 */
export function FloatingBar({ label, className, children }: { label: string; className?: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const [idle, setIdle] = useState(false);
  const [typing, setTyping] = useState(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

  const arm = () => {
    clearTimeout(timer.current);
    timer.current = setTimeout(() => setIdle(true), IDLE_MS);
  };
  const wake = () => {
    setIdle(false);
    arm();
  };
  // Full size on arrival and on every page change, then settles.
  const [seen, setSeen] = useState(pathname);
  if (seen !== pathname) {
    setSeen(pathname);
    setIdle(false);
  }
  useEffect(() => {
    arm();
    return () => clearTimeout(timer.current);
  }, [pathname]);
  useEffect(() => {
    const field = (t: EventTarget | null) => t instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName) && !["checkbox", "radio", "button", "submit", "file"].includes((t as HTMLInputElement).type);
    const on = (e: FocusEvent) => field(e.target) && setTyping(true);
    const off = () => setTyping(false);
    document.addEventListener("focusin", on);
    document.addEventListener("focusout", off);
    return () => {
      document.removeEventListener("focusin", on);
      document.removeEventListener("focusout", off);
    };
  }, []);

  return (
    <nav
      aria-label={label}
      data-idle={idle ? "true" : "false"}
      onPointerDown={wake}
      onPointerEnter={wake}
      onFocus={wake}
      className={cn(
        "cm-floatbar group/bar fixed bottom-[max(12px,env(safe-area-inset-bottom))] left-1/2 z-40 flex w-[min(calc(100vw-24px),400px)] -translate-x-1/2 origin-bottom items-stretch rounded-full border border-stone-border bg-white/90 p-1.5 shadow-[0_12px_45px_rgba(17,12,46,0.14)] backdrop-blur-md",
        "transition-[transform,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] motion-reduce:transition-none",
        "data-[idle=true]:translate-y-0 data-[idle=true]:scale-[0.93] data-[idle=true]:opacity-80",
        typing && "pointer-events-none translate-y-24 opacity-0",
        className,
      )}
    >
      {children}
    </nav>
  );
}

/** One place in the pill: its icon (filled soot pill when current), then its label while the bar is awake. */
export function BarItem({ href, label, icon: Icon, on, dot, dotLabel }: { href: string; label: string; icon: LucideIcon; on: boolean; dot?: boolean; dotLabel?: string }) {
  return (
    <Link
      href={href}
      aria-current={on ? "page" : undefined}
      className={cn("cm-press relative flex min-h-12 flex-1 flex-col items-center justify-center rounded-full text-[11px]", on ? "font-semibold text-ink-black" : "font-medium text-warm-gray")}
    >
      <span className={cn("flex h-9 w-12 items-center justify-center rounded-full transition-colors", on && "bg-soot text-white")}>
        <Icon className="h-5 w-5" strokeWidth={1.6} aria-hidden="true" />
      </span>
      <span className="max-h-4 overflow-hidden leading-4 transition-[max-height,opacity] duration-300 ease-[cubic-bezier(0.23,1,0.32,1)] group-data-[idle=true]/bar:max-h-0 group-data-[idle=true]/bar:opacity-0 motion-reduce:transition-none">
        {label}
      </span>
      {dot && (
        <span className="absolute right-[calc(50%-24px)] top-1 h-2.5 w-2.5 rounded-full border-2 border-white bg-cyan-signal">
          <span className="sr-only">{dotLabel}</span>
        </span>
      )}
    </Link>
  );
}
