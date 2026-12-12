"use client";

import { HideMoney, useHideMoney } from "./hide-money";
import type { FellowshipAttendance } from "@/lib/camp/checkin";
import { scannedBy } from "@/lib/camp/scanned-by";
import { useCallback, useEffect, useRef, useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { ChevronRight, CloudOff, ScanLine, Search, X } from "lucide-react";
import type { Arrival, ScanCounts, ScanMode } from "@/lib/camp/checkin";
import { Busy } from "@/components/camp/brand";
import { formatCedis } from "@/lib/camp/money";
import { earlyNote } from "@/lib/camp/half-day";
import { foodRefusal, shirtRefusal } from "@/lib/camp/shirts";
import { useToast } from "@/components/camp/toast";
import { PersonCardSheet } from "@/components/camp/PersonCard";
import { StackedBar, formatAccraClock, formatAccraDay, headlineClass, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { fellowshipAttendanceAction, presentOwingAction, arrivalsAction, findArrivalsAction, giveKeyAction, scannerScanAction, undoScanAction } from "../../actions";
import { useScanner } from "./camera";
import { FIELD, idOf, useOfflineScans, type Problem } from "./offline";
import { EDGES, ScanCard, toneOf, type Result } from "./ScanCard";
import { FindList, MODES, Scanner, doneOf, type Found, type Tools } from "./Scanner";
import { FoodLists, FoodSheet } from "./FoodLists";
import { signal, unlockSound } from "./sound";
import { useTellOnNext } from "./told";

/** The token in a pass link (…/check-in?t=TOKEN), or the raw text. */
const tokenOf = (text: string) => {
  try {
    return new URL(text).searchParams.get("t") ?? text;
  } catch {
    return text;
  }
};

// The mode stays as it was on this phone, so a pass opened by the camera app does the same job.
const MODE_KEY = "commune.scanMode";
const savedMode = (modes: ScanMode[]): ScanMode => {
  try {
    const m = localStorage.getItem(MODE_KEY) as ScanMode | null;
    return m && modes.includes(m) ? m : modes[0];
  } catch {
    return modes[0];
  }
};

const WORDS = {
  checkin: { title: "Check-in", undo: "is no longer checked in" },
  shirt: { title: "T-shirts", undo: "T-shirt taken back" },
  food: { title: "Food", undo: "food taken back" },
  attendance: { title: "Attendance", undo: "is no longer marked present" },
} as const;

/** Who's scanning: coordinators do everything; key distributors check in (and food); leaders only food. */
export type ScanRole = "coordinator" | "keys" | "leader" | "food";
// T-shirts are hidden for now: the scanner still knows how, if it's wanted back.
const MODES_FOR: Record<ScanRole, ScanMode[]> = { coordinator: ["checkin", "food", "attendance"], keys: ["checkin", "food"], leader: ["food", "attendance"], food: ["food", "attendance"] };
const TALLY = { checkin: "here", shirt: "shirts", food: "fed", attendance: "present" } as const;
/** What they still owe (nothing once paid in full). */
const owes = (p: Pick<Arrival, "status" | "price_pesewas" | "paid_pesewas">) => (p.status === "fully_paid" || p.status === "cancelled" ? 0 : Math.max(0, p.price_pesewas - p.paid_pesewas));
const today = () => new Date().toISOString().slice(0, 10);

export function CheckIn({
  campId,
  counts: initial,
  lists: initialLists,
  initialMode,
  foodOn = true,
  role,
  shirtPaidOnly,
  tools,
}: {
  campId: string;
  /** T-shirts only for people who've paid in full (the camp's setting). */
  shirtPaidOnly: boolean;
  counts: ScanCounts;
  lists: Record<ScanMode, { here: Arrival[]; notYet: Arrival[] }>;
  initialMode: ScanMode | null;
  /** Settings can turn food scanning off for everyone: no Food tab. */
  foodOn?: boolean;
  role: ScanRole;
  /** For a key distributor on a phone, the camera is the whole screen. */
  tools?: Tools;
}) {
  const toast = useToast();
  const modes = foodOn ? MODES_FOR[role] : MODES_FOR[role].filter((m) => m !== "food");
  // Not a coordinator: no roommates or health on the card.
  const leader = role !== "coordinator";
  const [stored, setStored] = useState<ScanMode>(modes[0]);
  const [chosen, setChosen] = useState<ScanMode | null>(initialMode);
  const wanted = chosen ?? stored;
  const mode: ScanMode = modes.includes(wanted) ? wanted : modes[0];
  const [counts, setCounts] = useState(initial);
  // Bumped by each food scan or take-back on this phone, so the day lists load again.
  const [foodVersion, setFoodVersion] = useState(0);
  // The lists load 50 at a time; this phone's own scans move people between them straight away.
  const [lists, setLists] = useState(initialLists);
  const [ended, setEnded] = useState<Record<string, boolean>>({});
  // Fresh counts from the server (every 20 s) replace the local ones.
  const [seen, setSeen] = useState(initial);
  if (seen !== initial) {
    setSeen(initial);
    setCounts(initial);
  }
  const [result, setResult] = useState<Result | null>(null);
  const [canScan, setCanScan] = useState(false);
  // The full-screen camera: open by itself on a phone, when asked on a laptop.
  const [open, setOpen] = useState(false);
  const [searching, setSearching] = useState(false);
  const [listing, setListing] = useState(false);
  // Until the phone is known, a distributor sees black rather than the page flashing past.
  const [ready, setReady] = useState(false);
  useEffect(() => {
    // The phone is only known after the first render.
    setStored(savedMode(MODES_FOR[role]));
    const camera = !!navigator.mediaDevices?.getUserMedia;
    setCanScan(camera);
    // Key distributors' camera is their whole screen; everyone else sees the lists first and taps Scan.
    if (camera && role === "keys" && window.matchMedia("(pointer: coarse)").matches) setOpen(true);
    setReady(true);
    window.addEventListener("pointerdown", unlockSound);
    return () => window.removeEventListener("pointerdown", unlockSound);
  }, [role]);
  const { owe, moveOn, forget } = useTellOnNext(campId);
  const search = useRef<HTMLInputElement>(null);
  const [term, setTerm] = useState("");
  const [found, setFound] = useState<Found[]>([]);
  const [pending, start] = useOneAtATime();
  const busy = useRef(false);
  // The pass just dealt with is often still in front of the camera: leave it a moment.
  const lastRead = useRef({ value: "", until: 0 });
  const w = WORDS[mode];
  const pageTitle = role === "keys" && mode === "checkin" ? "Scan" : w.title;
  const bump = (m: ScanMode, by: number) => setCounts((c) => ({ ...c, [TALLY[m]]: Math.max(0, c[TALLY[m]] + by) }));
  // Someone was just scanned (or un-scanned) on this phone: move them in the lists.
  const moved = (p: Arrival, m: ScanMode, arrived: boolean) =>
    setLists((all) => {
      const { here, notYet } = all[m] ?? { here: [], notYet: [] };
      const rest = { here: here.filter((x) => x.id !== p.id), notYet: notYet.filter((x) => x.id !== p.id) };
      if (!all[m]) return all;
      if (arrived) return { ...all, [m]: { here: [{ ...p, ...(doneOf(p, m) ? {} : { [FIELD[m]]: new Date().toISOString() }) }, ...rest.here], notYet: rest.notYet } };
      const back = { ...p, [FIELD[m]]: null };
      const last = rest.notYet[rest.notYet.length - 1];
      // Back into Not here yet, in name order, if that part of the list has loaded.
      const notYetNow = !last || back.full_name <= last.full_name || ended[`${m}:notYet`] ? [...rest.notYet, back].sort((a, b) => (a.full_name < b.full_name ? -1 : a.full_name > b.full_name ? 1 : 0)) : rest.notYet;
      return { ...all, [m]: { here: rest.here, notYet: notYetNow } };
    });
  const reload = async (m: ScanMode) => {
    const [here, notYet] = await Promise.all([arrivalsAction(campId, m, "here", 0), arrivalsAction(campId, m, "notYet", 0)]).catch(() => [null, null]);
    if (here?.ok && notYet?.ok) {
      setLists((all) => ({ ...all, [m]: { here: here.data, notYet: notYet.data } }));
      setEnded((e) => ({ ...e, [`${m}:here`]: here.data.length < 50, [`${m}:notYet`]: notYet.data.length < 50 }));
    }
  };
  const more = async (m: ScanMode, t: "here" | "notYet") => {
    const r = await arrivalsAction(campId, m, t, lists[m][t].length).catch(() => null);
    if (!r?.ok) return toast("Couldn't load more. Check the signal and try again.", { tone: "error" });
    setLists((all) => {
      const seen = new Set(all[m][t].map((x) => x.id));
      return { ...all, [m]: { ...all[m], [t]: [...all[m][t], ...r.data.filter((x) => !seen.has(x.id))] } };
    });
    if (r.data.length < 50) setEnded((e) => ({ ...e, [`${m}:${t}`]: true }));
  };
  const offline = useOfflineScans(campId, (fresh, results) => {
    setCounts(fresh);
    const failed = results.filter((r) => r.error).length;
    const sent = results.length - failed;
    // Not over a result card: the scanner shows what's still waiting by itself.
    if (sent && !open) toast(`Sent ${sent} ${sent === 1 ? "scan" : "scans"} kept on this phone`);
    if (failed) toast(`${failed} couldn't be saved. See the list above.`, { tone: "error" });
    for (const m of modes) void reload(m);
  });
  const { keep } = offline;

  const pick = (m: ScanMode) => {
    setChosen(m);
    next();
    try {
      localStorage.setItem(MODE_KEY, m);
    } catch {}
  };

  // No signal: the scan stays on the phone and goes up later.
  const keepScan = useCallback(
    (value: string, m: ScanMode) => {
      const show = (r: Result) => {
        setResult(r);
        signal(toneOf(r));
      };
      if (!idOf(value)) return show({ error: "That QR isn't a Commune pass.", mode: m });
      // A distributor's check-in is for their own room type only.
      const known = offline.roster.find((x) => x.id === idOf(value));
      if (m === "checkin" && known && known.mine === 0) return show({ error: `${known.full_name} isn't in your room type. Direct them to their key distributor.`, mode: m });
      const k = keep(value, m);
      const p = k.person;
      if (p?.status === "cancelled") {
        if (k.key) offline.drop(k.key);
        return show({ error: `${p.full_name}'s registration is cancelled.`, mode: m, person: p });
      }
      // Food for someone not checked in: a coordinator's phone (or a distributor's, for their own) checks them in when it sends.
      const checksIn = role === "coordinator" || (role === "keys" && p?.mine !== 0);
      // Took the half price and here early: the full price applies (the server moves their day when the scan goes up).
      const half = p?.half_price_day ?? "";
      const early = p && !p.checked_in_at && !k.already && half && today() < half ? (p.early_pesewas ?? 0) : 0;
      const shown = p && early ? { ...p, status: "partially_paid" as const, price_pesewas: p.paid_pesewas + early } : p;
      const owing = shown && shown.status !== "fully_paid" ? shown.price_pesewas - shown.paid_pesewas : 0;
      // Anyone checks in, paid or not (no room until paid). Food needs them checked in, or checked in by this scan.
      const refuse = shown && !k.already && owing > 0 && (m === "shirt" ? shirtPaidOnly : m === "food" ? !shown.checked_in_at && !checksIn : false);
      // A leader marks only their own people present.
      if (m === "attendance" && shown && shown.mine === 0) {
        if (k.key) offline.drop(k.key);
        return show({ error: `${shown.full_name} isn't one of your people.`, mode: m, person: null });
      }
      if (refuse) {
        if (k.key) offline.drop(k.key);
        return show({ error: (m === "food" ? foodRefusal : shirtRefusal)(shown.full_name, owing), mode: m, person: { ...shown, early_pesewas: 0 } });
      }
      if (!k.already) bump(m, 1);
      const warning =
        m === "food" && shown && !shown.checked_in_at && !k.already
          ? checksIn
            ? "Not checked in yet. They'll be checked in when this phone has signal."
            : "Not checked in yet. Send them to the key distributors to check in."
          : m === "checkin" && early && shown
            ? earlyNote(shown.full_name, half)
            : null;
      show({ kept: true, person: shown, already: k.already, key: k.key, mode: m, warning });
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [keep, shirtPaidOnly, offline.roster, role],
  );

  const scan = useCallback(
    (value: string, m: ScanMode) =>
      start(async () => {
        if (!navigator.onLine) return keepScan(value, m);
        let r;
        try {
          r = await scannerScanAction(campId, value, m);
        } catch {
          // The request never got through.
          return keepScan(value, m);
        }
        const show = (shown: Result) => {
          setResult(shown);
          signal(toneOf(shown));
        };
        // Whoever was on the card before has been dealt with.
        moveOn();
        if (!r.ok) return show({ error: r.error, mode: m });
        if (r.data.refused !== undefined) return show({ error: r.data.refused, mode: m, person: r.data.person });
        const { person, already, room, keyable, keyGiven, checkedIn, warning } = r.data;
        if (m === "food") setFoodVersion((v) => v + 1);
        if (!already) {
          bump(m, 1);
          if (m === "checkin" && owes(person) > 0) setCounts((c) => ({ ...c, owing: c.owing + 1 }));
          moved(person, m, true);
          // Food isn't told; a check-in that came with it is.
          if (m !== "food") owe(person.id, m);
        }
        if (checkedIn) {
          bump("checkin", 1);
          if (owes(person) > 0) setCounts((c) => ({ ...c, owing: c.owing + 1 }));
          moved(person, "checkin", true);
          owe(person.id, "checkin");
        }
        show({ person, already, mode: m, warning: warning ?? room?.warning ?? null, keyable, keyGiven, checkedIn });
      }),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [campId, keepScan, owe, moveOn],
  );

  // Opened from a phone camera scanning a pass: do this phone's job straight away. Read from the
  // address itself, since with no signal this page can be the phone's saved copy.
  const opened = useRef(false);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const t = q.get("t");
    if (!t || opened.current) return;
    opened.current = true;
    const asked = q.get("mode") as ScanMode | null;
    scan(t, asked && modes.includes(asked) ? asked : (initialMode ?? savedMode(modes)));
    window.history.replaceState(null, "", window.location.pathname);
  }, [scan, initialMode, modes]);

  // The counts update when the page is refreshed, and after this phone's own scans.

  const [personId, setOpenedPerson] = useState<string | null>(null);
  // While a result, the search or someone's details show, nothing is read.
  const { video, state: cameraState, torch, turnOn } = useScanner(
    open,
    () => busy.current || pending || result !== null || searching || listing || personId !== null,
    (text) => {
      const value = tokenOf(text);
      if (value === lastRead.current.value && Date.now() < lastRead.current.until) return;
      lastRead.current = { value, until: Infinity };
      busy.current = true;
      scan(value, mode);
    },
  );

  // Done with this card: tell them, and read again.
  function next() {
    busy.current = false;
    lastRead.current.until = Date.now() + 3000;
    setResult(null);
    moveOn();
  }
  const closeSearch = () => {
    setSearching(false);
    setTerm("");
    setFound([]);
  };

  useEffect(() => {
    if (term.trim().length < 2) return;
    const timer = setTimeout(async () => {
      if (!navigator.onLine) return setFound(offline.find(term, mode));
      const r = await findArrivalsAction(campId, term, mode).catch(() => null);
      setFound(r?.ok ? r.data : offline.find(term, mode));
    }, 200);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [term, campId, offline.find, mode]);

  const undo = (person: Pick<Arrival, "id" | "full_name">, m: ScanMode, key?: string | null) =>
    start(async () => {
      // Not sent yet: it's just taken off the phone.
      forget(person.id, m);
      if (key && offline.drop(key)) {
        bump(m, -1);
        next();
        toast(`${person.full_name.split(" ")[0]}: ${WORDS[m].undo}`);
        return;
      }
      const r = await undoScanAction(campId, person.id, m);
      if (!r.ok) return toast(r.error, { tone: "error" });
      bump(m, -1);
      if (m === "food") setFoodVersion((v) => v + 1);
      const shown = lists[m]?.here.find((x) => x.id === person.id);
      if (shown) moved(shown, m, false);
      next();
      toast(`${person.full_name.split(" ")[0]}: ${WORDS[m].undo}`);
    });

  const done = counts[TALLY[mode]] ?? 0;
  const [tab, setTab] = useState<"here" | "notYet">("here");
  const matches = term.trim().length >= 2 ? found : [];
  const pickFound = (p: Found) => {
    closeSearch();
    next();
    scan(p.id, mode);
  };
  const results = matches.length > 0 && (
    <FindList found={matches} mode={mode} pending={pending} shirtPaidOnly={shirtPaidOnly} onPick={pickFound} onDetails={setOpenedPerson} />
  );
  const card = result && (
    <ScanCard
      key={"error" in result ? result.error : (result.person?.id ?? "kept")}
      result={result}
      leader={leader}
      pending={pending}
      sheet={open}
      onNext={next}
      onUndo={undo}
      onDetails={setOpenedPerson}
      // Keys are handed over by coordinators and key distributors, not the food team.
      onGiveKey={role === "food" ? undefined : async (p) => {
        if (!p.room_id) return "They don't have a room yet.";
        try {
          const r = await giveKeyAction(campId, p.room_id, p.id);
          return r.ok ? null : r.error;
        } catch {
          return "No signal. Give the key from Keys when you're back online.";
        }
      }}
      onFind={() => {
        next();
        if (open) setSearching(true);
        else search.current?.focus();
      }}
    />
  );

  const arrivals = mode === "food" ? (
    <FoodLists campId={campId} version={foodVersion} onUndone={(d) => d === today() && bump("food", -1)} />
  ) : (
    <>
    {mode === "attendance" && <StillOwing campId={campId} version={counts.present} onOpen={setOpenedPerson} />}
    <Arrivals
      mode={mode}
      lists={lists[mode]}
      totals={{ here: done, notYet: Math.max(0, counts.expected - done) }}
      ended={{ here: !!ended[`${mode}:here`] || lists[mode].here.length < 50, notYet: !!ended[`${mode}:notYet`] || lists[mode].notYet.length < 50 }}
      onMore={(t) => more(mode, t)}
      onReload={() => reload(mode)}
      tab={tab}
      onTab={setTab}
      onOpen={setOpenedPerson}
      onMark={
        mode === "attendance"
          ? (p) => {
              next();
              scan(p.id, "attendance");
            }
          : undefined
      }
      marking={pending}
      campId={campId}
      ranks={mode === "attendance" && role === "coordinator"}
    />
    </>
  );
  const strip = <OfflineStrip online={offline.online} waiting={offline.queue.length} sending={offline.sending} problems={offline.problems} onClear={offline.clearProblems} />;
  const close = () => {
    next();
    closeSearch();
    setListing(false);
    setOpen(false);
  };

  return (
    <HideMoney.Provider value={role === "food"}>
    <div className="flex flex-col gap-5">
      {tools && !ready && <div aria-hidden="true" className="fixed inset-0 z-[55] bg-ink-black" />}
      <header className="flex flex-wrap items-end justify-between gap-3">
        <h1 className={`${headlineClass} text-[34px]`}>{pageTitle}</h1>
        {modes.length > 1 && (
        <div role="tablist" aria-label="What you're doing" className="flex gap-1 rounded-full border border-stone-border bg-white p-[3px]">
          {modes.map((m) => {
            const Icon = MODES[m].icon;
            return (
              <button
                key={m}
                type="button"
                role="tab"
                aria-selected={mode === m}
                onClick={() => pick(m)}
                className={cn("cm-press flex h-9 items-center gap-1.5 rounded-full px-4 text-sm font-medium", mode === m ? "bg-soot text-white" : "")}
              >
                <Icon className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                {MODES[m].label}
              </button>
            );
          })}
        </div>
        )}
      </header>

      {strip}

      {open && (
        <Scanner
          video={video}
          camera={canScan ? cameraState : "none"}
          torch={torch}
          onTurnOn={turnOn}
          mode={mode}
          modes={modes}
          done={done}
          expected={counts.expected}
          last={lists[mode]?.here[0] ?? null}
          online={offline.online}
          waiting={offline.queue.length}
          problems={offline.problems.length}
          pending={pending}
          searching={searching}
          edge={result ? EDGES[toneOf(result)] : null}
          onMode={pick}
          onClose={close}
          tools={tools}
          onLists={() => {
            if (!tools) return close();
            next();
            setListing(true);
          }}
          lists={
            listing && (
              <div className="absolute inset-0 z-30 flex flex-col bg-stone-canvas pt-[env(safe-area-inset-top)]">
                <div className="flex items-center justify-between gap-3 px-4 py-2.5">
                  <h2 className={`${headlineClass} text-[26px]`}>
                    {done} of {counts.expected} here
                  </h2>
                  <button type="button" onClick={() => setListing(false)} className="cm-press h-11 rounded-full bg-soot px-5 text-sm font-medium text-white">
                    Back to camera
                  </button>
                </div>
                <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-3.5 pb-[max(env(safe-area-inset-bottom),16px)]">
                  {strip}
                  {arrivals}
                </div>
              </div>
            )
          }
          onSearch={() => {
            next();
            setSearching(true);
          }}
          card={card}
          search={
            <div className="absolute inset-0 z-30 flex flex-col bg-stone-canvas pt-[env(safe-area-inset-top)]">
              <div className="flex items-center gap-2.5 px-3.5 py-2.5">
                <label className="relative flex flex-1">
                  <Search className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-warm-gray" strokeWidth={1.7} aria-hidden="true" />
                  <input autoFocus type="search" value={term} onChange={(e) => setTerm(e.target.value)} placeholder="Type their name" aria-label="Find someone by name" className={`${inputClass} h-[50px] !rounded-full pl-11 text-[17px]`} />
                </label>
                <button type="button" onClick={closeSearch} className="min-h-11 px-1 text-[15px] font-medium">
                  Cancel
                </button>
              </div>
              <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-3.5 pb-[max(env(safe-area-inset-bottom),16px)]">
                {results || <p className="py-4 text-sm text-warm-gray">{term.trim().length < 2 ? "Two letters or more." : "Nobody by that name yet."}</p>}
              </div>
            </div>
          }
        />
      )}

      <section className="flex flex-col gap-3 rounded-2xl bg-white p-5 shadow-seline-hero" aria-live="polite">
        <span className="flex items-baseline gap-2.5">
          <span className="font-display text-[44px] leading-none tracking-[-0.03em] tabular-nums">{done}</span>
          <span className="text-[15px] text-warm-gray">
            of {counts.expected} {MODES[mode].done}
          </span>
        </span>
        <StackedBar
          parts={[
            ...(mode === "checkin"
              ? [
                  { key: "done", value: Math.max(0, done - counts.owing), color: "bg-st-paid", label: "Here, paid" },
                  { key: "owing", value: Math.min(done, counts.owing), color: "bg-st-part", label: "Here, still owing (no room)" },
                ]
              : [{ key: "done", value: done, color: "bg-st-paid", label: mode === "food" ? "Fed today" : "Given" }]),
            { key: "not", value: Math.max(0, counts.expected - done), color: "bg-stone-border", label: mode === "checkin" || mode === "attendance" ? "Not arrived" : "Not yet" },
          ]}
        />
        {mode === "checkin" && counts.owing > 0 && (
          <p className="flex items-center gap-2 text-[13px]">
            <span aria-hidden="true" className="h-2 w-2 flex-none rounded-full bg-st-part" />
            {counts.owing} of them still {counts.owing === 1 ? "owes" : "owe"}: no room until paid
          </p>
        )}
        {mode === "shirt" && counts.sizes.length > 0 && (
          <ul className="flex flex-wrap gap-x-4 gap-y-1.5 border-t border-stone-border pt-3 text-[13px] tabular-nums">
            {counts.sizes.map((s) => (
              <li key={s.size || "none"} className="flex items-center gap-1.5">
                <strong className="font-semibold">{s.size || "No size"}</strong>
                <span className="text-warm-gray">
                  {s.given}/{s.total}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {!open && card}
      {canScan ? (
        <button type="button" onClick={() => { next(); setOpen(true); }} className={`${primaryButtonClass} h-14 w-full text-base`}>
          <ScanLine className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
          <Busy pending={pending} text="Checking…">Open the scanner</Busy>
        </button>
      ) : (
        <p className="rounded-[10px] border border-stone-border bg-white p-4 text-sm">
          Scan the pass with your phone&apos;s camera. It opens here and {mode === "checkin" ? "checks them in" : mode === "food" ? "records their food" : mode === "attendance" ? "marks them present" : "marks their T-shirt given"}.
        </p>
      )}

      <section className="flex flex-col gap-2">
        <label className="relative flex">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-warm-gray" strokeWidth={1.6} aria-hidden="true" />
          <input ref={search} type="search" value={open ? "" : term} onChange={(e) => setTerm(e.target.value)} placeholder="No pass? Type their name" aria-label="Find someone by name" className={`${inputClass} pl-10`} />
        </label>
        {!open && results}
      </section>

      {!open && arrivals}

      {mode === "food" ? (
        <FoodSheet
          campId={campId}
          personId={personId}
          onClose={() => setOpenedPerson(null)}
          onUndone={(d) => {
            if (d === today()) bump("food", -1);
            setFoodVersion((v) => v + 1);
          }}
        />
      ) : (
      <PersonCardSheet
        noHealth
        hideMoney={role === "food"}
        campId={campId}
        personId={personId}
        onClose={() => setOpenedPerson(null)}
        leader={leader}
        actions={(p) => {
          const btn = "cm-press inline-flex h-11 items-center rounded-full border border-stone-border bg-white px-5 text-sm font-medium";
          const close = () => setOpenedPerson(null);
          // Attendance: Mark present if they aren't; take back only a mark (a check-in is undone on Check-in).
          if (mode === "attendance") {
            if (p.attended_at)
              return (
                <button type="button" disabled={pending} onClick={() => (close(), undo(p, mode))} className={btn}>
                  Take back present
                </button>
              );
            if (p.checked_in_at) return null;
            return (
              <button type="button" disabled={pending} onClick={() => (close(), next(), scan(p.id, "attendance"))} className={cn(btn, "border-soot bg-soot text-white")}>
                Mark present
              </button>
            );
          }
          return (
            doneOf(p, mode) && (
              <button type="button" disabled={pending} onClick={() => (close(), undo(p, mode))} className={btn}>
                {mode === "checkin" ? "Undo check-in" : "Take T-shirt back"}
              </button>
            )
          );
        }}
      />
      )}
    </div>
    </HideMoney.Provider>
  );
}

const timeOf = (at: string) => formatAccraClock(at);
const dayOf = (at: string) => formatAccraDay(at);

/** Who's arrived, by day with the time (newest first), and who isn't here yet. Every name opens their details. */
function Arrivals({
  mode,
  lists,
  totals,
  ended,
  onMore,
  onReload,
  tab,
  onTab,
  onOpen,
  onMark,
  marking = false,
  campId,
  ranks = false,
}: {
  campId?: string;
  /** Coordinators on Attendance: a Fellowships tab ranking them. */
  ranks?: boolean;
  /** Attendance: mark someone present straight from Not arrived. */
  onMark?: (p: Arrival) => void;
  marking?: boolean;
  mode: ScanMode;
  lists: { here: Arrival[]; notYet: Arrival[] };
  /** The real totals (the lists hold only what's loaded). */
  totals: { here: number; notYet: number };
  ended: { here: boolean; notYet: boolean };
  onMore: (t: "here" | "notYet") => Promise<void>;
  onReload: () => Promise<void>;
  tab: "here" | "notYet";
  onTab: (t: "here" | "notYet") => void;
  onOpen: (id: string) => void;
}) {
  const atOf = (p: Arrival) => doneOf(p, mode);
  const hideMoney = useHideMoney();
  const [ranking, setRanking] = useState(false);
  const days: [string, Arrival[]][] = [];
  for (const p of lists.here) {
    const d = dayOf(atOf(p)!);
    const last = days[days.length - 1];
    if (last && last[0] === d) last[1].push(p);
    else days.push([d, [p]]);
  }
  const words =
    mode === "checkin"
      ? { here: "Arrived", not: "Not arrived", n: "arrived" }
      : mode === "attendance"
        ? { here: "Arrived", not: "Not arrived", n: "arrived" }
        : mode === "food"
          ? { here: "Had food", not: "Not yet today", n: "had food" }
          : { here: "Collected", not: "Not yet", n: "collected" };
  const by = (p: Arrival) =>
    mode === "checkin"
      ? p.checked_in_at && p.checked_in_by
      : mode === "attendance"
        ? p.attended_at ? p.attended_by : p.checked_in_at && p.checked_in_by
        : mode === "food" ? p.fed_at && p.fed_by : p.shirt_given_at && p.shirt_given_by;
  // The whole card opens their details; Not arrived on Attendance also has Present beside the name.
  const row = (p: Arrival, right: React.ReactNode, mark = false) => (
    <li key={p.id} className="flex items-center border-t border-stone-border first:border-t-0">
      <button type="button" onClick={() => onOpen(p.id)} className="cm-row flex min-h-14 min-w-0 flex-1 items-center gap-3 px-4 text-left">
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-2">
            <span className="truncate text-[15px] font-medium">{p.full_name}</span>
            {(p.attended_repeats ?? 0) > 0 && (
              <span className="flex-none rounded-full bg-st-none/25 px-2 py-0.5 text-[12px] font-medium text-ink-black">Scanned {(p.attended_repeats ?? 0) + 1}×</span>
            )}
            {mode === "checkin" && !p.checked_in_at && p.attended_at && (
              <span className="flex-none rounded-full bg-sky-wash px-2 py-0.5 text-[12px] font-medium text-ink-black">Marked present</span>
            )}
            {((mode === "checkin" && p.checked_in_at) || mode === "attendance") && owes(p) > 0 && (
              <span className="flex-none rounded-full bg-st-part/30 px-2 py-0.5 text-[12px] font-medium text-ink-black">{hideMoney ? "Not fully paid" : `Owes ${formatCedis(owes(p))}`}</span>
            )}
          </span>
          <span className="truncate text-[13px] text-warm-gray">
            {p.fellowship} · {mode === "shirt" ? p.shirt_size || "No size" : ((mode === "checkin" && p.checked_in_at) || mode === "attendance") && owes(p) > 0 ? "No room until paid" : (p.room_label ?? "No room")}
          </span>
          {by(p) && (
            <span className="truncate text-[13px] text-warm-gray">
              {mode === "checkin" || (mode === "attendance" && !p.attended_at) ? "Checked in" : mode === "attendance" ? "Marked present" : "Given"} by {scannedBy(by(p) || null)}
            </span>
          )}
        </span>
        {right}
        {!mark && <ChevronRight className="h-4 w-4 flex-none text-ash-gray" strokeWidth={1.8} aria-hidden="true" />}
      </button>
      {mark && onMark && (
        <button
          type="button"
          disabled={marking}
          onClick={() => onMark(p)}
          className="cm-press mr-3 h-10 flex-none rounded-full bg-soot px-4 text-sm font-medium text-white disabled:opacity-60"
        >
          Present
        </button>
      )}
    </li>
  );
  return (
    <section className="flex flex-col gap-3">
      <div role="tablist" aria-label="Who" className={cn("grid gap-1 rounded-full border border-stone-border bg-white p-[3px]", ranks ? "grid-cols-3" : "grid-cols-2")}>
        {(["here", "notYet"] as const).map((t) => (
          <button
            key={t}
            type="button"
            role="tab"
            aria-selected={!ranking && tab === t}
            onClick={() => (setRanking(false), onTab(t))}
            className={cn("cm-press h-10 rounded-full text-sm font-medium", !ranking && tab === t && "bg-soot text-white")}
          >
            {t === "here" ? words.here : words.not} ({t === "here" ? totals.here : totals.notYet})
          </button>
        ))}
        {ranks && (
          <button type="button" role="tab" aria-selected={ranking} onClick={() => setRanking(true)} className={cn("cm-press h-10 rounded-full text-sm font-medium", ranking && "bg-soot text-white")}>
            Fellowships
          </button>
        )}
      </div>
      {ranking && campId ? (
        <FellowshipRanks campId={campId} />
      ) : (
      <>
      <div className="flex justify-end px-1">
        <ListButton onClick={onReload}>Refresh list</ListButton>
      </div>
      {tab === "here" ? (
        days.length === 0 ? (
          <p className="rounded-[12px] border border-stone-border bg-white px-4 py-3.5 text-sm text-warm-gray">{mode === "food" ? "Nobody yet today." : "Nobody yet."} Scan a pass to start.</p>
        ) : (
          days.map(([day, people]) => (
            <div key={day} className="flex flex-col gap-1.5">
              <h3 className="flex items-baseline justify-between px-1 text-sm font-semibold">
                {day}
                <span className="text-[13px] font-normal text-warm-gray">
                  {people.length} {words.n}
                </span>
              </h3>
              <ul className="overflow-hidden rounded-[12px] border border-stone-border bg-white">
                {people.map((p) => row(p, <span className="text-[13px] tabular-nums text-warm-gray">{timeOf(atOf(p)!)}</span>))}
              </ul>
            </div>
          ))
        )
      ) : lists.notYet.length === 0 ? (
        <p className="rounded-[12px] border border-stone-border bg-white px-4 py-3.5 text-sm text-warm-gray">{mode === "food" ? "Everyone has had food today." : "Everyone\u2019s here."}</p>
      ) : (
        <ul className="overflow-hidden rounded-[12px] border border-stone-border bg-white">{lists.notYet.map((p) => row(p, null, mode === "attendance"))}</ul>
      )}
      {!ended[tab] && lists[tab].length > 0 && (
        <ListButton onClick={() => onMore(tab)} wide>
          Show 50 more
        </ListButton>
      )}
      </>
      )}
    </section>
  );
}

/** Coordinators: fellowships ranked by the share of their people who've arrived. */
function FellowshipRanks({ campId }: { campId: string }) {
  const [rows, setRows] = useState<FellowshipAttendance[] | null>(null);
  useEffect(() => {
    let stop = false;
    const t = setTimeout(() => {
      fellowshipAttendanceAction(campId)
        .then((r) => !stop && setRows(r.ok ? r.data : []))
        .catch(() => !stop && setRows([]));
    }, 0);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [campId]);
  if (!rows) return <p className="px-1 text-sm text-warm-gray">Loading…</p>;
  if (!rows.length) return <p className="rounded-[12px] border border-stone-border bg-white px-4 py-3.5 text-sm text-warm-gray">No fellowships yet.</p>;
  return (
    <ol className="overflow-hidden rounded-[12px] border border-stone-border bg-white">
      {rows.map((f, i) => {
        const share = f.total ? Math.round((f.present / f.total) * 100) : 0;
        return (
          <li key={f.fellowship} className="flex items-center gap-3 border-t border-stone-border px-4 py-3 first:border-t-0">
            <span className="w-6 flex-none text-right text-[15px] tabular-nums text-warm-gray">{i + 1}</span>
            <span className="flex min-w-0 flex-1 flex-col gap-1.5">
              <span className="flex items-baseline justify-between gap-3">
                <span className="truncate text-[15px] font-medium">
                  {f.fellowship}
                  {f.pfcc && <span className="font-normal text-warm-gray"> · {f.pfcc}</span>}
                </span>
                <span className="flex-none text-[13px] tabular-nums">
                  <strong className="font-semibold">{f.present}</strong> of {f.total} · {share}%
                </span>
              </span>
              <StackedBar
                parts={[
                  { key: "here", value: f.present, color: "bg-st-paid", label: "Arrived" },
                  { key: "not", value: f.total - f.present, color: "bg-stone-border", label: "Not arrived" },
                ]}
              />
            </span>
          </li>
        );
      })}
    </ol>
  );
}

/** Attendance: everyone here who hasn't paid in full, with what they owe. Loads again when the present count moves. */
function StillOwing({ campId, version, onOpen }: { campId: string; version: number; onOpen: (id: string) => void }) {
  const [people, setPeople] = useState<Arrival[] | null>(null);
  const hideMoney = useHideMoney();
  useEffect(() => {
    let stop = false;
    const t = setTimeout(() => {
      presentOwingAction(campId)
        .then((r) => !stop && r.ok && setPeople(r.data))
        .catch(() => {});
    }, 0);
    return () => {
      stop = true;
      clearTimeout(t);
    };
  }, [campId, version]);
  if (!people?.length) return null;
  const total = people.reduce((sum, p) => sum + owes(p), 0);
  return (
    <details className="group overflow-hidden rounded-[12px] border border-st-part/60 bg-white">
      <summary className="cm-press flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
        <span aria-hidden="true" className="h-2.5 w-2.5 flex-none rounded-full bg-st-part" />
        <span className="flex flex-1 flex-col">
          <span className="text-[15px] font-medium">
            {people.length} arrived {hideMoney ? (people.length === 1 ? "isn't fully paid" : "aren't fully paid") : people.length === 1 ? "owes money" : "owe money"}
          </span>
          <span className="text-[13px] text-warm-gray">{hideMoney ? "Not fully paid" : `${formatCedis(total)} outstanding in all`} · no room until paid</span>
        </span>
        <span className="text-sm text-warm-gray group-open:hidden">Show</span>
        <span className="hidden text-sm text-warm-gray group-open:inline">Hide</span>
      </summary>
      <ul className="border-t border-stone-border">
        {people.map((p) => (
          <li key={p.id} className="border-t border-stone-border first:border-t-0">
            <button type="button" onClick={() => onOpen(p.id)} className="cm-row flex min-h-14 w-full items-center gap-3 px-4 text-left">
              <span className="flex min-w-0 flex-1 flex-col">
                <span className="truncate text-[15px] font-medium">{p.full_name}</span>
                <span className="truncate text-[13px] text-warm-gray">
                  {p.fellowship} · {p.checked_in_at ? "Checked in" : "Marked present, not checked in"}
                </span>
              </span>
              <span className="flex-none rounded-full bg-st-part/30 px-2 py-0.5 text-[12px] font-medium tabular-nums text-ink-black">{hideMoney ? "Not fully paid" : `Owes ${formatCedis(owes(p))}`}</span>
            </button>
          </li>
        ))}
      </ul>
    </details>
  );
}

/** "Show 50 more" and "Refresh list": quiet, with a busy state while it loads. */
function ListButton({ onClick, children, wide }: { onClick: () => Promise<void>; children: React.ReactNode; wide?: boolean }) {
  const [busy, start] = useOneAtATime();
  return (
    <button
      type="button"
      disabled={busy}
      onClick={() => start(onClick)}
      className={cn(
        "cm-press inline-flex h-11 items-center justify-center rounded-full border border-stone-border bg-white px-5 text-sm font-medium disabled:opacity-60",
        wide && "w-full",
      )}
    >
      {busy ? "Loading…" : children}
    </button>
  );
}

/** No signal, scans waiting to go up, or scans the server turned down. Nothing shows when all is well. */
function OfflineStrip({ online, waiting, sending, problems, onClear }: { online: boolean; waiting: number; sending: boolean; problems: Problem[]; onClear: () => void }) {
  if (online && !waiting && !problems.length) return null;
  const scans = (n: number) => `${n} ${n === 1 ? "scan" : "scans"}`;
  return (
    <div className="flex flex-col gap-2" aria-live="polite">
      {(!online || waiting > 0) && (
        <p className={cn("flex min-h-12 items-center gap-2.5 rounded-[12px] px-4 py-2.5 text-sm", online ? "bg-white shadow-seline-card" : "bg-soot text-white")}>
          {online ? (
            <Busy pending={sending} text={`Sending ${scans(waiting)}…`}>
              {`${scans(waiting)} waiting to send`}
            </Busy>
          ) : (
            <>
              <CloudOff className="h-[18px] w-[18px] flex-none" strokeWidth={1.7} aria-hidden="true" />
              <span className="flex-1">
                <strong className="font-semibold">No signal.</strong> Keep scanning: scans stay on this phone and send when signal is back.
              </span>
              {waiting > 0 && <span className="tabular-nums text-stone-muted">{waiting} kept</span>}
            </>
          )}
        </p>
      )}
      {problems.length > 0 && (
        <section role="alert" className="flex flex-col gap-2 rounded-[12px] border-2 border-soot bg-white p-4">
          <div className="flex items-center justify-between gap-3">
            <h2 className="text-[15px] font-semibold">{problems.length === 1 ? "1 scan wasn't saved" : `${problems.length} scans weren't saved`}</h2>
            <button type="button" onClick={onClear} aria-label="Dismiss" className="flex h-9 w-9 items-center justify-center rounded-full text-warm-gray">
              <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
            </button>
          </div>
          <ul className="flex flex-col text-sm">
            {problems.map((p) => (
              <li key={p.key} className="border-t border-stone-border py-2 first:border-t-0">
                <span className="font-medium">{p.name ?? "A pass"}</span>
                <span className="text-warm-gray"> · {p.mode === "shirt" ? "T-shirt" : p.mode === "food" ? "food" : "check-in"} · {p.error}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  );
}
