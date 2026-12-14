import Link from "next/link";
import { Check, ChevronRight, MessageSquareHeart } from "lucide-react";
import { CampBanner, CampLogo } from "@/components/camp/photos";
import { formatDate, headlineClass, primaryButtonClass, secondaryButtonClass } from "@/components/camp/ui";
import type { Camp } from "@/lib/camp/types";

/**
 * What everyone sees once a camp is closed: feedback first (the big button),
 * then "See details" to look at what was there while it was open.
 */
export function ClosedScreen({ camp, firstName, answered, details, feedback }: { camp: Camp; firstName?: string; answered: boolean; details: string; feedback: string | null }) {
  return (
    <div className="flex flex-col gap-6 pt-2">
      <section className="cm-rise flex flex-col overflow-hidden rounded-2xl bg-white shadow-seline-hero">
        <CampBanner camp={camp} className="h-40" />
        <div className="flex flex-col gap-3 p-5 sm:p-6">
          <p className="flex items-center gap-2 text-sm text-warm-gray">
            <CampLogo camp={camp} size={24} />
            <span className="min-w-0 truncate">{firstName ? `Hi ${firstName}` : camp.name}</span>
          </p>
          <h1 className={headlineClass}>
            Camp is <span className="text-cyan-edge">closed</span>
          </h1>
          <p className="text-[15px] leading-relaxed text-warm-gray">
            {camp.name} ended on {formatDate(camp.ends_on)}. Thank you for being part of it.
          </p>
        </div>
      </section>

      <div className="cm-rise flex flex-col gap-3" style={{ animationDelay: "80ms" }}>
        {answered ? (
          <p role="status" data-feedback-done className="flex items-center gap-2.5 rounded-2xl border border-stone-border bg-white p-5 text-[15px]">
            <Check className="h-5 w-5 flex-none text-st-paid" strokeWidth={2.4} aria-hidden="true" /> We have your feedback. Thank you.
          </p>
        ) : (
          feedback && (
            <>
              <Link prefetch={false} href={feedback} className={`${primaryButtonClass} h-auto min-h-[88px] w-full gap-3 px-6 py-4 text-left text-[19px] leading-snug`}>
                <MessageSquareHeart className="h-7 w-7 flex-none" strokeWidth={1.6} aria-hidden="true" />
                <span className="flex-1">Give feedback on Commune and camp</span>
              </Link>
              <p className="text-center text-[13px] text-warm-gray">Two minutes. Your answers are saved without your name.</p>
            </>
          )
        )}
        <Link prefetch={false} href={details} className={`${secondaryButtonClass} h-12 w-full gap-1.5 text-[15px]`}>
          See details <ChevronRight className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
        </Link>
      </div>
    </div>
  );
}
