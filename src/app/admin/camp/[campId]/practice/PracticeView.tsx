import Link from "next/link";
import { ArrowLeft, ArrowRight, ScanLine } from "lucide-react";
import { passQrPng } from "@/lib/camp/pass";
import { practiceDistributors, practicePasses } from "@/lib/camp/practice";
import type { Camp } from "@/lib/camp/types";
import { headlineClass, secondaryButtonClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";

/** The screen itself; page.tsx decides who may see it. */
export async function PracticeView({ camp, query }: { camp: Camp; query: { who?: string; pass?: string } }) {
  const distributors = await practiceDistributors(camp);
  const who = distributors.find((d) => d.id === query.who) ?? distributors[0];
  const passes = who ? await practicePasses(camp, who) : [];
  const at = Math.max(0, passes.findIndex((p) => p.key === query.pass));
  const current = passes[at];
  const qr = current?.person ? await passQrPng(camp.id, current.person.id, 640) : null;
  const to = (distributor: string, pass?: string) => `?who=${distributor}${pass ? `&pass=${pass}` : ""}`;

  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-col gap-2">
        <h1 className={`${headlineClass} text-[34px] md:text-[40px]`}>
          Practice <span className="text-cyan-edge">passes</span>
        </h1>
        <p className="max-w-[60ch] text-sm leading-relaxed text-warm-gray">
          Pick who is practising. They sign in with their practice code, tap Scan, and point their phone at the code on your screen.
        </p>
      </header>

      {!who ? (
        <p className="rounded-[10px] border border-dashed border-stone-muted bg-white p-8 text-center text-sm text-warm-gray">
          No key distributor codes for this camp yet. Make them in Staff, under Key distributors.
        </p>
      ) : (
        <>
          <nav aria-label="Who is practising" className="flex flex-wrap gap-2">
            {distributors.map((d) => (
              <Link prefetch={false}
                key={d.id}
                href={to(d.id)}
                scroll={false}
                aria-current={d.id === who.id ? "page" : undefined}
                className={cn(
                  "cm-press flex min-h-11 items-center rounded-full border px-4 text-sm font-medium transition-colors",
                  d.id === who.id ? "border-soot bg-soot text-white" : "border-stone-border bg-white hover:bg-stone-rail",
                )}
              >
                {d.name.replace(/ \(practice\)$/, "")}
              </Link>
            ))}
          </nav>

          {/* Side by side only when the pass keeps a scannable width; otherwise the pass comes first, then the list. */}
          <div className="flex flex-wrap-reverse items-end justify-end gap-6">
            <section aria-label="What to try" className="flex min-w-[240px] flex-1 flex-col gap-2">
              <p className="text-sm text-warm-gray">
                {who.room_type_name}
                {who.gender ? ` · ${who.gender === "male" ? "men's" : "women's"} rooms` : ""}
              </p>
              <ol className="overflow-hidden rounded-[10px] border border-stone-border bg-white">
                {passes.map((p, i) => (
                  <li key={p.key} className="border-b border-stone-border last:border-b-0">
                    <Link prefetch={false}
                      href={to(who.id, p.key)}
                      scroll={false}
                      aria-current={i === at ? "step" : undefined}
                      className={cn("cm-press flex min-h-14 flex-col justify-center gap-0.5 px-4 py-2.5", i === at ? "bg-stone-rail" : "hover:bg-stone-canvas")}
                    >
                      <span className="text-sm font-medium">{p.title}</span>
                      <span className="text-[13px] text-warm-gray">{p.person?.full_name ?? "Everyone used up"}</span>
                    </Link>
                  </li>
                ))}
              </ol>
            </section>

            {current && (
              <section aria-live="polite" className="order-1 flex flex-col items-center gap-5 rounded-2xl border border-stone-border bg-white p-6 text-center shadow-[0_12px_45px_rgba(17,12,46,0.12)] min-w-[min(100%,360px)] flex-[2]">
                <div className="flex flex-col gap-1">
                  <h2 className="font-display text-2xl font-normal tracking-[-0.017em]">{current.person?.full_name ?? current.title}</h2>
                  <p className="text-sm text-warm-gray">{current.person?.room ? `Room ${current.person.room}` : current.person ? "No room yet" : ""}</p>
                </div>
                {qr ? (
                  // eslint-disable-next-line @next/next/no-img-element -- a data: URL, nothing to optimise
                  <img src={qr} alt={`Practice pass for ${current.person!.full_name}`} width={300} height={300} style={{ width: 300, maxWidth: "100%", height: "auto" }} />
                ) : (
                  <p className="max-w-[36ch] py-10 text-sm leading-relaxed text-warm-gray">
                    Everyone who fits this one has been used. To practise it again, undo a check-in or use Reset the check-in test.
                  </p>
                )}
                {qr && (
                  <p className="flex max-w-[44ch] items-start gap-2.5 text-left text-[15px] leading-relaxed">
                    <ScanLine className="mt-0.5 h-5 w-5 flex-none text-cyan-edge" strokeWidth={1.6} aria-hidden="true" />
                    <span>
                      <span className="font-medium">Their phone should show: </span>
                      {current.expect}
                    </span>
                  </p>
                )}
                <div className="flex w-full items-center justify-between gap-3 border-t border-stone-border pt-4">
                  {at > 0 ? (
                    <Link prefetch={false} href={to(who.id, passes[at - 1].key)} scroll={false} className={`${secondaryButtonClass} h-11`}>
                      <ArrowLeft className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" /> Back
                    </Link>
                  ) : (
                    <span />
                  )}
                  <span className="text-[13px] tabular-nums text-warm-gray">
                    {at + 1} of {passes.length}
                  </span>
                  {at < passes.length - 1 ? (
                    <Link prefetch={false} href={to(who.id, passes[at + 1].key)} scroll={false} className={`${secondaryButtonClass} h-11`}>
                      Next pass <ArrowRight className="h-4 w-4" strokeWidth={1.7} aria-hidden="true" />
                    </Link>
                  ) : (
                    <span />
                  )}
                </div>
              </section>
            )}
          </div>
        </>
      )}
    </div>
  );
}
