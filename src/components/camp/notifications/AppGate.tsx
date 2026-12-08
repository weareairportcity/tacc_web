"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowDown, ArrowUp, Bell, Check, Copy, EllipsisVertical, Ellipsis, Lock, Megaphone, Settings, Share, Smartphone } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { ErrorText, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { cn } from "@/lib/utils";
import { appKind, currentSubscription, isInstalled, platform, type AppKind } from "./push-client";
import { usePush, type PushActions } from "./usePush";

type Result = { ok: true; data: unknown } | { ok: false; error: string };

/** Which browser the page is open in, as far as setting up Commune goes. */
type Browser = "safari" | "chrome-ios" | "other-ios" | "android" | "samsung" | "firefox-android" | "inapp" | "desktop";

const IN_APP: [RegExp, string][] = [
  [/Instagram/i, "Instagram"],
  [/FBAN|FBAV|FB_IAB|FBIOS/i, "Facebook"],
  [/WhatsApp/i, "WhatsApp"],
  [/Snapchat/i, "Snapchat"],
  [/musical_ly|TikTok|BytedanceWebview/i, "TikTok"],
  [/Twitter/i, "X"],
  [/\bLine\//i, "LINE"],
];

/**
 * The Home Screen app this screen is for, in the words and icon the steps use.
 * Passed in from the server so attendees' pages never carry the team app's
 * name or icon.
 */
export type App = { kind: AppKind; name: string; icon: string };
const ATTENDEE_APP: App = { kind: "attendee", name: "Commune", icon: "/commune/icon-192.png" };

function whichBrowser(): { browser: Browser; app: string } {
  const ua = navigator.userAgent;
  const inApp = IN_APP.find(([re]) => re.test(ua));
  if (inApp) return { browser: "inapp", app: inApp[1] };
  const p = platform();
  if (p === "ios") {
    if (/CriOS/.test(ua)) return { browser: "chrome-ios", app: "" };
    if (/FxiOS|EdgiOS|OPiOS|OPT\/|DuckDuckGo|YaBrowser/.test(ua)) return { browser: "other-ios", app: "" };
    return { browser: "safari", app: "" };
  }
  if (p !== "android") return { browser: "desktop", app: "" };
  if (/SamsungBrowser/.test(ua)) return { browser: "samsung", app: "" };
  if (/Firefox/.test(ua)) return { browser: "firefox-android", app: "" };
  return { browser: "android", app: "" };
}

/** Where on the screen the browser's own button sits, so the arrow can point off the page at it. */
type Pointer = { edge: "top" | "bottom"; side: "center" | "right"; words: string };

type Guide = { browser: string; steps: { text: React.ReactNode; note?: React.ReactNode }[]; pointer: Pointer | null };

/** The steps for the browser the page is really open in. */
function guideFor(browser: Browser, app: App): Guide {
  const ua = navigator.userAgent;
  const ipad = /iPad|Macintosh/.test(ua) && navigator.maxTouchPoints > 1;
  const b = (word: string) => <strong className="font-semibold">{word}</strong>;
  const open = <>Then open {b(app.name)} from your Home Screen.</>;
  if (browser === "safari" || browser === "chrome-ios") {
    const chrome = browser === "chrome-ios";
    // iOS 26 Safari tucks Share behind the three dots at the bottom right.
    const dots = !chrome && !ipad && /Version\/(2[6-9]|[3-9]\d)/.test(ua);
    const share = <>Tap <Sign icon={Share} /> {b("Share")}</>;
    const where = ipad || chrome ? "at the top right of your screen" : "at the very bottom of your screen";
    return {
      browser: `${chrome ? "Chrome" : "Safari"} on ${ipad ? "iPad" : "iPhone"}`,
      steps: [
        ...(dots ? [{ text: <>Tap <Sign icon={Ellipsis} /> {b("the three dots")} at the bottom right of your screen.</> }, { text: <>{share}.</> }] : [{ text: <>{share} {where}.</>, note: <>Can&apos;t see it? Scroll up a little, or tap the three dots first.</> }]),
        { text: <>Tap {b("Add to Home Screen")}.</>, note: <>Not there? Scroll down the list.</> },
        { text: <>Tap {b("Add")}. {open}</> },
      ],
      pointer: dots
        ? { edge: "bottom", side: "right", words: "The three dots are down here, below this page" }
        : ipad || chrome
          ? { edge: "top", side: "right", words: "Share is up here, above this page" }
          : { edge: "bottom", side: "center", words: "Share is down here, below this page" },
    };
  }
  if (browser === "samsung")
    return {
      browser: "Samsung Internet",
      steps: [
        { text: <>Tap {b("the menu")} (three lines) at the bottom right of your screen.</> },
        { text: <>Tap {b("Add page to")}, then {b("Home screen")}.</> },
        { text: <>Tap {b("Add")}. {open}</> },
      ],
      pointer: { edge: "bottom", side: "right", words: "The menu is down here, below this page" },
    };
  const firefox = browser === "firefox-android";
  return {
    browser: firefox ? "Firefox" : browser === "desktop" ? "a computer" : "Chrome",
    steps: [
      { text: <>Tap <Sign icon={EllipsisVertical} /> {b("the three dots")}{firefox ? "." : " at the top right of your screen."}</> },
      { text: <>Tap {b("Add to Home screen")} or {b("Install app")}.</> },
      { text: <>Tap {b("Install")} or {b("Add")}. {open}</> },
    ],
    pointer: browser === "android" ? { edge: "top", side: "right", words: "The three dots are up here, above this page" } : null,
  };
}

/**
 * Records that Commune was opened from the Home Screen (or that Android just
 * installed it), once a visit. Rendered on every attendee page, gated or not,
 * so Coordinators see who has the app.
 */
export function AppTracker({ known, installed, kind = "attendee" }: { known: boolean; installed: (platform: string) => Promise<Result>; kind?: AppKind }) {
  const router = useRouter();
  useEffect(() => {
    const record = async () => {
      try {
        if (sessionStorage.getItem("commune.app.seen") === "1") return;
        sessionStorage.setItem("commune.app.seen", "1");
      } catch {}
      const r = await installed(platform());
      if (r.ok) router.refresh();
    };
    // Only the right app counts: the attendee Commune isn't Commune Team, and the other way round.
    if (!known && isInstalled() && appKind() === kind) void record();
    const onInstalled = () => void installed(platform()).then((r) => r.ok && router.refresh());
    window.addEventListener("appinstalled", onInstalled);
    return () => window.removeEventListener("appinstalled", onInstalled);
  }, [known, installed, router, kind]);
  return null;
}

/**
 * Before their page: put Commune on the Home Screen, then turn on
 * notifications. One job per screen, drawn the way the phone shows it, so
 * nobody has to guess. "My phone can't do this" always lets them through to
 * texts instead (and tells the coordinators who they are).
 */
export function AppGate({
  app = ATTENDEE_APP,
  why,
  startUrl,
  first,
  campName,
  serverInstalled,
  serverPush,
  actions,
  textsOnly,
  noApp,
}: {
  /** Which app: attendees' Commune by default; the team's is passed in from its own pages. */
  app?: App;
  /** Why they're asked, after "So you". Defaults to the attendee's camp updates. */
  why?: string;
  /** Where the Home Screen app should start: signs them in and opens their page. */
  startUrl: string | null;
  first: string;
  campName: string;
  /** Commune has been opened from a Home Screen before (on any phone). */
  serverInstalled: boolean;
  /** A phone of theirs has notifications on. */
  serverPush: boolean;
  actions: PushActions;
  /** Attendees only: "My phone can't do this". */
  textsOnly?: () => Promise<Result>;
  /**
   * The team only: skip set-up and open pages here without app notifications.
   * `tooOld` picks "My device can't do this"; otherwise "Continue without notifications".
   */
  noApp?: { run: () => Promise<Result>; tooOld: boolean };
}) {
  const router = useRouter();
  const push = usePush(actions);
  const variant = app.kind;
  const reason = why ?? "get updates about camp: your receipts, your room and news from the coordinators";
  const [where, setWhere] = useState<{ browser: Browser; app: string; kind: AppKind | null } | null>(null);
  const [finishing, setFinishing] = useState(false);
  const synced = useRef(false);

  useEffect(() => {
    // The browser is only known in the browser.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setWhere({ ...whichBrowser(), kind: appKind() });
    // iPhones save the address on screen as the app's start: make it the one that signs them in
    // (attendees), or that marks the window as Commune Team.
    if (!isInstalled()) {
      if (startUrl) window.history.replaceState(window.history.state, "", startUrl);
      else if (variant === "team") {
        const url = new URL(window.location.href);
        url.searchParams.set("app", "team");
        window.history.replaceState(window.history.state, "", url.pathname + url.search);
      }
    }
  }, [startUrl, variant]);

  // Notifications are on in this browser but the server doesn't know yet (or just turned on): save, then open the page.
  useEffect(() => {
    if (!push.ready || !push.on || synced.current) return;
    if (serverPush && (serverInstalled || push.installed)) return;
    synced.current = true;
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setFinishing(true);
    void (async () => {
      const sub = await currentSubscription().catch(() => null);
      if (sub) await actions.save(sub.toJSON());
      router.refresh();
    })();
  }, [push.ready, push.on, push.installed, serverPush, serverInstalled, actions, router]);

  // In this app, from the Home Screen (not the other Commune app on the same phone).
  const installedHere = push.installed && where?.kind === app.kind;
  const installDone = serverInstalled || installedHere;
  const step: 1 | 2 = installDone ? 2 : 1;

  if (!push.ready || !where) return <Shell first={first} campName={campName} step={step} title="Setting up Commune" lead="One moment…" />;

  if (finishing || (push.on && installDone)) {
    return (
      <Shell first={first} campName={campName} step={3} title="You're all set" lead="Opening your page…">
        <p role="status" className="flex items-center gap-3 rounded-2xl bg-white p-5 text-[17px] shadow-seline-hero">
          <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-st-paid text-white">
            <Check className="h-5 w-5" strokeWidth={2.4} aria-hidden="true" />
          </span>
          Notifications will come to your phone now.
        </p>
      </Shell>
    );
  }

  const skip = noApp ? <WithoutApp run={noApp.run} tooOld={noApp.tooOld} /> : null;
  const escape = textsOnly ? <TextsInstead textsOnly={textsOnly} /> : noApp ? skip : null;

  // In the other Commune app (attendees' or the team's): this one is added separately, from the browser.
  if (push.installed && where.kind && where.kind !== app.kind) {
    const real = push.platform === "ios" ? "Safari" : "Chrome";
    // Never names the other app: an attendee page may be opened by someone who only knows Commune.
    const page = variant === "team" ? "the coordinators' or leaders' page" : "your camp page";
    return (
      <Shell first={first} campName={campName} step={1} title={`Add ${app.name} too`} lead={`You're in a different Commune app. ${app.name} is added separately: add it from ${real} so you ${reason}.`}>
        <Steps>
          <Step n={1} text={<>Copy the link below, then open <strong className="font-semibold">{real}</strong> and paste it.</>} />
          <Step n={2} text={<>On {page} in {real}, follow the steps to add <strong className="font-semibold">{app.name}</strong>.</>} />
        </Steps>
        <CopyLink label={`Copy the link for ${real}`} />
        {escape}
      </Shell>
    );
  }

  // Opened inside WhatsApp, Instagram, Facebook…: those can't add anything to the Home Screen.
  if (where.browser === "inapp" && !installedHere) {
    const real = push.platform === "ios" ? "Safari" : "Chrome";
    return (
      <Shell first={first} campName={campName} step={1} title={`Open this in ${real}`} lead={`You opened this inside ${where.app}. ${app.name} can only be added from ${real}.`}>
        <Steps>
          <Step n={1} text={<>Tap <Sign icon={Ellipsis} /> at the top or bottom of the screen.</>} />
          <Step n={2} text={<>Tap <strong className="font-semibold">Open in {real}</strong> (or <strong className="font-semibold">Open in browser</strong>).</>} />
        </Steps>
        <CopyLink label={`Or copy the link and paste it into ${real}`} />
        <WhyCard app={app} />
        {escape}
      </Shell>
    );
  }

  // Step 2: on the Home Screen (or Android, where the browser can do notifications too).
  const canNotifyHere = push.supported && !push.needsInstallFirst;
  if (installedHere || (installDone && canNotifyHere && where.browser === "android")) {
    return (
      <Shell
        first={first}
        campName={campName}
        step={2}
        title="Turn on notifications"
        lead={`So you ${reason}.`}
      >
        <NotifyStep push={push} app={app} />
        {/* In the app the phone can do this: the way out is only for phones that truly can't. */}
        {(!push.supported || push.permission === "denied") && escape}
        {!push.supported && !escape && skip}
      </Shell>
    );
  }

  // Added before, but this is the browser: open the app instead.
  if (serverInstalled && where.browser !== "android") {
    return (
      <Shell first={first} campName={campName} step={2} title={`Open ${app.name} from your Home Screen`} lead={`${app.name} is already on your phone. Open it there and turn on notifications, so you ${reason}.`}>
        <Steps>
          <Step n={1} text={<>Go to your Home Screen and tap <strong className="font-semibold">{app.name}</strong>.</>} />
          <Step n={2} text={<>Tap <strong className="font-semibold">Turn on notifications</strong>, then <strong className="font-semibold">Allow</strong>.</>} />
        </Steps>
        <details className="group text-[15px]">
          <summary className="cm-press flex min-h-11 cursor-pointer list-none items-center gap-1.5 font-medium underline decoration-stone-muted underline-offset-[3px] [&::-webkit-details-marker]:hidden">
            Can&apos;t find it? Add it again
          </summary>
          <div className="mt-3">
            <InstallSteps browser={where.browser} push={push} app={app} />
          </div>
        </details>
        {escape}
      </Shell>
    );
  }

  // Step 1: add to the Home Screen.
  return (
    <Shell
      first={first}
      campName={campName}
      step={1}
      title={`Add ${app.name} to your phone`}
      lead={app.kind === "team" ? `So you ${reason}.` : "So you get camp updates, your receipts and your room."}
      // No arrow when this page has a real button of its own (Android's one tap), or the steps are for another browser.
      pointer={where.browser === "other-ios" || (where.browser === "android" && push.installable) ? null : guideFor(where.browser, app).pointer}
    >
      <InstallSteps browser={where.browser} push={push} app={app} />
      <WhyCard app={app} />
      {escape}
    </Shell>
  );
}

function InstallSteps({ browser, push, app }: { browser: Browser; push: ReturnType<typeof usePush>; app: App }) {
  const [pending, start] = useOneAtATime();
  if (browser === "other-ios")
    return (
      <>
        <Steps>
          <Step n={1} text={<>Open this page in <strong className="font-semibold">Safari</strong>. {app.name} is added to the Home Screen from there.</>} />
        </Steps>
        <CopyLink label="Copy the link, then paste it into Safari" />
      </>
    );
  // Android: one tap when Chrome offers it. This is a real button.
  if ((browser === "android" || browser === "samsung") && push.installable)
    return (
      <div className="flex flex-col gap-3">
        <button type="button" disabled={pending} onClick={() => start(push.install)} className={`${primaryButtonClass} cm-tap h-14 w-full text-[17px]`}>
          <Smartphone className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" /> Add {app.name} to my phone
        </button>
        <p className="text-center text-[15px] text-warm-gray">Then tap <strong className="font-semibold text-ink-black">Install</strong> when your phone asks.</p>
      </div>
    );
  const guide = guideFor(browser, app);
  return (
    <section aria-label="How to add it" className="flex flex-col gap-4">
      <p className="text-[15px] leading-relaxed text-warm-gray">
        You&apos;re using <strong className="font-semibold text-ink-black">{guide.browser}</strong>. Use your browser&apos;s own buttons, not this page.
      </p>
      <ol className="flex flex-col">
        {guide.steps.map((step, i) => (
          <li key={i} className="flex gap-4 border-t border-stone-border py-4 first:border-t-0 first:pt-0">
            <span className="w-5 flex-none font-display text-[22px] leading-tight text-cyan-deep" aria-hidden="true">
              {i + 1}
            </span>
            <span className="flex flex-col gap-1">
              <span className="text-[18px] leading-snug">{step.text}</span>
              {step.note && <span className="text-[14px] leading-snug text-warm-gray">{step.note}</span>}
            </span>
          </li>
        ))}
      </ol>
    </section>
  );
}

/** An arrow at the screen's edge pointing off the page, at the browser's own button. Not tappable, and not drawn like a button. */
function Arrow({ at }: { at: Pointer }) {
  const top = at.edge === "top";
  const Icon = top ? ArrowUp : ArrowDown;
  const words = <span className="max-w-[330px] text-[15px] font-semibold leading-snug">{at.words}</span>;
  const icon = <Icon className={cn("h-10 w-10 flex-none text-cyan-deep", top ? "cm-point-up" : "cm-point-down")} strokeWidth={2.2} aria-hidden="true" />;
  return (
    <div
      role="note"
      className={cn(
        "cm-pointer pointer-events-none fixed inset-x-0 z-50 flex flex-col gap-1 border-stone-border bg-stone-canvas px-4 select-none",
        top ? "top-0 border-b pt-1 pb-2" : "bottom-0 border-t pt-2 pb-[max(4px,env(safe-area-inset-bottom))]",
        at.side === "right" ? "items-end text-right" : "items-center text-center",
      )}
    >
      {top ? icon : words}
      {top ? words : icon}
    </div>
  );
}

/** Why we ask: camp updates come through the app. */
function WhyCard({ app }: { app: App }) {
  const team = app.kind === "team";
  return (
    <section className="cm-rise flex gap-3.5 rounded-2xl bg-cyan-tint p-5">
      <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-white text-cyan-deep">
        <Megaphone className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" />
      </span>
      <span className="flex flex-col gap-1.5">
        <strong className="text-[17px] font-semibold leading-snug">{team ? "The camp runs through Commune Team" : "Camp updates come through the Commune app"}</strong>
        <span className="text-[15px] leading-relaxed text-[#44403c]">
          {team
            ? "We'll send camp updates through this app: registrations, payments and messages from the coordinators. It's free and takes about a minute."
            : "During camp, we'll send everything through this app: your receipts, your room, and updates from the coordinators. It's free, takes about a minute, and means you won't miss a thing."}
        </span>
      </span>
    </section>
  );
}

function NotifyStep({ push, app }: { push: ReturnType<typeof usePush>; app: App }) {
  const [pending, start] = useOneAtATime();
  if (!push.supported)
    return (
      <p className="rounded-2xl bg-white p-5 text-[17px] leading-relaxed shadow-seline-hero">
        This phone can&apos;t get notifications from {app.name}.
        {push.platform === "ios" ? " iPhones need iOS 16.4 or newer: update in Settings, General, Software Update." : ""} Or tap{" "}
        <strong className="font-semibold">My phone can&apos;t do this</strong> below to get texts instead.
      </p>
    );
  if (push.permission === "denied")
    return (
      <div className="flex flex-col gap-3">
        <p className="text-[17px] leading-relaxed">Notifications are switched off for Commune. Switch them on in your phone&apos;s settings:</p>
        <Steps>
          {push.platform === "ios" ? (
            <>
              <Step n={1} text={<>Open <Sign icon={Settings} /> <strong className="font-semibold">Settings</strong>, then <strong className="font-semibold">Notifications</strong>.</>} />
              <Step n={2} text={<>Tap <strong className="font-semibold">{app.name}</strong> and switch on <strong className="font-semibold">Allow Notifications</strong>.</>} />
              <Step n={3} text={<>Come back to Commune.</>} />
            </>
          ) : (
            <>
              <Step n={1} text={<>Press and hold the <strong className="font-semibold">{app.name}</strong> icon, then tap <strong className="font-semibold">App info</strong>.</>} />
              <Step n={2} text={<>Tap <strong className="font-semibold">Notifications</strong> and switch them on.</>} />
              <Step n={3} text={<>Come back to Commune.</>} />
            </>
          )}
        </Steps>
        <button type="button" onClick={() => window.location.reload()} className={`${secondaryButtonClass} h-12 w-full text-[15px]`}>
          I&apos;ve switched them on
        </button>
      </div>
    );
  return (
    <div className="flex flex-col gap-3">
      <button type="button" disabled={pending} aria-busy={pending} onClick={() => start(push.enable)} className={`${primaryButtonClass} cm-tap h-14 w-full text-[17px]`}>
        <Busy pending={pending} text="Turning on…">
          <Bell className="h-5 w-5" strokeWidth={1.7} aria-hidden="true" /> Turn on notifications
        </Busy>
      </button>
      <p className="text-center text-[15px] text-warm-gray">
        Then tap <strong className="font-semibold text-ink-black">Allow</strong> when your phone asks.
      </p>
      <ErrorText>{push.error}</ErrorText>
    </div>
  );
}

function TextsInstead({ textsOnly }: { textsOnly: () => Promise<Result> }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();
  const go = useCallback(
    () =>
      start(async () => {
        const r = await textsOnly();
        if (!r.ok) return setError(r.error);
        router.refresh();
      }),
    [start, textsOnly, router],
  );
  if (!asking)
    return (
      <button type="button" onClick={() => setAsking(true)} className="cm-press mx-auto h-11 px-3 text-[15px] text-warm-gray underline decoration-stone-muted underline-offset-[3px]">
        My phone can&apos;t do this
      </button>
    );
  return (
    <div className="cm-pop flex flex-col gap-3 rounded-2xl border border-stone-border bg-white p-5">
      <p className="text-[17px] font-medium">Get texts instead?</p>
      <p className="text-[15px] leading-relaxed text-warm-gray">We&apos;ll text you your receipts and your room. You can still set up the app later from your page.</p>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button type="button" onClick={() => setAsking(false)} className={`${secondaryButtonClass} h-12 flex-1 text-[15px]`}>
          Keep trying
        </button>
        <button type="button" disabled={pending} onClick={go} className="cm-press h-12 flex-1 rounded-full bg-soot px-4 text-[15px] font-medium text-white disabled:opacity-60">
          <Busy pending={pending} text="One moment…">Use texts</Busy>
        </button>
      </div>
    </div>
  );
}

function WithoutApp({ run, tooOld }: { run: () => Promise<Result>; tooOld: boolean }) {
  const router = useRouter();
  const [asking, setAsking] = useState(false);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();
  if (!asking)
    return (
      <button type="button" onClick={() => setAsking(true)} className="cm-press mx-auto h-11 px-3 text-[15px] text-warm-gray underline decoration-stone-muted underline-offset-[3px]">
        {tooOld ? "My device can't do this" : "Continue without notifications"}
      </button>
    );
  return (
    <div className="cm-pop flex flex-col gap-3 rounded-2xl border border-stone-border bg-white p-5">
      <p className="text-[17px] font-medium">{tooOld ? "Use Commune here instead?" : "Continue without notifications?"}</p>
      <p className="text-[15px] leading-relaxed text-warm-gray">
        {tooOld
          ? "This device is too old for app notifications, so you won't get them here. Everything else works. To get notifications, update the device or use another phone."
          : "You can use the camp pages here without installing Commune Team or turning notifications on. You can set them up later if you change your mind."}
      </p>
      <ErrorText>{error}</ErrorText>
      <div className="flex gap-2">
        <button type="button" onClick={() => setAsking(false)} className={`${secondaryButtonClass} h-12 flex-1 text-[15px]`}>
          Keep trying
        </button>
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await run();
              if (!r.ok) return setError(r.error);
              router.refresh();
            })
          }
          className="cm-press h-12 flex-1 rounded-full bg-soot px-4 text-[15px] font-medium text-white disabled:opacity-60"
        >
          <Busy pending={pending} text="One moment…">Continue</Busy>
        </button>
      </div>
    </div>
  );
}

function CopyLink({ label }: { label: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={() =>
        navigator.clipboard
          ?.writeText(window.location.href.replace(/\?.*$/, ""))
          .then(() => setCopied(true))
          .catch(() => undefined)
      }
      className={`${secondaryButtonClass} h-12 w-full text-[15px]`}
    >
      {copied ? <Check className="h-4 w-4 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> : <Copy className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />}
      {copied ? "Link copied" : label}
    </button>
  );
}

// ─── Layout ──────────────────────────────────────────────────────────────────

function Shell({ first, campName, step, title, lead, children, pointer = null }: { first: string; campName: string; step: 1 | 2 | 3; title: string; lead: string; children?: React.ReactNode; pointer?: Pointer | null }) {
  return (
    <div className={cn("flex flex-col gap-5 pt-2", pointer?.edge === "bottom" && "pb-24")}>
      {pointer && <Arrow at={pointer} />}
      <div className="flex flex-col gap-3">
        <p className="text-sm text-warm-gray">
          Hi {first} · {campName}
        </p>
        <Progress step={step} />
        <h1 className="cm-rise font-display text-[34px] font-normal leading-[1.1] tracking-[-0.022em]">{title}</h1>
        <p className="text-[17px] leading-relaxed text-[#57534e]">{lead}</p>
      </div>
      {children}
      <p className="flex items-center justify-center gap-1.5 text-[13px] text-warm-gray">
        <Lock className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" /> Your page opens when this is done.
      </p>
    </div>
  );
}

function Progress({ step }: { step: 1 | 2 | 3 }) {
  const items = ["Add to Home Screen", "Turn on notifications"];
  return (
    <ol aria-label="Setting up Commune" className="grid grid-cols-2 gap-2">
      {items.map((label, i) => {
        const n = i + 1;
        const done = step > n;
        const now = step === n;
        return (
          <li key={label} className="flex flex-col gap-1.5">
            <span className={cn("h-1.5 rounded-full", done ? "bg-st-paid" : now ? "bg-cyan-edge" : "bg-stone-border")} />
            <span className={cn("flex items-center gap-1 text-[13px]", now ? "font-medium text-ink-black" : "text-warm-gray")}>
              {done && <Check className="h-3.5 w-3.5 text-st-paid" strokeWidth={2.6} aria-hidden="true" />}
              {n}. {label}
              <span className="sr-only">{done ? ", done" : now ? ", now" : ""}</span>
            </span>
          </li>
        );
      })}
    </ol>
  );
}

function Steps({ children }: { children: React.ReactNode }) {
  return <ol className="flex flex-col gap-3">{children}</ol>;
}

function Step({ n, text, note }: { n: number; text: React.ReactNode; note?: React.ReactNode }) {
  return (
    <li className="cm-rise flex flex-col gap-3 rounded-2xl bg-white p-4 shadow-seline-hero" style={{ animationDelay: `${n * 60}ms` }}>
      <div className="flex items-start gap-3">
        <span className="flex h-8 w-8 flex-none items-center justify-center rounded-full bg-soot font-display text-[16px] text-white" aria-hidden="true">
          {n}
        </span>
        <span className="flex flex-col gap-1 pt-1">
          <span className="text-[17px] leading-snug">{text}</span>
          {note && <span className="text-[14px] leading-snug text-warm-gray">{note}</span>}
        </span>
      </div>
    </li>
  );
}

/** The sign to look for on the phone: an icon inside the sentence, with no box, so it doesn't look tappable. */
function Sign({ icon: Icon }: { icon: typeof Share }) {
  return <Icon className="inline h-5 w-5 align-[-4px]" strokeWidth={2} aria-hidden="true" />;
}
