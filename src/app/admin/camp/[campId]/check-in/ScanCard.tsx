"use client";

import { useHideMoney } from "./hide-money";
import { scannedBy } from "@/lib/camp/scanned-by";
import { useRef, useState } from "react";
import { Check, CloudOff, History, KeyRound, ScanLine, Search, Wallet, X } from "lucide-react";
import type { Arrival, RosterPerson, ScanMode } from "@/lib/camp/checkin";
import { formatCedis } from "@/lib/camp/money";
import { formatAccraClock, formatAccraDay, primaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import type { Tone } from "./sound";

export type Refused = { id: string; full_name: string; price_pesewas: number; paid_pesewas: number; status: string; early_pesewas?: number };
export type Result =
  | { person: Arrival; already: boolean; mode: ScanMode; warning?: string | null; keyable?: boolean; keyGiven?: boolean; checkedIn?: boolean }
  // Kept on the phone with no signal. `person` is from the phone's copy of the list, if it knows them.
  | { kept: true; person: RosterPerson | null; already: boolean; key: string | null; mode: ScanMode; warning?: string | null }
  | { error: string; mode: ScanMode; person?: Refused | null };

export const toneOf = (r: Result): Tone => {
  if ("error" in r) return moneyOwed(r) ? "pay" : "stop";
  // Food twice in a day is a no.
  if (r.already && r.mode === "food") return "stop";
  // Attendance scanned twice is flagged.
  if (r.already && r.mode === "attendance" && !("kept" in r) && r.person?.attended_at) return "stop";
  // Checked in but not paid in full: in, with no room. Amber, so it's plain at a glance.
  if (r.mode === "checkin" && r.person && owes(r.person) > 0) return "pay";
  if (r.already) return "seen";
  return "kept" in r ? "kept" : "go";
};

/** What they still owe (nothing once paid in full, or cancelled). */
const owes = (p: { status: string; price_pesewas: number; paid_pesewas: number }) => (p.status === "fully_paid" || p.status === "cancelled" ? 0 : Math.max(0, p.price_pesewas - p.paid_pesewas));

/** Checked in but still owing: how much, and that the room waits for it. */
function Owing({ amount }: { amount: number }) {
  const hide = useHideMoney();
  return (
    <>
      {!hide && <Big label="Still to pay" value={formatCedis(amount).replace(/\.00$/, "")} />}
      <p className="rounded-[12px] bg-st-part/25 p-3 text-[15px] leading-snug">
        <strong className="font-semibold">Not fully paid: no room yet.</strong> Send them to the payment desk. They get a room as soon as it&apos;s paid.
      </p>
    </>
  );
}

/** A refusal over money: the amount the message names (the full price for someone early), else what they owe. */
function moneyOwed(r: Extract<Result, { error: string }>) {
  const p = r.person;
  if (!p || p.status === "cancelled" || !/outstanding|still to pay/.test(r.error)) return null;
  return /GHS [\d,]+(\.\d\d)?/.exec(r.error)?.[0] ?? formatCedis(p.early_pesewas || p.price_pesewas - p.paid_pesewas);
}

/** White text on the deep colours, ink on the light ones. */
const TONES: Record<Tone, string> = {
  go: "bg-[#086e08] text-white",
  seen: "bg-cyan-signal text-ink-black",
  pay: "bg-st-part text-ink-black",
  stop: "bg-[#bd2c1a] text-white",
  kept: "bg-soot text-white",
};
export const EDGES: Record<Tone, string> = { go: "#086e08", seen: "#3ba6f1", pay: "#fab219", stop: "#bd2c1a", kept: "#1c1917" };
const ICONS = { go: Check, seen: History, pay: Wallet, stop: X, kept: CloudOff };

const ghost = "cm-press inline-flex h-[54px] flex-none items-center justify-center gap-2 rounded-full border border-stone-border bg-white px-4 text-[15px] whitespace-nowrap min-[390px]:px-5 font-medium [@media(max-height:700px)]:h-12";

function Big({ label, value, side }: { label: string; value: string; side?: string | null }) {
  return (
    <div className="flex items-end justify-between gap-3">
      <div className="min-w-0">
        <p className="text-[13px] text-warm-gray">{label}</p>
        <p className="font-display text-[clamp(38px,13vw,60px)] leading-none tracking-[-0.03em] tabular-nums [@media(max-height:700px)]:text-[38px]">{value}</p>
      </div>
      {side && <p className="text-right text-[13px] leading-snug text-warm-gray">{side}</p>}
    </div>
  );
}
function Line({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="border-t border-stone-border pt-2.5 text-[15px] leading-snug">
      <p className="text-[13px] text-warm-gray">{label}</p>
      {children}
    </div>
  );
}

const first = (name: string) => name.trim().split(/\s+/)[0] ?? name;

/**
 * Their room's key, right after the scan: who has it, or one tap to hand it to them now.
 * Nothing is recorded until the distributor taps.
 */
function RoomKey({ person, firstIn, offer, onGive }: { person: Arrival; firstIn: boolean; offer: boolean; onGive?: (p: Arrival) => Promise<string | null> }) {
  const [state, setState] = useState<"idle" | "busy" | "given">("idle");
  const [error, setError] = useState<string | null>(null);
  const holder = state === "given" ? person.full_name : person.key_bearer_name;
  if (firstIn) {
    return (
      <p className="flex items-center gap-2.5 rounded-[12px] bg-[#086e08]/10 p-3 text-[15px] leading-snug">
        <KeyRound className="h-5 w-5 flex-none text-[#086e08]" strokeWidth={2} aria-hidden="true" />
        <span>
          <strong className="font-semibold">First in {person.room_label}. Hand {first(person.full_name)} the key.</strong> They&apos;re the room rep now.
        </span>
      </p>
    );
  }
  if (holder) {
    return (
      <Line label="Room key">
        <span className="flex items-center gap-2">
          {state === "given" && <Check className="h-4 w-4 flex-none text-[#086e08]" strokeWidth={2.6} aria-hidden="true" />}
          {holder === person.full_name ? (state === "given" ? `Given to ${first(person.full_name)}` : `${first(person.full_name)} has it`) : `With ${holder}`}
        </span>
      </Line>
    );
  }
  if (!offer || !onGive) return null;
  const give = async () => {
    setState("busy");
    setError(null);
    const err = await onGive(person);
    if (err) {
      setError(err);
      setState("idle");
    } else setState("given");
  };
  return (
    <div className="border-t border-stone-border pt-2.5">
      <p className="text-[13px] text-warm-gray">Room key · nobody has it yet</p>
      <button
        type="button"
        onClick={give}
        disabled={state === "busy"}
        aria-busy={state === "busy"}
        className="cm-press mt-2 inline-flex h-12 w-full items-center justify-center gap-2 rounded-full border border-ink-black bg-white px-4 text-[15px] font-medium disabled:opacity-60"
      >
        <KeyRound className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" />
        {state === "busy" ? "Giving the key…" : `Give the key for ${person.room_label} to ${first(person.full_name)}`}
      </button>
      {error && (
        <p role="alert" className="mt-2 text-sm leading-snug text-[#bd2c1a]">
          {error}
        </p>
      )}
    </div>
  );
}

const when = (at: string) => {
  const today = formatAccraDay(new Date().toISOString());
  const day = formatAccraDay(at);
  return `${day === today ? "Today" : day} at ${formatAccraClock(at)}`;
};

/**
 * The answer to a scan, colour first: green go, blue already done, amber money,
 * red stop, black kept on the phone. `sheet` slides up over the camera and can
 * be dragged down.
 */
export function ScanCard({
  result,
  leader,
  pending,
  sheet = false,
  onNext,
  onUndo,
  onDetails,
  onFind,
  onGiveKey,
}: {
  result: Result;
  leader: boolean;
  pending: boolean;
  sheet?: boolean;
  onNext: () => void;
  onUndo: (p: { id: string; full_name: string }, mode: ScanMode, key?: string | null) => void;
  onDetails: (id: string) => void;
  onFind: () => void;
  /** Hands them their room's key. Resolves to an error, or null once it's recorded. */
  onGiveKey?: (p: Arrival) => Promise<string | null>;
}) {
  const card = useRef<HTMLElement>(null);
  const drag = useRef<{ y: number; t: number; dy: number } | null>(null);
  const tone = toneOf(result);
  const Icon = ICONS[tone];
  const shirt = result.mode === "shirt";
  const food = result.mode === "food";
  const hideMoney = useHideMoney();
  const present = result.mode === "attendance";
  const warn = (text: string | null | undefined) => text && <p className="rounded-[12px] bg-st-part/20 p-3 text-sm leading-snug">{text}</p>;

  // Leaves the way it came, then the camera reads again.
  const leave = (after: () => void) => {
    const el = card.current;
    if (!sheet || !el || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return after();
    const from = drag.current?.dy ?? 0;
    el.animate([{ transform: `translateY(${from}px)` }, { transform: "translateY(110%)" }], { duration: 220, easing: "cubic-bezier(0.32,0.72,0,1)", fill: "forwards" }).finished.then(after, after);
  };
  const down = (e: React.PointerEvent) => {
    if (!sheet) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = { y: e.clientY, t: e.timeStamp, dy: 0 };
  };
  const move = (e: React.PointerEvent) => {
    if (!drag.current || !card.current) return;
    const dy = e.clientY - drag.current.y;
    // Pulling up resists: there's nothing more above.
    drag.current.dy = dy > 0 ? dy : dy / 6;
    card.current.style.transform = `translateY(${drag.current.dy}px)`;
  };
  const up = (e: React.PointerEvent) => {
    const d = drag.current;
    if (!d || !card.current) return;
    const flick = d.dy > 24 && d.dy / Math.max(1, e.timeStamp - d.t) > 0.5;
    if (d.dy > 110 || flick) return leave(onNext);
    drag.current = null;
    card.current.animate([{ transform: `translateY(${d.dy}px)` }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(0.32,0.72,0,1)" });
    card.current.style.transform = "";
  };

  let verdict: string;
  let name: string;
  let sub: string | null = null;
  let body: React.ReactNode = null;
  let second: React.ReactNode = null;

  const detailsButton = (id: string) => (
    <button type="button" onClick={() => onDetails(id)} className={ghost}>
      See details
    </button>
  );
  const undoButton = (who: { id: string; full_name: string }, key?: string | null) => (
    <button type="button" disabled={pending} onClick={() => onUndo(who, result.mode, key)} className={ghost}>
      Undo
    </button>
  );
  const byName = (
    <button type="button" onClick={onFind} className={ghost}>
      <Search className="h-5 w-5" strokeWidth={1.8} aria-hidden="true" /> By name
    </button>
  );

  if ("error" in result) {
    const owed = moneyOwed(result);
    const p = result.person;
    if (owed && p) {
      verdict = "Not paid in full";
      name = p.full_name;
      sub = shirt ? "No T-shirt yet. Send to the payment desk." : food ? "No food yet. Send to the payment desk." : "Not checked in. Send to the payment desk.";
      body = (
        <>
          {hideMoney ? <Line label="Why">Not fully paid.</Line> : <><Big label="Still to pay" value={owed.replace(/\.00$/, "")} /><Line label="Why">{result.error}</Line></>}
        </>
      );
      second = detailsButton(p.id);
    } else {
      const noPass = result.error === "That QR isn't a Commune pass.";
      verdict = shirt ? "Don't give a T-shirt" : food ? "Don't give food" : "Do not check in";
      name = noPass ? "Not a Commune pass" : (p?.full_name ?? "Not saved");
      body = <p className="text-base leading-normal">{noPass ? "Ask for their camp pass in the Commune app, or find them by name." : result.error}</p>;
      second = byName;
    }
  } else if ("kept" in result && present) {
    const p = result.person;
    verdict = result.already ? "Already here" : "Saved on this phone. Marked present.";
    name = p?.full_name ?? "Pass kept";
    sub = result.already ? "From this phone's list." : "No signal. It sends by itself later.";
    body = p ? (
      <>
        <Line label="Fellowship">{p.fellowship}</Line>
        {!p.checked_in_at && <Line label="Room">Not checked in. Send them to the key distributors.</Line>}
      </>
    ) : (
      <p className="text-base leading-normal">Not on this phone&apos;s list yet. It&apos;s checked when there&apos;s signal.</p>
    );
    second = !result.already && result.key ? undoButton({ id: p?.id ?? "", full_name: p?.full_name ?? "Pass" }, result.key) : byName;
  } else if ("kept" in result) {
    const p = result.person;
    const owing = p && !shirt && !food ? owes(p) : 0;
    verdict = result.already
      ? shirt ? "Already has a T-shirt" : food ? "Already had food today" : owing ? "Already checked in · not fully paid" : "Already checked in"
      : !p ? "Saved on this phone" : shirt ? "Saved on this phone. Give it." : food ? "Saved on this phone. Give food." : owing ? "Saved on this phone. Not fully paid: no room." : "Saved on this phone. Let them in.";
    name = p?.full_name ?? "Pass kept";
    sub = result.already ? "From this phone's list." : "No signal. It sends by itself later.";
    body = !p ? (
      <p className="text-base leading-normal">Not on this phone&apos;s list yet. It&apos;s checked when there&apos;s signal.</p>
    ) : food ? (
      <>
        <Line label="Fellowship">{p.fellowship}</Line>
        {warn(result.warning)}
      </>
    ) : shirt ? (
      <Big label="Size" value={p.shirt_size || "None"} />
    ) : owing ? (
      <>
        <Owing amount={owing} />
        {warn(result.warning)}
        <Line label="Fellowship">{p.fellowship}</Line>
      </>
    ) : (
      <>
        <Big label="Room" value={p.room_label ?? "None yet"} />
        <Line label="Fellowship">{p.fellowship}</Line>
      </>
    );
    second = !result.already && result.key ? undoButton({ id: p?.id ?? "", full_name: p?.full_name ?? "Pass" }, result.key) : byName;
  } else if (present) {
    // Attendance: here at camp. It gives no room; check-in at the key distributors does.
    const p = result.person;
    name = p.full_name;
    const inAt = p.checked_in_at;
    const by = scannedBy((inAt ? p.checked_in_by : p.attended_by) ?? null);
    const at = inAt ?? p.attended_at ?? null;
    const twice = result.already && !!p.attended_at;
    verdict = twice ? "Scanned twice" : result.already ? "Already checked in" : "Marked present";
    sub = result.already && at ? `${when(at)}${by ? ` · by ${by}` : ""}` : p.fellowship;
    body = (
      <>
        {twice && (
          <p className="text-base leading-normal">
            Already marked present{p.attended_repeats ? `; this pass has now been scanned ${p.attended_repeats + 1} times` : ""}. It&apos;s flagged for the coordinators. If
            someone else is holding this pass, ask for their name and search.
          </p>
        )}
        {!inAt && !twice && (
          <p className="rounded-[12px] bg-st-part/25 p-3 text-[15px] leading-snug">
            <strong className="font-semibold">Not checked in: no room yet.</strong>{" "}
            {result.warning ?? "Send them to the key distributors to check in and get their room."}
          </p>
        )}
        {inAt && p.room_label && <Line label="Room">{p.room_label}</Line>}
        {owes(p) > 0 && <Line label="Payment">{hideMoney ? "Not fully paid." : `Not fully paid: ${formatCedis(owes(p))} still to pay.`}</Line>}
      </>
    );
    second = result.already ? byName : undoButton(p);
  } else if (food) {
    const p = result.person;
    name = p.full_name;
    const by = scannedBy(p.fed_by ?? null);
    if (result.already) {
      verdict = "Already had food today";
      sub = p.fed_at ? `${when(p.fed_at)}${by ? ` · by ${by}` : ""}` : null;
      body = <p className="text-base leading-normal">One serving a day. If someone else is holding this pass, ask for their name and search.</p>;
      second = byName;
    } else {
      verdict = "Give food";
      sub = p.fellowship;
      body = (
        <>
          {result.checkedIn && owes(p) === 0 && (
            <>
              <p className="flex items-center gap-2.5 rounded-[12px] bg-[#086e08]/10 p-3 text-[15px] leading-snug">
                <Check className="h-5 w-5 flex-none text-[#086e08]" strokeWidth={2.4} aria-hidden="true" />
                <span>
                  <strong className="font-semibold">Checked in now.</strong> They hadn&apos;t checked in yet.
                </span>
              </p>
              <Big label="Room" value={p.room_label ?? "None yet"} side={p.room_block} />
              {p.room_label && <RoomKey person={p} firstIn={Boolean(result.keyGiven)} offer={Boolean(result.keyable && onGiveKey)} onGive={onGiveKey} />}
            </>
          )}
          {warn(result.warning)}
          {owes(p) > 0 && <Line label="Payment">{hideMoney ? "Not fully paid. No room until it's paid." : `Not fully paid: ${formatCedis(owes(p))} still to pay. No room until it's paid.`}</Line>}
        </>
      );
      second = undoButton(p);
    }
  } else {
    const p = result.person;
    const at = shirt ? p.shirt_given_at : p.checked_in_at;
    const owing = shirt ? 0 : owes(p);
    verdict = result.already
      ? shirt ? "Already has a T-shirt" : owing ? "Already checked in · not fully paid" : "Already checked in"
      : shirt ? "Give this T-shirt" : owing ? "Checked in · not fully paid" : "Checked in";
    name = p.full_name;
    const by = scannedBy(shirt ? p.shirt_given_by : p.checked_in_by);
    sub = result.already && at ? `${when(at)}${by ? ` · by ${by}` : ""}` : `${p.fellowship} · ${owes(p) > 0 ? (hideMoney ? "not fully paid" : `${formatCedis(owes(p))} outstanding`) : "paid in full"}`;
    body = shirt ? (
      <Big label="Size" value={p.shirt_size || "None"} />
    ) : owing ? (
      <>
        <Owing amount={owing} />
        {warn(result.warning)}
        {result.already && <p className="border-t border-stone-border pt-2.5 text-[15px] leading-snug">If someone else is holding this pass, ask for their name and search.</p>}
      </>
    ) : (
      <>
        <Big label="Room" value={p.room_label ?? "None yet"} side={p.room_block} />
        {warn(result.warning)}
        {p.room_label && <RoomKey person={p} firstIn={Boolean(result.keyGiven)} offer={Boolean(result.keyable && onGiveKey)} onGive={onGiveKey} />}
        {!leader && p.roommates && <Line label="Sharing with">{p.roommates}</Line>}
        {result.already && <p className="border-t border-stone-border pt-2.5 text-[15px] leading-snug">If someone else is holding this pass, ask for their name and search.</p>}
      </>
    );
    second = result.already ? detailsButton(p.id) : undoButton(p);
  }

  return (
    <section
      ref={card}
      role={"error" in result ? "alert" : "status"}
      className={cn(
        "flex flex-col overflow-hidden bg-white text-ink-black",
        sheet ? "cm-up max-h-full rounded-[28px] shadow-[0_-10px_50px_rgba(0,0,0,.45)]" : "cm-pop rounded-2xl shadow-seline-hero",
      )}
    >
      <header onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} className={cn("flex-none px-5 pb-4 [@media(max-height:700px)]:pb-3", sheet ? "touch-none pt-2.5" : "pt-5", TONES[tone])}>
        {sheet && <span aria-hidden="true" className="mx-auto mb-3 block h-[5px] w-10 rounded-full bg-current opacity-40 [@media(max-height:700px)]:mb-1.5" />}
        <p className="flex items-center gap-2.5 text-[15px] font-semibold">
          <span className="flex h-[34px] w-[34px] flex-none items-center justify-center rounded-full bg-white text-ink-black">
            <Icon className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          </span>
          {verdict}
        </p>
        <h2 className="mt-3 text-balance font-display text-[clamp(24px,8vw,34px)] leading-[1.08] tracking-[-0.02em] [@media(max-height:700px)]:mt-2 [@media(max-height:700px)]:text-2xl">{name}</h2>
        {sub && <p className="mt-1 text-sm">{sub}</p>}
      </header>
      <div className="flex min-h-0 flex-col gap-3 overflow-y-auto px-5 pt-4 [@media(max-height:700px)]:gap-2 [@media(max-height:700px)]:pt-3">{body}</div>
      <div className={cn("flex flex-none gap-2.5 px-5 pt-3.5", sheet ? "pb-[max(env(safe-area-inset-bottom),16px)]" : "pb-5")}>
        {second}
        <button type="button" onClick={() => leave(onNext)} className={`${primaryButtonClass} h-[54px] flex-1 whitespace-nowrap !px-3 [@media(max-height:700px)]:h-12`}>
          <ScanLine className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" /> {sheet ? "Scan next" : "Done"}
        </button>
      </div>
    </section>
  );
}
