"use client";

import { useHideMoney } from "./hide-money";
import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import Link from "next/link";
import { Bell, Camera, Check, ChevronRight, ChevronUp, CloudOff, Flashlight, KeyRound, ScanLine, Search, Shirt, UserCheck, UtensilsCrossed, X } from "lucide-react";
import type { Arrival, ScanMode } from "@/lib/camp/checkin";
import { Busy } from "@/components/camp/brand";
import { formatCedis } from "@/lib/camp/money";
import { formatAccraClock, primaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import type { Torch } from "./camera";

export type Found = Pick<Arrival, "id" | "full_name" | "fellowship" | "room_label" | "shirt_size" | "checked_in_at" | "shirt_given_at" | "fed_at" | "price_pesewas" | "paid_pesewas">;

/** Each job's tab: its name, icon, what's counted, and what the camera asks for. */
export const MODES: Record<ScanMode, { label: string; icon: typeof ScanLine; done: string; point: string }> = {
  checkin: { label: "Check-in", icon: ScanLine, done: "here", point: "Point at the QR on their pass" },
  shirt: { label: "T-shirts", icon: Shirt, done: "given", point: "Point at their QR for a T-shirt" },
  food: { label: "Food", icon: UtensilsCrossed, done: "fed today", point: "Point at their QR for food" },
  attendance: { label: "Attendance", icon: UserCheck, done: "present", point: "Point at their QR to mark them present" },
};
/** When the job was done for them, on the lists: for food, today's. */
export const doneOf = (p: Pick<Arrival, "checked_in_at" | "shirt_given_at" | "fed_at" | "attended_at">, mode: ScanMode) =>
  (mode === "checkin" ? p.checked_in_at : mode === "shirt" ? p.shirt_given_at : mode === "attendance" ? (p.attended_at ?? p.checked_in_at) : p.fed_at) ?? null;

const round = "cm-press flex flex-none items-center justify-center rounded-full border border-white/15 bg-ink-black/65 text-white";

/** A key distributor's way round the app: the camera is their whole Scan screen. */
export type Tools = { account: React.ReactNode; keysHref: string | null; inboxHref: string; unread: number; notice: string | null };

const tool = cn(round, "relative h-[56px] w-[56px] flex-col gap-0.5 !rounded-[20px] text-[11px] font-medium [text-shadow:none] [@media(max-height:700px)]:h-[48px] [@media(max-height:700px)]:w-[52px] [@media(max-height:700px)]:!rounded-2xl");

/** The full-screen camera: close and search at the top, the answer from the bottom. */
export function Scanner({
  video,
  camera,
  torch,
  onTurnOn,
  mode,
  modes,
  done,
  expected,
  last,
  online,
  waiting,
  problems,
  pending,
  searching,
  edge,
  onMode,
  onClose,
  onSearch,
  search,
  card,
  tools,
  onLists,
  lists,
}: {
  video: React.RefObject<HTMLVideoElement | null>;
  camera: "checking" | "ask" | "on" | "blocked" | "none";
  torch: Torch | null;
  onTurnOn: () => void;
  mode: ScanMode;
  /** The jobs this phone does: a tab for each when there's more than one. */
  modes: ScanMode[];
  done: number;
  expected: number;
  last: Arrival | null;
  online: boolean;
  waiting: number;
  problems: number;
  pending: boolean;
  searching: boolean;
  /** The result's colour, round the edge of the screen. */
  edge: string | null;
  onMode: (m: ScanMode) => void;
  onClose: () => void;
  onSearch: () => void;
  search: React.ReactNode;
  card: React.ReactNode;
  tools?: Tools;
  onLists: () => void;
  /** Who's arrived, over the camera (for those with no page behind it). */
  lists: React.ReactNode;
}) {
  const [ios, setIos] = useState(false);
  useEffect(() => {
    setIos(/iPhone|iPad|iPod/.test(navigator.userAgent));
    // The page behind doesn't scroll while the camera covers it.
    const before = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = before;
    };
  }, []);
  const on = camera === "on";
  const net = !online ? `No signal${waiting ? ` · ${waiting} kept` : ""}` : problems ? `${problems} ${problems === 1 ? "scan wasn't" : "scans weren't"} saved` : waiting ? `${waiting} waiting to send` : null;

  return createPortal(
    <div role="dialog" aria-modal="true" aria-label="Scanner" className="fixed inset-0 z-[55] flex justify-center bg-ink-black font-sans text-ink-black">
      <div className="relative h-full w-full max-w-[520px] overflow-hidden">
        <video ref={video} playsInline muted autoPlay className={cn("absolute inset-0 h-full w-full object-cover", !on && "hidden")} />

        {on && !card && (
          <>
            <span aria-hidden="true" className="absolute top-[47%] left-1/2 aspect-square w-[min(68vw,268px,34dvh)] -translate-x-1/2 -translate-y-1/2 rounded-[32px] shadow-[0_0_0_100vmax_rgba(0,0,0,.34)]">
              <span className="absolute top-0 left-0 h-11 w-11 rounded-tl-[32px] border-t-4 border-l-4 border-white" />
              <span className="absolute top-0 right-0 h-11 w-11 rounded-tr-[32px] border-t-4 border-r-4 border-white" />
              <span className="absolute bottom-0 left-0 h-11 w-11 rounded-bl-[32px] border-b-4 border-l-4 border-white" />
              <span className="absolute right-0 bottom-0 h-11 w-11 rounded-br-[32px] border-r-4 border-b-4 border-white" />
              <span className="cm-scanline absolute inset-x-4 top-4 h-0.5 bg-cyan-signal shadow-[0_0_14px_#3ba6f1] [--scan:calc(min(68vw,268px,34dvh)-34px)]" />
            </span>
            <p className="absolute inset-x-0 top-[calc(47%+min(34vw,134px,17dvh)+16px)] flex items-center justify-center gap-2 px-6 text-center text-[15px] text-white [@media(max-height:700px)]:hidden">
              <Busy pending={pending} text="Checking…">
                {MODES[mode].point}
              </Busy>
            </p>
          </>
        )}

        {(camera === "ask" || camera === "blocked" || camera === "none") && (
          <div className="absolute inset-0 flex flex-col bg-stone-canvas px-6 pt-[calc(env(safe-area-inset-top)+130px)] pb-[max(env(safe-area-inset-bottom),18px)] [@media(max-height:700px)]:pt-[76px]">
            <div className="my-auto flex flex-col gap-3">
              <h2 className="text-balance font-display text-[32px] leading-[1.1] tracking-[-0.02em] [@media(max-height:700px)]:text-[26px]">
                {camera === "ask" ? (
                  <>
                    Turn on the <span className="text-[#1a6cb0]">camera</span> to scan
                  </>
                ) : (
                  <>
                    The <span className="text-[#1a6cb0]">camera</span> didn&apos;t open
                  </>
                )}
              </h2>
              <p className="text-base leading-normal">
                {camera === "ask" ? "Your phone will ask next. Tap Allow." : camera === "blocked" ? "Allow the camera for this site in your phone's settings, then try again." : "This browser can't use the camera here. Find people by name."}
              </p>
              {ios && camera !== "none" && (
                <p className="rounded-2xl border border-stone-border bg-white p-4 text-sm leading-relaxed">
                  <strong className="block font-semibold">Using Safari? Stop it asking each time</strong>
                  Settings → Apps → Safari → Camera → Allow
                </p>
              )}
            </div>
            <div className="flex flex-col gap-2.5">
              {camera !== "none" && (
                <button type="button" onClick={camera === "blocked" ? () => window.location.reload() : onTurnOn} className={`${primaryButtonClass} h-[54px]`}>
                  <Camera className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" /> {camera === "blocked" ? "Try again" : "Turn on camera"}
                </button>
              )}
              <button type="button" onClick={onSearch} className="cm-press flex h-[54px] items-center justify-center gap-2 rounded-full border border-stone-border bg-white text-[15px] font-medium">
                <Search className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" /> Find by name instead
              </button>
            </div>
          </div>
        )}

        <header className="absolute inset-x-0 top-0 z-10 flex items-center gap-2 px-3 pt-[calc(env(safe-area-inset-top)+10px)]">
          {tools ? (
            tools.account
          ) : (
            <button type="button" aria-label="Close the scanner" onClick={onClose} className={cn(round, "h-[46px] w-[46px]")}>
              <X className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden="true" />
            </button>
          )}
          {modes.length < 2 ? (
            <p className="mx-auto rounded-full bg-ink-black/65 px-4 py-2.5 text-sm font-medium text-white">{MODES[mode].label}</p>
          ) : (
            <div role="tablist" aria-label="What you're doing" className="mx-auto flex rounded-full border border-white/15 bg-ink-black/65 p-[3px]">
              {modes.map((m) => {
                const Icon = MODES[m].icon;
                return (
                  <button
                    key={m}
                    type="button"
                    role="tab"
                    aria-selected={mode === m}
                    onClick={() => onMode(m)}
                    className={cn(
                      "cm-press flex h-10 items-center gap-1.5 whitespace-nowrap rounded-full text-[13px] font-medium min-[390px]:text-sm",
                      modes.length > 2 ? "px-2.5 min-[390px]:px-3" : "px-3 min-[390px]:px-3.5",
                      mode === m ? "bg-white text-ink-black" : "text-white",
                    )}
                  >
                    <Icon className={cn("hidden h-4 w-4", modes.length > 2 ? "min-[430px]:block" : "min-[390px]:block")} strokeWidth={1.7} aria-hidden="true" />
                    {MODES[m].label}
                  </button>
                );
              })}
            </div>
          )}
          <button type="button" aria-label="Find by name" onClick={onSearch} className={cn(round, "h-[46px] w-[46px]")}>
            <Search className="h-[22px] w-[22px]" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </header>

        {tools && !card && (
          <nav aria-label="Go to" className="absolute top-[calc(env(safe-area-inset-top)+66px)] right-2 flex flex-col gap-2">
            {tools.keysHref && (
              <Link prefetch={false} href={tools.keysHref} className={tool}>
                <KeyRound className="h-[22px] w-[22px]" strokeWidth={1.7} aria-hidden="true" />
                Keys
              </Link>
            )}
            <Link prefetch={false} href={tools.inboxHref} aria-label={tools.unread ? `Alerts, ${tools.unread} new` : "Alerts"} className={tool}>
              <Bell className="h-[22px] w-[22px]" strokeWidth={1.7} aria-hidden="true" />
              Alerts
              {tools.unread > 0 && (
                <span aria-hidden="true" className="absolute -top-1 -right-1 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-cyan-signal px-1 text-[11px] font-semibold text-ink-black">
                  {tools.unread > 99 ? "99+" : tools.unread}
                </span>
              )}
            </Link>
          </nav>
        )}

        <div
          className={cn("pointer-events-none absolute inset-x-0 top-[calc(env(safe-area-inset-top)+68px)] flex flex-col items-center gap-2 text-center", on ? "text-white [text-shadow:0_1px_8px_rgba(0,0,0,.6)]" : "text-ink-black")}
          aria-live="polite"
        >
          <p className="font-display text-[28px] leading-tight tracking-[-0.02em] [@media(max-height:700px)]:text-[22px]">
            <span className="tabular-nums">{done}</span> of <span className="tabular-nums">{expected}</span> {MODES[mode].done}
          </p>
          <span aria-hidden="true" className={cn("h-1 w-40 overflow-hidden rounded-full", on ? "bg-white/30" : "bg-stone-border")}>
            <span className="block h-full rounded-full bg-st-paid transition-[width] duration-500" style={{ width: `${expected ? Math.min(100, (done / expected) * 100) : 0}%` }} />
          </span>
          {net && (
            <button type="button" onClick={onLists} className="pointer-events-auto mt-1 flex min-h-9 items-center gap-2 rounded-full bg-white px-3.5 text-[13px] font-medium text-ink-black shadow-seline-card [text-shadow:none]">
              {!online && <CloudOff className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />}
              {net}
            </button>
          )}
          {tools?.notice && !card && <p className="mt-1 max-w-[230px] rounded-2xl bg-white px-3.5 py-2 text-[13px] leading-snug text-ink-black shadow-seline-card [text-shadow:none]">{tools.notice}</p>}
        </div>

        {on && !card && (
          <div className="absolute inset-x-3.5 bottom-[max(env(safe-area-inset-bottom),16px)] flex items-center gap-2.5">
            <button type="button" onClick={onLists} className="cm-press flex h-[58px] min-w-0 flex-1 items-center gap-2.5 rounded-full border border-white/15 bg-ink-black/70 pr-4 pl-2 text-left text-white">
              <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-[#086e08]">
                <Check className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
              </span>
              <span className="flex min-w-0 flex-1 flex-col text-sm leading-snug">
                <span className="truncate">{last ? last.full_name : "Nobody yet"}</span>
                <span className="truncate text-xs text-stone-muted">
                  {last ? `${mode === "shirt" ? last.shirt_size || "No size" : mode === "food" ? last.fellowship : (last.room_label ?? "No room")} · ${formatAccraClock(doneOf(last, mode)!)}` : "See the lists"}
                </span>
              </span>
              <ChevronUp className="h-[18px] w-[18px] flex-none" strokeWidth={1.8} aria-hidden="true" />
            </button>
            {torch && (
              <button type="button" aria-label={torch.on ? "Torch off" : "Torch on"} aria-pressed={torch.on} onClick={torch.toggle} className={cn(round, "h-[58px] w-[58px]", torch.on && "!bg-white !text-ink-black")}>
                <Flashlight className="h-6 w-6" strokeWidth={1.7} aria-hidden="true" />
              </button>
            )}
          </div>
        )}

        {card && (
          <>
            {edge && <span aria-hidden="true" className="pointer-events-none absolute inset-0" style={{ boxShadow: `inset 0 0 0 5px ${edge}` }} />}
            <div className="pointer-events-none absolute inset-x-2 top-[calc(env(safe-area-inset-top)+64px)] bottom-2 z-20 flex flex-col justify-end [@media(max-height:700px)]:top-3 [&>*]:pointer-events-auto">{card}</div>
          </>
        )}

        {searching && search}
        {lists}
      </div>
    </div>,
    document.body,
  );
}

/** "No pass? Find them by name": who they are, whether they've paid, and one button. */
export function FindList({ found, mode, pending, shirtPaidOnly, onPick, onDetails }: { found: Found[]; mode: ScanMode; pending: boolean; shirtPaidOnly: boolean; onPick: (p: Found) => void; onDetails: (id: string) => void }) {
  const hideMoney = useHideMoney();
  return (
    <ul className="flex flex-col">
      {found.map((p) => {
        const at = doneOf(p, mode);
        const doneNow = mode === "food" && at && at.slice(0, 10) !== new Date().toISOString().slice(0, 10) ? null : at;
        const owing = p.price_pesewas - p.paid_pesewas;
        // Check-in takes anyone (no room until paid); food: the scan itself says if they still owe.
        const can = !doneNow && (owing <= 0 || mode !== "shirt" || !shirtPaidOnly);
        return (
          <li key={p.id} className="flex items-center gap-3 border-b border-stone-border">
            {/* The whole card opens their details. */}
            <button type="button" onClick={() => onDetails(p.id)} className="cm-row flex min-w-0 flex-1 flex-col gap-0.5 py-3 text-left">
              <span className="text-base font-medium">{p.full_name}</span>
              <span className="text-[13px] text-warm-gray">
                {p.fellowship} · {mode === "shirt" ? p.shirt_size || "No size" : (p.room_label ?? "No room")}
              </span>
              <span className="flex items-center gap-1.5 text-[13px]">
                <span aria-hidden="true" className={cn("h-2 w-2 flex-none rounded-full", !doneNow && owing > 0 ? "bg-st-part" : "bg-st-paid")} />
                {doneNow ? `${mode === "checkin" || mode === "attendance" ? "Arrived" : mode === "food" ? "Had food at" : "Collected"} ${formatAccraClock(doneNow)}` : owing > 0 ? `${hideMoney ? "Not fully paid" : `${formatCedis(owing)} to pay`}${mode === "checkin" ? " · no room until paid" : ""}` : "Paid in full"}
              </span>
            </button>
            {can ? (
              <button type="button" disabled={pending} onClick={() => onPick(p)} className="cm-press h-11 flex-none rounded-full bg-soot px-4 text-sm font-medium text-white">
                {mode === "checkin" ? "Check in" : mode === "food" ? "Give food" : mode === "attendance" ? "Mark present" : "Give T-shirt"}
              </button>
            ) : (
              <ChevronRight className="h-4 w-4 flex-none text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
            )}
          </li>
        );
      })}
    </ul>
  );
}
