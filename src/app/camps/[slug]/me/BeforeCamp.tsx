import { BedDouble, Check, ChevronDown, Lock } from "lucide-react";
import { titleClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { ReadyBadge } from "./ReadyBadge";

export type Item = { done: boolean; title: string; sub: string; action?: React.ReactNode };
type Reveal = { slug: string; shown: boolean; on: string; room: { label: string; with: string[]; type: string } | null };

/**
 * What the attendee does before camp: four steps, counted honestly (the room
 * isn't one of them: a coordinator gives it). Finished steps shrink to a line,
 * the next one carries its button. When all four are done the card becomes
 * "You're all set", and the room sits below as a reveal that's coming.
 */
export function BeforeCamp({ items, reveal }: { items: Item[]; reveal: Reveal }) {
  const now = items.findIndex((i) => !i.done);
  const done = items.filter((i) => i.done).length;
  const ready = now === -1;
  const bar = (
    <div aria-hidden="true" className="flex gap-1.5">
      {items.map((item, i) => (
        <span key={item.title} className="h-1.5 flex-1 overflow-hidden rounded-full bg-stone-border">
          <span
            className={cn("cm-grow block h-full rounded-full", item.done ? "bg-soot" : i === now ? "w-1/3 bg-cyan-signal" : "w-0")}
            style={{ animationDelay: `${200 + i * 90}ms` }}
          />
        </span>
      ))}
    </div>
  );
  const room = reveal.shown && reveal.room ? (
    <li className="flex items-start gap-3.5 border-t border-stone-border pt-4">
      <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-soot">
        <BedDouble className="h-[15px] w-[15px] text-white" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] font-medium">Room {reveal.room.label}</span>
        <span className="text-[13px] leading-normal text-warm-gray">{reveal.room.with.length ? `With ${reveal.room.with.join(", ")}.` : `${reveal.room.type}.`}</span>
      </span>
    </li>
  ) : (
    <li className="flex items-start gap-3.5 border-t border-stone-border pt-4">
      <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full border border-dashed border-stone-muted">
        <Lock className="h-3.5 w-3.5 text-warm-gray" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="flex flex-col gap-0.5">
        <span className="text-[15px] font-medium">Your room</span>
        <span className="text-[13px] leading-normal text-warm-gray">
          {reveal.shown ? "We're finalising it. You'll be told the moment it's ready." : `We'll show it here on ${reveal.on}, the night before camp.`}
        </span>
      </span>
    </li>
  );

  if (ready)
    return (
      <section aria-labelledby="before-camp" className="cm-rise flex flex-col gap-4 rounded-2xl border border-stone-border bg-white p-5 shadow-seline-card" style={{ animationDelay: "120ms" }}>
        <div className="flex items-center gap-3.5">
          <ReadyBadge slug={reveal.slug} />
          <div className="flex flex-col gap-0.5">
            <h2 id="before-camp" className={titleClass}>
              You&apos;re all set
            </h2>
            <p className="text-sm text-warm-gray">Everything&apos;s done. Nothing more to do before camp.</p>
          </div>
        </div>
        {bar}
        <details className="group">
          <summary className="cm-press flex min-h-11 cursor-pointer list-none items-center justify-between text-sm text-warm-gray [&::-webkit-details-marker]:hidden">
            What you&apos;ve done
            <ChevronDown className="h-4 w-4 transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" strokeWidth={1.7} aria-hidden="true" />
          </summary>
          <ul className="flex flex-col gap-3 pt-1 pb-1">
            {items.map((item) => (
              <li key={item.title} className="flex items-start gap-3">
                <Check className="mt-0.5 h-4 w-4 flex-none text-st-paid" strokeWidth={2.4} aria-hidden="true" />
                <span className="flex flex-col">
                  <span className="text-[15px]">{item.title}</span>
                  <span className="text-[13px] leading-normal text-warm-gray">{item.sub}</span>
                </span>
              </li>
            ))}
          </ul>
        </details>
        <ul>{room}</ul>
      </section>
    );

  return (
    <section aria-labelledby="before-camp" className="cm-rise flex flex-col gap-4 rounded-2xl border border-stone-border bg-white p-5 shadow-seline-card" style={{ animationDelay: "120ms" }}>
      <h2 id="before-camp" className={`${titleClass} flex items-baseline justify-between`}>
        Before camp
        <span className="font-sans text-[13px] text-warm-gray">
          {done} of {items.length} done
        </span>
      </h2>
      {bar}
      <ol className="flex flex-col gap-3">
        {items.map((item, i) => {
          const state = item.done ? "done" : i === now ? "now" : "later";
          return (
            <li key={item.title} aria-current={state === "now" ? "step" : undefined} className="flex items-start gap-3.5">
              {state === "done" ? (
                <span className="flex h-7 w-7 flex-none items-center justify-center rounded-full bg-soot">
                  <Check className="h-[15px] w-[15px] text-white" strokeWidth={2.6} aria-label="Done" />
                </span>
              ) : state === "now" ? (
                <span className="cm-pulse flex h-7 w-7 flex-none items-center justify-center rounded-full border-2 border-cyan-signal bg-white">
                  <span className="h-2.5 w-2.5 rounded-full bg-cyan-signal" />
                </span>
              ) : (
                <span className="h-7 w-7 flex-none rounded-full border border-stone-muted bg-white" />
              )}
              <span className="flex flex-1 flex-col gap-[3px] pt-[3px]">
                <span className={cn("text-[15px]", state === "now" ? "font-semibold" : "font-medium", state === "later" && "text-warm-gray")}>{item.title}</span>
                {state !== "done" && <span className="text-[13px] leading-normal text-warm-gray">{item.sub}</span>}
                {state === "now" && item.action && <span className="mt-2.5">{item.action}</span>}
              </span>
            </li>
          );
        })}
        {room}
      </ol>
    </section>
  );
}

