"use client";

import { Busy } from "@/components/camp/brand";
import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { ArrowLeft, Bell, Check, ChevronRight, Plane, Trash2, UserRound, Users, HeartPulse, type LucideIcon } from "lucide-react";
import { SHIRT_SIZES, type Gender, type ProfileInput } from "@/lib/camp/types";
import { ErrorText, Field, inputClass, primaryButtonClass, titleClass, secondaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { ArrivalFields } from "@/components/camp/ArrivalFields";
import type { ArrivalInput } from "@/lib/camp/arrival";
import { changeMyFellowshipAction, changeMyGenderAction, updateMyArrivalAction, updateMyDetailsAction } from "../../actions";
import { DeleteMe } from "../DeleteMe";

const fieldset = "m-0 flex flex-col gap-4 rounded-2xl border border-stone-border bg-white p-5 shadow-seline-card";

/** A section's title with one plain sentence on what it's for. */
const Legend = ({ title, sub }: { title: string; sub: string }) => (
  <legend className="float-left mb-1 flex w-full flex-col gap-1">
    <span className={titleClass}>{title}</span>
    <span className="text-sm font-normal leading-relaxed text-warm-gray">{sub}</span>
  </legend>
);

type FellowshipState = { now: string; groups: { pfcc: string; names: string[] }[] };

type GenderState = { now: Gender; inGroup: boolean; room: string | null; canChange: boolean };

export function DetailsForm({
  slug,
  phone,
  initial,
  cancelled,
  gender,
  fellowship,
  arrival,
  healthAgreed,
  shirtsOn = true,
  required = false,
  paid = 0,
  notifications,
}: {
  /** The notification settings (server-rendered), shown under "Notifications". */
  notifications?: React.ReactNode;
  /** What they've paid, for the refund line when removing themselves. */
  paid?: number;
  slug: string;
  /** Off: hide the size question. The pass QR still works for handing shirts out. */
  shirtsOn?: boolean;
  phone: string;
  initial: ProfileInput;
  cancelled: boolean;
  gender: GenderState;
  fellowship: FellowshipState;
  arrival: { days: { date: string; name: string }[]; now: ArrivalInput };
  /** They already ticked the health agreement; it isn't asked again. */
  healthAgreed: boolean;
  /** Emergency contact and a health answer are required for this camp. */
  required?: boolean;
}) {
  const [v, setV] = useState(initial);
  const [none, setNone] = useState(!!initial.health_none && !initial.health_notes);
  const [showHealth, setShowHealth] = useState(required || !!initial.health_notes || !!initial.health_none);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, start] = useOneAtATime();
  // The page is a short menu; each group opens on its own, so nothing is a long scroll.
  const [view, setViewRaw] = useState<View | null>(null);
  const setView = (next: View | null) => {
    setViewRaw(next);
    window.scrollTo({ top: 0 });
  };
  const fail = (message: string, where: View) => {
    setView(where);
    setError(message);
  };
  const set = (k: keyof ProfileInput) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => {
    setSaved(false);
    setV({ ...v, [k]: e.target.value });
  };

  if (view === null) {
    const person = v.full_name.trim() || "Add your name";
    const rows: { title: string; rows: MenuRow[] }[] = [
      {
        title: "About you",
        rows: [
          { view: "about", icon: UserRound, label: "Name, email and shirt", sub: shirtsOn && v.shirt_size ? `${person} · ${v.shirt_size}` : person },
          { view: "emergency", icon: Users, label: "Emergency contact", sub: v.emergency_name ? `${v.emergency_name}` : "Add who we should call", todo: !v.emergency_name },
          { view: "health", icon: HeartPulse, label: "Your health", sub: none ? "No health conditions" : v.health_notes ? "Health noted" : required ? "Tell us about your health" : "Nothing added", todo: required && !none && !v.health_notes },
        ],
      },
      ...(cancelled
        ? []
        : [
            {
              title: "At camp",
              rows: [
                { view: "arrival", icon: Plane, label: "Getting to camp", sub: arrival.now.arrival_day ? "Arrival added" : "When and how you're coming", todo: !arrival.now.arrival_day },
                { view: "placement", icon: Users, label: "Fellowship and gender", sub: `${fellowship.now} · ${gender.now}` },
              ] as MenuRow[],
            },
          ]),
      {
        title: "App",
        rows: [{ view: "notifications", icon: Bell, label: "Notifications", sub: "What Commune tells you, and how" }],
      },
      { title: "Account", rows: [{ view: "delete", icon: Trash2, label: "Delete my details", sub: cancelled ? "Remove everything about you" : "Cancels your place and removes you" }] },
    ];
    return (
      <div className="flex flex-col gap-6">
        {rows.map((g) => (
          <section key={g.title} aria-label={g.title} className="flex flex-col gap-2">
            <h2 className="px-1 text-[13px] font-medium tracking-wide text-warm-gray uppercase">{g.title}</h2>
            <ul className="overflow-hidden rounded-2xl border border-stone-border bg-white shadow-seline-card">
              {g.rows.map((r) => (
                <li key={r.label} className="border-b border-stone-border last:border-b-0">
                  <button type="button" onClick={() => setView(r.view)} className="cm-press flex min-h-[68px] w-full items-center gap-3.5 px-4 py-3 text-left">
                    <span className="flex h-10 w-10 flex-none items-center justify-center rounded-full bg-stone-rail">
                      <r.icon className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
                    </span>
                    <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                      <span className="text-[15px] font-medium">{r.label}</span>
                      <span className="flex items-center gap-1.5 text-[13px] text-warm-gray">
                        {r.todo && <span className="h-[7px] w-[7px] flex-none rounded-full bg-cyan-signal" aria-hidden="true" />}
                        <span className={cn("truncate", r.todo && "font-medium text-ink-black")}>{r.sub}</span>
                      </span>
                    </span>
                    <ChevronRight className="h-4 w-4 flex-none text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <button type="button" onClick={() => setView(null)} className="cm-press -ml-1 mb-1 inline-flex min-h-11 items-center gap-2 self-start text-[15px] text-ink-black">
        <ArrowLeft className="h-[18px] w-[18px]" strokeWidth={1.7} aria-hidden="true" />
        All your details
      </button>
      <form
        noValidate={required}
        hidden={view !== "about" && view !== "emergency" && view !== "health"}
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          if (required) {
            if (!v.emergency_name.trim()) return fail("Enter who we should call in an emergency, and how they're related to you.", "emergency");
            if (!v.emergency_phone.trim()) return fail("Enter the emergency contact's phone as a Ghana number, e.g. 024 555 0101.", "emergency");
            if (!none && !v.health_notes.trim()) return fail("Tell us about your health, or tick that you have no health conditions.", "health");
            if (!none && v.health_notes.trim() && !healthAgreed && !v.health_consent) return fail("Tick that you agree to us keeping your health notes, or leave them empty.", "health");
          }
          start(async () => {
            setError("");
            const r = await updateMyDetailsAction(slug, { ...v, health_notes: none ? "" : v.health_notes, health_none: none });
            if (!r.ok) return setError(r.error);
            setSaved(true);
          });
        }}
      >
        <fieldset hidden={view !== "about"} className={fieldset}>
          <Legend title="About you" sub="So we know who you are at camp." />
          <Field label="Full name">
            <input required autoComplete="name" className={inputClass} value={v.full_name} onChange={set("full_name")} />
          </Field>
          <Field label="Phone number" hint="To change it, ask a coordinator.">
            <input readOnly aria-readonly className={`${inputClass} bg-stone-canvas text-[#57534e]`} value={/^233\d{9}$/.test(phone) ? `0${phone.slice(3)}` : phone} />
          </Field>
          <Field label="Email" hint="For your receipts.">
            <input required type="email" autoComplete="email" className={inputClass} value={v.email} onChange={set("email")} />
          </Field>
          {shirtsOn && (
            <div className="flex flex-col gap-1.5">
              <span className="text-sm font-medium" id="shirt-label">
                T-shirt size
              </span>
              <div role="radiogroup" aria-labelledby="shirt-label" className="grid grid-cols-4 gap-1.5">
                {SHIRT_SIZES.map((z) => (
                  <label
                    key={z}
                    className="cm-press flex h-11 cursor-pointer items-center justify-center rounded-full border border-stone-border bg-white text-sm font-medium has-[:checked]:border-soot has-[:checked]:bg-soot has-[:checked]:text-white has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cyan-signal"
                  >
                    <input type="radio" name="shirt" value={z} checked={v.shirt_size === z} onChange={() => { setSaved(false); setV({ ...v, shirt_size: z }); }} className="sr-only" />
                    {z}
                  </label>
                ))}
              </div>
            </div>
          )}
        </fieldset>

        <fieldset hidden={view !== "emergency"} className={cn(fieldset, required && !initial.emergency_name && "ring-2 ring-cyan-signal")}>
          <Legend title="In any case of emergency" sub="Who should we call in an emergency at camp?" />
          <Field label="Their name" hint="And how they're related to you, e.g. Kofi Tetteh, father.">
            <input required={required} className={inputClass} value={v.emergency_name} onChange={set("emergency_name")} />
          </Field>
          <Field label="Their phone">
            <input required={required} type="tel" inputMode="tel" className={inputClass} value={v.emergency_phone} onChange={set("emergency_phone")} placeholder="024 555 0101" />
          </Field>
        </fieldset>

        {showHealth ? (
          <fieldset hidden={view !== "health"} className={fieldset}>
            <Legend title="Your health" sub={required ? "Only coordinators see this. Tick below if there's nothing." : "Only coordinators see this. Leave it empty if there's nothing."} />
            <label className={cn("flex cursor-pointer items-start gap-3 rounded-[12px] border p-3.5", none ? "border-soot bg-stone-canvas" : "border-stone-border")}>
              <input
                type="checkbox"
                className="mt-0.5 h-5 w-5 flex-none accent-soot"
                checked={none}
                onChange={(e) => {
                  setSaved(false);
                  setNone(e.target.checked);
                  if (e.target.checked) setV({ ...v, health_notes: "" });
                }}
              />
              <span className="text-[15px] leading-relaxed">I have no health conditions</span>
            </label>
            {!none && (
              <Field label="Allergies, medicine or anything we should know">
                <textarea
                  rows={3}
                  required={required}
                  autoFocus={!initial.health_notes && !required}
                  className={`${inputClass} h-auto py-2.5 leading-relaxed`}
                  value={v.health_notes}
                  onChange={(e) => {
                    setSaved(false);
                    setV({ ...v, health_notes: e.target.value });
                    if (e.target.value.trim()) setNone(false);
                  }}
                />
              </Field>
            )}
            {!healthAgreed && v.health_notes.trim() && !none && (
              <label className="cm-rise flex cursor-pointer items-start gap-3 text-[15px] leading-relaxed">
                <input
                  required
                  type="checkbox"
                  className="mt-1 h-5 w-5 flex-none accent-soot"
                  checked={v.health_consent === true}
                  onChange={(e) => setV({ ...v, health_consent: e.target.checked })}
                />
                I agree to the church keeping this so coordinators can look after me at camp. I can remove it any time.
              </label>
            )}
          </fieldset>
        ) : (
          // Most people have nothing to add: the box stays out of the way until asked for.
          <button type="button" hidden={view !== "health"} onClick={() => setShowHealth(true)} className={`${secondaryButtonClass} h-12 w-full text-[15px]`}>
            Add allergies, medicine or a health need
          </button>
        )}

        <ErrorText>{error}</ErrorText>
        <button type="submit" disabled={pending} aria-busy={pending} className={`${primaryButtonClass} h-[52px] w-full`}>
          <Busy pending={pending} text="Saving…">Save my details</Busy>
        </button>
        {saved && (
          <p role="status" className="cm-rise flex items-center justify-center gap-2 text-sm">
            <Check className="h-4 w-4 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> Saved
          </p>
        )}
      </form>

      {view === "arrival" && !cancelled && (
        <Panel>
          <ArrivalSection slug={slug} days={arrival.days} now={arrival.now} />
        </Panel>
      )}
      {view === "placement" && !cancelled && (
        <div className="flex flex-col gap-4">
          <Panel>
            <FellowshipSection slug={slug} fellowship={fellowship} />
          </Panel>
          <Panel>
            <GenderSection slug={slug} gender={gender} />
          </Panel>
        </div>
      )}
      {view === "notifications" && notifications}
      {view === "delete" && (
        <Panel>
          <section className="flex flex-col gap-3">
            <h2 className="text-[15px] font-semibold">Delete my details</h2>
            <p className="text-sm text-warm-gray">{cancelled ? "Removes everything about you from Commune." : "This cancels your place at camp and removes everything about you."}</p>
            <DeleteMe slug={slug} cancelled={cancelled} paid={paid} />
          </section>
        </Panel>
      )}
    </div>
  );
}

type View = "about" | "emergency" | "health" | "arrival" | "placement" | "notifications" | "delete";
type MenuRow = { view: View; icon: LucideIcon; label: string; sub: string; todo?: boolean };

/** One group's page: a card around its sections. */
function Panel({ children }: { children: React.ReactNode }) {
  return <div className="rounded-2xl border border-stone-border bg-white p-5 shadow-seline-card [&_section]:mt-0! [&_section]:border-t-0! [&_section]:pt-0!">{children}</div>;
}

/** Gender, with what changing it means for their room and group. Saved on its own, after a confirm. */
function GenderSection({ slug, gender }: { slug: string; gender: GenderState }) {
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, start] = useOneAtATime();
  const to: Gender = gender.now === "male" ? "female" : "male";
  const leaves = [gender.inGroup && "your roommate group", gender.room && `room ${gender.room}`].filter(Boolean);

  return (
    <section className="mt-4 flex flex-col gap-3 border-t border-stone-border pt-5">
      <h2 className="text-[15px] font-semibold">Gender</h2>
      <p className="text-sm text-warm-gray">
        You&apos;re down as <span className="font-medium text-soot">{gender.now}</span>.
        {gender.canChange ? " Rooms are for men or women, so this decides your room." : " Rooms are being finalised. To change this, ask a coordinator."}
      </p>
      {done && (
        <p role="status" className="cm-rise flex items-center gap-2 text-sm">
          <Check className="h-4 w-4 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> Changed. A coordinator will give you a room.
        </p>
      )}
      {gender.canChange &&
        (confirm ? (
          <div role="alertdialog" aria-label="Confirm" className="cm-pop flex flex-col gap-3 rounded-[12px] border-2 border-soot p-4">
            <p className="text-[15px] font-semibold">Change to {to}?</p>
            <p className="text-sm">
              {leaves.length ? `You'll leave ${leaves.join(" and ")}. ` : ""}A coordinator will give you a {to === "male" ? "men's" : "women's"} room.
            </p>
            <ErrorText>{error}</ErrorText>
            <div className="flex gap-2">
              <button type="button" onClick={() => setConfirm(false)} className="cm-press h-11 rounded-full border border-stone-border bg-white px-4 text-sm font-medium">
                Keep {gender.now}
              </button>
              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  start(async () => {
                    setError("");
                    const r = await changeMyGenderAction(slug, to);
                    if (!r.ok) return setError(r.error);
                    setConfirm(false);
                    setDone(true);
                  })
                }
                className="cm-press h-11 flex-1 rounded-full bg-soot px-4 text-sm font-medium text-white"
              >
                <Busy pending={pending} text="Changing…">{`Yes, change to ${to}`}</Busy>
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => {
              setDone(false);
              setConfirm(true);
            }}
            className="cm-press inline-flex h-12 items-center gap-2 self-start rounded-full border border-stone-border bg-white px-5 text-sm font-medium"
          >
            Change to {to}
          </button>
        ))}
    </section>
  );
}

/** Fellowship, saved on its own after a confirm. Their leaders and the church's lists follow straight away. */
function FellowshipSection({ slug, fellowship }: { slug: string; fellowship: FellowshipState }) {
  const [now, setNow] = useState(fellowship.now);
  const [pick, setPick] = useState(fellowship.now);
  const [confirm, setConfirm] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  const [pending, start] = useOneAtATime();

  return (
    <section className="mt-4 flex flex-col gap-3 border-t border-stone-border pt-5">
      <h2 className="text-[15px] font-semibold">Fellowship</h2>
      <p className="text-sm text-warm-gray">
        You&apos;re in <span className="font-medium text-soot">{now}</span>. Your leaders and the camp lists follow your fellowship, so changing it moves you to the new leaders.
      </p>
      {done && (
        <p role="status" className="cm-rise flex items-center gap-2 text-sm">
          <Check className="h-4 w-4 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> Changed. You&apos;re now in {now}.
        </p>
      )}
      {confirm ? (
        <div role="alertdialog" aria-label="Confirm" className="cm-pop flex flex-col gap-3 rounded-[12px] border-2 border-soot p-4">
          <p className="text-[15px] font-semibold">Move to {pick}?</p>
          <p className="text-sm">The leaders of {now} and {pick} will be told.</p>
          <ErrorText>{error}</ErrorText>
          <div className="flex gap-2">
            <button type="button" onClick={() => setConfirm(false)} className="cm-press h-11 rounded-full border border-stone-border bg-white px-4 text-sm font-medium">
              Stay in {now}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() =>
                start(async () => {
                  setError("");
                  const r = await changeMyFellowshipAction(slug, pick);
                  if (!r.ok) return setError(r.error);
                  setNow(pick);
                  setConfirm(false);
                  setDone(true);
                })
              }
              className="cm-press h-11 flex-1 rounded-full bg-soot px-4 text-sm font-medium text-white"
            >
              <Busy pending={pending} text="Changing…">{`Yes, move to ${pick}`}</Busy>
            </button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-3">
          <Field label="Choose your fellowship">
            <select
              className={inputClass}
              value={pick}
              onChange={(e) => {
                setPick(e.target.value);
                setDone(false);
              }}
            >
              {fellowship.groups.map((g) => (
                <optgroup key={g.pfcc} label={g.pfcc}>
                  {g.names.map((name) => (
                    <option key={name} value={name}>
                      {name}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </Field>
          <button
            type="button"
            disabled={pick === now}
            onClick={() => {
              setError("");
              setConfirm(true);
            }}
            className="cm-press inline-flex h-12 items-center gap-2 self-start rounded-full border border-stone-border bg-white px-5 text-sm font-medium disabled:opacity-50"
          >
            Change fellowship
          </button>
        </div>
      )}
    </section>
  );
}

/** When and how they get to camp, saved on its own. Editable any time. */
function ArrivalSection({ slug, days, now }: { slug: string; days: { date: string; name: string }[]; now: ArrivalInput }) {
  const [v, setV] = useState(now);
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const [pending, start] = useOneAtATime();
  return (
    <section className="mt-4 flex flex-col gap-3 border-t border-stone-border pt-5">
      <h2 className="text-[15px] font-semibold">Getting to camp</h2>
      <p className="text-sm text-warm-gray">When you&apos;ll arrive and how you&apos;re coming. You can change this any time.</p>
      <ArrivalFields
        days={days}
        value={v}
        onChange={(a) => {
          setV(a);
          setSaved(false);
        }}
      />
      <ErrorText>{error}</ErrorText>
      <button
        type="button"
        disabled={pending || !v.arrival_day || !v.arrival_time || !v.transport}
        onClick={() =>
          start(async () => {
            setError("");
            const r = await updateMyArrivalAction(slug, v);
            if (!r.ok) return setError(r.error);
            setSaved(true);
          })
        }
        className="cm-press inline-flex h-12 items-center gap-2 self-start rounded-full border border-stone-border bg-white px-5 text-sm font-medium disabled:opacity-50"
      >
        <Busy pending={pending} text="Saving…">Save arrival</Busy>
      </button>
      {saved && (
        <p role="status" className="cm-rise flex items-center gap-2 text-sm">
          <Check className="h-4 w-4 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> Saved
        </p>
      )}
    </section>
  );
}
