"use client";

import { useMemo, useState } from "react";
import { Bell, CalendarClock, ImagePlus, MessageSquare, Send, X } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { useToast } from "@/components/camp/toast";
import { ErrorText, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import type { AppState } from "@/lib/camp/app-first";
import { AUDIENCE_WORDS, AUDIENCES, inAudience, type Audience } from "@/lib/camp/broadcast-audience";
import { downsizePhoto } from "@/components/camp/downsize";
import { coordinatorText, isRich, MAX_APP_MESSAGE, MAX_PHOTOS, textVersion } from "@/lib/camp/sms";
import type { RegistrationStatus } from "@/lib/camp/types";
import { smsPartsOf } from "@/lib/sms-plain";
import { cn } from "@/lib/utils";
import { messageCost, type Delivery } from "@/lib/camp/message-cost";
import { ImportantBox } from "@/components/camp/ImportantBox";
import { broadcastAction, scheduleBroadcastAction, uploadPostPhotoAction } from "../../actions";

type Person = { first: string; status: RegistrationStatus; app: AppState };

const TEMPLATES: [string, string][] = [
  ["Payment reminder", "Please pay what's left of your camp fee soon. You can pay in Commune with MoMo or card."],
  ["Get the app", "Please add Commune to your phone and turn on notifications, so you get your receipts and room for free. Open your camp page to start."],
  ["What to bring", "For camp, please bring your Bible, a notebook, toiletries, a towel and comfortable clothes."],
  ["Check-in time", "Check-in at camp opens at [time] on [day]. Please have your pass ready on your phone."],
];

const n = (x: number) => x.toLocaleString("en-GB");

/**
 * One message to many: who it's for, what it says, and what it'll cost, all
 * before anything is sent. Each person is greeted by first name. With "app
 * first" on, people with the app get it free as a notification.
 */
export function Composer({ campId, campName, link, balance, people, initialAudience = "all" }: { campId: string; link: string; campName: string; balance: number | null; people: Person[]; initialAudience?: Audience }) {
  const toast = useToast();
  const [audience, setAudience] = useState<Audience>(initialAudience);
  const [message, setMessage] = useState("");
  const [appFirst, setAppFirst] = useState(true);
  const [important, setImportant] = useState(false);
  const [photos, setPhotos] = useState<string[]>([]);
  const [adding, setAdding] = useState(false);
  // Long messages and photos are read in the app; texts carry the start and a link.
  const rich = isRich(message, photos.length);
  const how: Delivery = important ? "both" : appFirst || rich ? "app" : "text";
  const sms = textVersion(message, photos.length, link);
  const [confirming, setConfirming] = useState(false);
  // Send later: a time in Ghana time ("YYYY-MM-DDTHH:mm"), the same as UTC.
  const [later, setLater] = useState(false);
  const [when, setWhen] = useState("");
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();

  const counts = useMemo(() => Object.fromEntries(AUDIENCES.map((a) => [a, people.filter((p) => inAudience(p, a)).length])) as Record<Audience, number>, [people]);
  const picked = useMemo(() => people.filter((p) => inAudience(p, audience)), [people, audience]);
  // Exact: each person's own text, with their own first name.
  const cost = useMemo(() => messageCost(picked, sms, how), [picked, sms, how]);
  const credits = cost.credits;
  const perText = smsPartsOf(coordinatorText(picked[0]?.first ?? "Ama", sms || "…"));
  const tooMany = balance !== null && credits > balance;
  const ready = !adding && message.trim().length >= 3 && picked.length > 0 && (!later || when.length === 16);

  const nowGhana = new Date().toISOString().slice(0, 16);
  const whenWords = when ? new Date(`${when}:00Z`).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" }) : "";

  const addPhotos = async (files: FileList | null) => {
    const chosen = Array.from(files ?? []).slice(0, MAX_PHOTOS - photos.length);
    if (!chosen.length) return;
    setAdding(true);
    setError("");
    setConfirming(false);
    for (const file of chosen) {
      const small = await downsizePhoto(file);
      if (!small) {
        setError("Couldn't read that photo.");
        continue;
      }
      const form = new FormData();
      form.set("photo", small);
      const r = await uploadPostPhotoAction(form);
      if (!r.ok) setError(r.error);
      else setPhotos((list) => [...list, r.data].slice(0, MAX_PHOTOS));
    }
    setAdding(false);
  };

  const send = () =>
    start(async () => {
      setError("");
      if (later) {
        const s = await scheduleBroadcastAction(campId, audience, message, how, when, photos);
        setConfirming(false);
        if (!s.ok) return setError(s.error);
        setMessage("");
        setPhotos([]);
        setLater(false);
        setWhen("");
        toast(`Scheduled for ${whenWords}. See it under Scheduled.`);
        return;
      }
      const r = await broadcastAction(campId, audience, message, how, photos);
      setConfirming(false);
      if (!r.ok) return setError(r.error);
      setMessage("");
      setPhotos([]);
      toast(
        `Sent to ${n(r.data.texts + r.data.app)} ${r.data.texts + r.data.app === 1 ? "person" : "people"}: ${n(r.data.texts)} by text (${n(r.data.credits)} credits)${r.data.app ? `, ${n(r.data.app)} in the app` : ""}${r.data.failed ? `. ${r.data.failed} didn't go.` : ""}`,
        r.data.failed ? { tone: "error" } : undefined,
      );
    });

  return (
    <section aria-label="Send a message" className="grid gap-5 rounded-2xl bg-white p-5 shadow-seline-hero sm:p-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="flex min-w-0 flex-col gap-5">
        <h2 className="font-display text-[24px] tracking-[-0.015em]">Send a message</h2>

        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">Who it&apos;s for</legend>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {AUDIENCES.map((a) => (
              <button
                key={a}
                type="button"
                aria-pressed={audience === a}
                onClick={() => setAudience(a)}
                className={cn(
                  "cm-press flex min-h-[60px] flex-col items-start justify-center rounded-[14px] border px-3.5 py-2 text-left",
                  audience === a ? "border-soot bg-soot text-white" : "border-stone-border bg-white",
                )}
              >
                <span className="font-display text-[22px] leading-none tabular-nums">{n(counts[a])}</span>
                <span className={cn("mt-1 text-[13px] leading-tight", audience === a ? "text-white" : "text-warm-gray")}>{AUDIENCE_WORDS[a]}</span>
              </button>
            ))}
          </div>
        </fieldset>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">Start from a ready message</span>
          <div className="flex flex-wrap gap-2">
            {TEMPLATES.map(([label, text]) => (
              <button key={label} type="button" onClick={() => setMessage(text)} className="cm-press h-9 rounded-full border border-stone-border bg-white px-3.5 text-[13px] font-medium">
                {label}
              </button>
            ))}
          </div>
        </div>

        <label className="flex flex-col gap-1.5 text-sm font-medium">
          Message
          <textarea
            value={message}
            onChange={(e) => {
              setMessage(e.target.value);
              setConfirming(false);
            }}
            rows={5}
            maxLength={MAX_APP_MESSAGE}
            placeholder="Write what everyone should know"
            className={`${inputClass} h-auto py-2.5 leading-relaxed`}
          />
          <span className="text-right text-xs font-normal tabular-nums text-warm-gray">
            {message.length}/{MAX_APP_MESSAGE} · {perText} {perText === 1 ? "credit" : "credits"} a text
          </span>
        </label>

        <div className="flex flex-col gap-2">
          <div className="flex flex-wrap items-center gap-2">
            {photos.map((url, i) => (
              <span key={url} className="relative">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={url} alt={`Photo ${i + 1}`} className="h-16 w-16 rounded-[10px] border border-stone-border object-cover" />
                <button
                  type="button"
                  onClick={() => {
                    setPhotos(photos.filter((u) => u !== url));
                    setConfirming(false);
                  }}
                  aria-label={`Remove photo ${i + 1}`}
                  className="cm-press absolute -top-2 -right-2 flex h-7 w-7 items-center justify-center rounded-full bg-soot text-white"
                >
                  <X className="h-4 w-4" strokeWidth={2} aria-hidden="true" />
                </button>
              </span>
            ))}
            {photos.length < MAX_PHOTOS && (
              <label className="cm-press flex h-11 cursor-pointer items-center gap-2 rounded-full border border-stone-border bg-white px-4 text-[13px] font-medium focus-within:outline-2">
                <ImagePlus className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                {adding ? "Adding…" : "Add photos"}
                <input
                  type="file"
                  accept="image/*"
                  multiple
                  disabled={adding}
                  className="sr-only"
                  onChange={(e) => {
                    void addPhotos(e.target.files);
                    e.target.value = "";
                  }}
                />
              </label>
            )}
          </div>
          {rich && <p className="text-[13px] leading-snug text-warm-gray">People read this in their Commune Inbox. Anyone texted gets the start of it and a link.</p>}
        </div>

        <div className="flex flex-col gap-2">
          <label className={cn("flex cursor-pointer items-start gap-3 rounded-[14px] border border-stone-border p-3.5", (important || rich) && "opacity-50")}>
            <input type="checkbox" checked={appFirst || important || rich} disabled={important || rich} onChange={(e) => setAppFirst(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-soot" />
            <span className="flex flex-col gap-0.5">
              <span className="text-[15px] font-medium">Use the app when they have it</span>
              <span className="text-[13px] leading-snug text-warm-gray">People with notifications on get it in Commune, free. Only the rest are texted.</span>
            </span>
          </label>
          <ImportantBox checked={important} onChange={setImportant} />
        </div>

        <div className="flex flex-col gap-2">
          <div role="radiogroup" aria-label="When to send" className="grid grid-cols-2 gap-1 rounded-full border border-stone-border bg-white p-[3px]">
            {[
              [false, "Send now", Send],
              [true, "Schedule for later", CalendarClock],
            ].map(([v, label, Icon]) => (
              <button
                key={String(label)}
                type="button"
                role="radio"
                aria-checked={later === v}
                onClick={() => {
                  setLater(v as boolean);
                  setConfirming(false);
                }}
                className={cn("cm-press flex h-9 items-center justify-center gap-1.5 rounded-full text-sm font-medium", later === v ? "bg-soot text-white" : "text-[#57534e]")}
              >
                {(() => {
                  const I = Icon as typeof Send;
                  return <I className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />;
                })()}
                {String(label)}
              </button>
            ))}
          </div>
          {later && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              Send it at (Ghana time)
              <input type="datetime-local" min={nowGhana} value={when} onChange={(e) => { setWhen(e.target.value); setConfirming(false); }} className={inputClass} />
              <span className="text-xs font-normal text-warm-gray">Who is in the group is worked out when it goes, so people who pay or add the app before then are counted correctly. It goes within 10 minutes of this time.</span>
            </label>
          )}
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">What {picked[0]?.first || "they"} will get</span>
          <p className="rounded-[16px] rounded-bl-[4px] bg-[#e9f4fd] px-3.5 py-3 text-sm leading-relaxed break-words">{coordinatorText(picked[0]?.first ?? "Ama", sms || "…")}</p>
          <span className="text-xs text-warm-gray">Each person gets their own, with their first name. Curly quotes and emoji are swapped for plain letters, so they don&apos;t cost extra.</span>
        </div>
      </div>

      {/* The cost, always in view while writing. */}
      <aside aria-live="polite" className="flex flex-col gap-4 self-start rounded-[16px] bg-stone-canvas p-5 lg:sticky lg:top-20">
        <h3 className="text-[13px] font-semibold uppercase tracking-[0.06em] text-warm-gray">This message</h3>
        <dl className="flex flex-col gap-3 text-[15px]">
          <div className="flex items-baseline justify-between gap-3">
            <dt>People</dt>
            <dd className="font-semibold tabular-nums">{n(picked.length)}</dd>
          </div>
          {how !== "text" && (
            <div className="flex items-baseline justify-between gap-3">
              <dt className="flex items-center gap-1.5">
                <Bell className="h-4 w-4 text-[#0b5e0b]" strokeWidth={1.7} aria-hidden="true" /> In the app
              </dt>
              <dd className="tabular-nums">
                {n(cost.byApp)} <span className="text-warm-gray">· free</span>
              </dd>
            </div>
          )}
          <div className="flex items-baseline justify-between gap-3">
            <dt className="flex items-center gap-1.5">
              <MessageSquare className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> By text
            </dt>
            <dd className="tabular-nums">{n(cost.byText)}</dd>
          </div>
        </dl>
        <div className="flex flex-col gap-1 border-t border-stone-border pt-4">
          <span className="text-[13px] text-warm-gray">Credits it will use</span>
          <span className={cn("font-display text-[44px] leading-none tracking-[-0.03em] tabular-nums", tooMany && "text-[#b42318]")}>{n(credits)}</span>
          {balance !== null && (
            <span className={cn("text-[13px] tabular-nums", tooMany ? "font-medium text-[#b42318]" : "text-warm-gray")}>
              {tooMany ? `More than the ${n(balance)} left. Top up mNotify first.` : `${n(balance - credits)} left after, of ${n(balance)}`}
            </span>
          )}
        </div>
        <ErrorText>{error}</ErrorText>
        {confirming ? (
          <div className="cm-pop flex flex-col gap-2">
            <p className="text-[15px] leading-snug">
              {later ? `Schedule for ${whenWords} to ` : "Send to "}<strong className="font-semibold">{n(picked.length)}</strong> {picked.length === 1 ? "person" : "people"} for <strong className="font-semibold">{n(credits)}</strong> {credits === 1 ? "credit" : "credits"}?
            </p>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirming(false)} className="cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium">
                Back
              </button>
              <button type="button" disabled={pending} aria-busy={pending} onClick={send} className="cm-press h-12 flex-1 rounded-full bg-soot px-4 text-sm font-medium text-white disabled:opacity-60">
                <Busy pending={pending} text={later ? "Scheduling…" : "Sending…"}>{later ? "Yes, schedule" : "Yes, send"}</Busy>
              </button>
            </div>
          </div>
        ) : (
          <button type="button" disabled={!ready || tooMany} onClick={() => setConfirming(true)} className={`${primaryButtonClass} h-[52px] w-full`}>
            {later ? <CalendarClock className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> : <Send className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />} {later ? "Schedule" : "Send"}
          </button>
        )}
        <p className="text-[12px] leading-snug text-warm-gray">From the sender Commune, for {campName}. Cancelled registrations are left out.</p>
      </aside>
    </section>
  );
}
