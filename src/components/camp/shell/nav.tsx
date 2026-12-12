"use client";

import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useRef, useState } from "react";
import { Bell, BedDouble, Bus, Megaphone, BookOpen, HeartPulse, ChartColumn, HandCoins, Clock, CreditCard, Ellipsis, Inbox, KeyRound, LayoutGrid, MessageSquare, MessageSquareHeart, ScanLine, Search, Settings, Smartphone, Users, UtensilsCrossed, X } from "lucide-react";
import type { FoundPerson } from "@/lib/camp/reports";
import { cn } from "@/lib/utils";
import { STATUS_COLOR, STATUS_WORD } from "../ui";
import { findPeopleAction } from "@/app/admin/camp/actions";
import { openPersonHref } from "./PersonOnThisPage";
import { BarItem, FloatingBar } from "./FloatingBar";

/**
 * Commune's coordinator navigation: a rail on wide screens, a bottom bar on
 * phones. Five places used every day, then the rest under More (Requests
 * carries its count, and shows on Today while any are waiting).
 */

type Item = { path: string; label: string; icon: typeof Users };

export const NAV: Item[] = [
  { path: "", label: "Today", icon: LayoutGrid },
  { path: "/people", label: "People", icon: Users },
  { path: "/rooms", label: "Rooms", icon: BedDouble },
  { path: "/check-in", label: "Check-in", icon: ScanLine },
  { path: "/money", label: "Money", icon: CreditCard },
  { path: "/requests", label: "Requests", icon: Inbox },
  { path: "/arrivals", label: "Arrivals", icon: Bus },
  { path: "/complaints", label: "Complaints", icon: Megaphone },
  { path: "/app", label: "The app", icon: Smartphone },
  { path: "/health", label: "Health", icon: HeartPulse },
  { path: "/texts", label: "Texts", icon: MessageSquare },
  { path: "/history", label: "History", icon: Clock },
  { path: "/feedback", label: "Feedback", icon: MessageSquareHeart },
  { path: "/settings", label: "Settings", icon: Settings },
];
// Wide screens: these five always show; the rest sit under More.
const MAIN = ["", "/people", "/rooms", "/check-in", "/money"];
// Leaders scan for food and mark their people present: check-in is for coordinators and key distributors.
const LEADER_NAV: Item[] = [
  { path: "/people", label: "People", icon: Users },
  { path: "/check-in", label: "Food & attendance", icon: UtensilsCrossed },
  { path: "/complaints", label: "Complaints", icon: Megaphone },
];
// Key distributors: check people of their room type in, and hand out its keys.
const KEYS_NAV: Item[] = [
  { path: "/check-in", label: "Scan", icon: ScanLine },
  { path: "/keys", label: "Keys", icon: KeyRound },
  { path: "/notifications", label: "Notifications", icon: Bell },
];
// The food team: food scans and attendance (tabs on the one page), nothing else.
const FOOD_NAV: Item[] = [{ path: "/check-in", label: "Food & attendance", icon: UtensilsCrossed }];
// The Pastor oversees the camp: the report, and paying for people. Nothing else.
const PASTOR_NAV: Item[] = [
  { path: "/report", label: "Report", icon: ChartColumn },
  { path: "/pay", label: "Pay", icon: HandCoins },
];
// The medical team: find anyone, and what was sent to them. Nothing else.
const MEDICAL_NAV: Item[] = [
  { path: "/medical", label: "Find", icon: HeartPulse },
  { path: "/notifications", label: "Notifications", icon: Bell },
];
// Phones: four destinations and More (the rest).
const BAR = ["", "/people", "/check-in", "/rooms"];

// The pages inside Rooms, shown under it in the rail. "" is the default (All rooms).
const ROOM_TABS = [
  ["", "All rooms"],
  ["assign", "Place people"],
  ["keys", "Keys"],
  ["types", "Room types"],
] as const;

function RoomTabs({ base }: { base: string }) {
  const tab = useSearchParams().get("tab") ?? "";
  const current = ROOM_TABS.some(([t]) => t && t === tab) ? tab : "";
  return (
    <div className="mb-1 ml-[21px] flex flex-col gap-0.5 border-l border-stone-border pl-2" role="group" aria-label="Rooms">
      {ROOM_TABS.map(([t, label]) => (
        <Link prefetch={false}
          key={t || "all"}
          href={t ? `${base}/rooms?tab=${t}` : `${base}/rooms`}
          aria-current={current === t ? "page" : undefined}
          className={cn(
            "flex h-9 items-center rounded-[8px] px-3 text-[14px] font-medium transition-colors",
            current === t ? "bg-white text-ink-black shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_#e8e6e5]" : "cm-hover text-warm-gray",
          )}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}

// The pages inside Money, shown under it in the rail.
const MONEY_TABS = [
  ["", "Overview"],
  ["/receipts", "Receipts"],
] as const;

function MoneyTabs({ base }: { base: string }) {
  const pathname = usePathname();
  const current = pathname.startsWith(`${base}/money/receipts`) ? "/receipts" : "";
  return (
    <div className="mb-1 ml-[21px] flex flex-col gap-0.5 border-l border-stone-border pl-2" role="group" aria-label="Money">
      {MONEY_TABS.map(([t, label]) => (
        <Link prefetch={false}
          key={t || "overview"}
          href={`${base}/money${t}`}
          aria-current={current === t ? "page" : undefined}
          className={cn(
            "flex h-9 items-center rounded-[8px] px-3 text-[14px] font-medium transition-colors",
            current === t ? "bg-white text-ink-black shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_#e8e6e5]" : "cm-hover text-warm-gray",
          )}
        >
          {label}
        </Link>
      ))}
    </div>
  );
}

function useActive(base: string) {
  const pathname = usePathname();
  return (path: string) => (path === "" ? pathname === base : pathname.startsWith(base + path));
}

export function Rail({
  base,
  leader,
  pastor = false,
  medical = false,
  keys = false,
  food = false,
  requests,
  complaints = 0,
}: {
  base: string;
  leader: boolean;
  pastor?: boolean;
  medical?: boolean;
  keys?: boolean;
  food?: boolean;
  requests: number;
  complaints?: number;
}) {
  const active = useActive(base);
  const link = ({ path, label, icon: Icon }: Item, quiet = false) => {
    const on = active(path) && !quiet;
    return (
      <Link prefetch={false}
        key={path}
        href={base + path}
        aria-current={on ? "page" : undefined}
        className={cn(
          "flex h-[42px] items-center gap-3 rounded-[10px] px-3 font-medium transition-colors",
          on ? "bg-white text-ink-black shadow-[0_1px_2px_rgba(0,0,0,0.06),0_0_0_1px_#e8e6e5]" : "cm-hover text-[#57534e]",
        )}
      >
        <Icon className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />
        {label}
        {path === "/requests" && requests > 0 && (
          <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-cyan-signal px-1.5 text-[11px] font-semibold text-ink-black">
            {requests}
            <span className="sr-only"> waiting</span>
          </span>
        )}
        {path === "/complaints" && complaints > 0 && (
          <span className="ml-auto flex h-5 min-w-5 items-center justify-center rounded-full bg-cyan-signal px-1.5 text-[11px] font-semibold text-ink-black">
            {complaints}
            <span className="sr-only"> unread</span>
          </span>
        )}
      </Link>
    );
  };
  // Rooms and Money open up to their subtabs while you are inside them.
  const withSubtabs = (item: Item) =>
    item.path === "/money" && !leader && !pastor && !medical && active("/money") ? (
      <div key={item.path} className="flex flex-col gap-0.5">
        {link(item, true)}
        <MoneyTabs base={base} />
      </div>
    ) : item.path === "/rooms" && !leader && !pastor && !medical && active("/rooms") ? (
      <div key={item.path} className="flex flex-col gap-0.5">
        {link(item, true)}
        <Suspense fallback={null}>
          <RoomTabs base={base} />
        </Suspense>
      </div>
    ) : (
      link(item)
    );
  if (pastor || medical || keys || food)
    return (
      <nav aria-label={pastor ? "Pastor" : medical ? "Medical team" : food ? "Food team" : "Key distributor"} className="flex flex-col gap-0.5 text-sm">
        {(pastor ? PASTOR_NAV : medical ? MEDICAL_NAV : food ? FOOD_NAV : KEYS_NAV).map((n) => link(n))}
      </nav>
    );
  if (leader)
    return (
      <nav aria-label="Leader" className="flex flex-col gap-0.5 text-sm">
        {LEADER_NAV.map((n) => link(n))}
        <Link prefetch={false} href="/leaders/guide" className="cm-hover mt-3 flex h-9 items-center gap-2 rounded-[10px] px-3 text-[13px] font-medium text-warm-gray">
          <BookOpen className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Guide
        </Link>
      </nav>
    );
  const rest = NAV.filter((n) => !MAIN.includes(n.path));
  return (
    <nav aria-label="Coordinator" className="flex flex-col gap-0.5 text-sm">
      {NAV.filter((n) => MAIN.includes(n.path)).map(withSubtabs)}
      <details open={rest.some((n) => active(n.path)) || undefined} className="group mt-3">
        <summary className="cm-hover flex h-9 cursor-pointer list-none items-center gap-2 rounded-[10px] px-3 text-[13px] font-medium text-warm-gray [&::-webkit-details-marker]:hidden">
          <Ellipsis className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
          More
          {requests + complaints > 0 && (
            <span className="ml-auto h-2 w-2 rounded-full bg-cyan-signal group-open:hidden">
              <span className="sr-only">{requests} requests waiting, {complaints} unread complaints</span>
            </span>
          )}
        </summary>
        <div className="mt-0.5 flex flex-col gap-0.5">
          {rest.map((n) => link(n))}
          <Link prefetch={false} href="/admin/camp/guide" className="cm-hover flex h-[42px] items-center gap-3 rounded-[10px] px-3 font-medium text-[#57534e]">
            <BookOpen className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />
            Guide
          </Link>
        </div>
      </details>
    </nav>
  );
}

export function BottomBar({
  base,
  leader,
  pastor = false,
  medical = false,
  keys = false,
  food = false,
  requests,
  complaints = 0,
}: {
  base: string;
  leader: boolean;
  pastor?: boolean;
  medical?: boolean;
  keys?: boolean;
  food?: boolean;
  requests: number;
  complaints?: number;
}) {
  const active = useActive(base);
  const items = food
    ? FOOD_NAV
    : keys
    ? KEYS_NAV
    : medical
      ? MEDICAL_NAV
      : pastor
        ? PASTOR_NAV
        : leader
          ? LEADER_NAV
          : [...NAV.filter((n) => BAR.includes(n.path)), { path: "/more", label: "More", icon: Ellipsis }];
  const moreActive = !leader && !pastor && !medical && !keys && !food && NAV.some((n) => !BAR.includes(n.path) && active(n.path));
  return (
    <FloatingBar label="Coordinator" className="lg:hidden">
      {items.map(({ path, label, icon }) => (
        <BarItem
          key={path}
          href={base + path}
          label={label}
          icon={icon}
          on={path === "/more" ? moreActive || active("/more") : active(path)}
          dot={(path === "/more" && requests + complaints > 0) || (path === "/complaints" && complaints > 0)}
          dotLabel={path === "/more" ? `${requests} requests waiting, ${complaints} unread complaints` : `${complaints} unread complaints`}
        />
      ))}
    </FloatingBar>
  );
}

/**
 * "Find a person" in the top bar: results as you type, arrows and Enter to
 * pick, Escape to close. "/" jumps here from anywhere. Coordinators open the
 * person's panel; leaders get their filtered list.
 */
export function FindPerson({ base, campId, leader, className, autoFocus }: { base: string; campId: string; leader: boolean; className?: string; autoFocus?: boolean }) {
  const router = useRouter();
  const pathname = usePathname();
  const ref = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<FoundPerson[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [searching, setSearching] = useState(false);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const typing = e.target instanceof HTMLElement && /^(INPUT|TEXTAREA|SELECT)$/.test(e.target.tagName);
      if (e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) {
        e.preventDefault();
        ref.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    const q = term.trim();
    if (q.length < 2) return;
    let stale = false;
    const timer = setTimeout(async () => {
      setSearching(true);
      const r = await findPeopleAction(campId, q);
      if (stale) return;
      setSearching(false);
      setFound(r.ok ? r.data : []);
      setActive(0);
    }, 150);
    return () => {
      stale = true;
      clearTimeout(timer);
    };
  }, [term, campId]);

  const q = term.trim();
  const shown = q.length >= 2 ? found : [];
  const go = (person?: FoundPerson) => {
    setOpen(false);
    setTerm("");
    ref.current?.blur();
    if (person && !leader) router.push(openPersonHref(pathname, new URLSearchParams(window.location.search), base, person.id), { scroll: false });
    else router.push(`${base}/people${q ? `?q=${encodeURIComponent(person?.full_name ?? q)}` : ""}`);
  };

  return (
    <div className={cn("relative", className)}>
      <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-warm-gray" strokeWidth={1.6} aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        role="combobox"
        aria-expanded={open && q.length >= 2}
        aria-controls="find-person-results"
        aria-activedescendant={open && shown[active] ? `find-${shown[active].id}` : undefined}
        aria-autocomplete="list"
        aria-label="Find a person"
        placeholder="Find a person"
        autoFocus={autoFocus}
        value={term}
        onChange={(e) => {
          setTerm(e.target.value);
          setOpen(true);
        }}
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(() => setOpen(false), 150)}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") {
            e.preventDefault();
            setActive((a) => Math.min(a + 1, shown.length));
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            setActive((a) => Math.max(a - 1, 0));
          } else if (e.key === "Enter") {
            e.preventDefault();
            go(shown[active]);
          } else if (e.key === "Escape") {
            setOpen(false);
            ref.current?.blur();
          }
        }}
        className="h-10 w-full rounded-full border border-stone-border bg-white pl-10 pr-10 text-sm placeholder:text-warm-gray focus:outline-2 focus:outline-offset-1 focus:outline-cyan-signal [&::-webkit-search-cancel-button]:hidden"
      />
      <kbd className="pointer-events-none absolute right-3 top-1/2 hidden -translate-y-1/2 rounded-md border border-stone-border bg-stone-canvas px-1.5 text-xs text-warm-gray sm:block">/</kbd>
      {open && q.length >= 2 && (
        <ul
          id="find-person-results"
          role="listbox"
          aria-label="People found"
          className="cm-pop absolute left-0 right-0 top-12 z-50 origin-top overflow-hidden rounded-[12px] border border-stone-border bg-white p-1.5 shadow-[0_16px_40px_rgba(17,12,46,0.14)]"
        >
          {shown.map((p, i) => (
            <li
              key={p.id}
              id={`find-${p.id}`}
              role="option"
              aria-selected={i === active}
              onMouseDown={(e) => {
                e.preventDefault();
                go(p);
              }}
              onMouseEnter={() => setActive(i)}
              className={cn("flex min-h-12 cursor-pointer items-center gap-3 rounded-[8px] px-3", i === active && "bg-stone-canvas")}
            >
              <span className={cn("h-2 w-2 flex-none rounded-[2px]", STATUS_COLOR[p.status])} aria-hidden="true" />
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-sm font-medium">{p.full_name}</span>
                <span className="truncate text-xs text-warm-gray">
                  {p.fellowship} · {STATUS_WORD[p.status]}
                  {p.room_label ? ` · ${p.room_label}` : ""}
                </span>
              </span>
            </li>
          ))}
          {shown.length === 0 && <li className="px-3 py-3 text-sm text-warm-gray">{searching ? "Searching…" : `Nobody called “${q}”`}</li>}
          {shown.length > 0 && (
            <li
              role="option"
              aria-selected={active === shown.length}
              onMouseDown={(e) => {
                e.preventDefault();
                go();
              }}
              className={cn("mt-1 flex min-h-10 cursor-pointer items-center rounded-[8px] border-t border-stone-border px-3 text-[13px] text-warm-gray", active === shown.length && "bg-stone-canvas")}
            >
              See everyone matching “{q}”
            </li>
          )}
        </ul>
      )}
    </div>
  );
}

/** Phones: a search button that opens the same live search full width under the header. */
export function PhoneSearch({ base, campId, leader }: { base: string; campId: string; leader: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="ml-auto sm:hidden">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        aria-label={open ? "Close search" : "Find a person"}
        className="cm-press flex h-11 w-11 items-center justify-center rounded-full border border-stone-border bg-white"
      >
        {open ? <X className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" /> : <Search className="h-[18px] w-[18px]" strokeWidth={1.6} aria-hidden="true" />}
      </button>
      {open && (
        <div className="cm-pop absolute inset-x-0 top-16 z-40 border-b border-stone-border bg-stone-canvas px-4 py-3">
          <FindPerson base={base} campId={campId} leader={leader} autoFocus />
        </div>
      )}
    </div>
  );
}
