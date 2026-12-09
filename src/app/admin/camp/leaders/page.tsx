import type { Metadata } from "next";
import Link from "next/link";
import { CommuneLogo } from "@/components/camp/brand";
import { currentLeader } from "@/lib/camp/leaders";
import CampAdminHome from "../page";
import { LeaderSignIn } from "./LeaderSignIn";

export const metadata: Metadata = { title: "Leaders" };

/**
 * commune…/leaders: fellowship and PFCC leaders sign in here, with the code
 * the camp admin gave them. Its own page and its own look (dark), so nobody
 * mixes it up with the coordinators' email and password sign-in. Signed in,
 * it's their camps (straight to their people when one camp is running).
 */
export default async function LeadersHome({ searchParams }: { searchParams: Promise<{ next?: string; add?: string }> }) {
  const { next, add } = await searchParams;
  // "Add another account": sign in with another code and keep this one on the phone.
  const signedIn = await currentLeader();
  const adding = !!signedIn && add === "1";
  if (signedIn && !adding) return <CampAdminHome />;
  // Only back to a leaders' page.
  const to = typeof next === "string" && next.startsWith("/leaders/") && !next.startsWith("//") ? next : "/leaders";
  return (
    <div className="flex min-h-dvh flex-col bg-soot px-6 py-8 text-white selection:bg-cyan-signal selection:text-ink-black sm:px-12 sm:py-10">
      <span className="flex items-center gap-2.5">
        <span className="rounded-[10px] ring-1 ring-white/20">
          <CommuneLogo size={32} label={null} />
        </span>
        <span className="flex flex-col leading-tight">
          <span className="text-base font-medium">commune</span>
          <span className="text-xs text-stone-muted">for leaders and the camp team</span>
        </span>
      </span>
      <main className="mx-auto flex w-full max-w-[400px] flex-1 flex-col justify-center gap-6 py-10">
        {adding ? (
          <>
            <h1 className="cm-rise font-display text-[40px] font-normal leading-[1.1] tracking-[-0.022em]">
              Add another <span className="text-cyan-signal">account</span>
            </h1>
            <p className="-mt-2 text-[15px] leading-relaxed text-stone-muted">
              Type the other code, for example your fellowship&apos;s or the medical team&apos;s. You&apos;ll be able to switch between them from the top right.
            </p>
          </>
        ) : (
          <h1 className="cm-rise font-display text-[40px] font-normal leading-[1.1] tracking-[-0.022em]">
            Your <span className="text-cyan-signal">people</span>, at a glance
          </h1>
        )}
        <LeaderSignIn next={to} />
        {adding && (
          <Link prefetch={false} href="/leaders" className="text-center text-[15px] text-white underline decoration-white/40 underline-offset-[3px]">
            Cancel
          </Link>
        )}
      </main>
      <p className="text-center text-[13px] text-stone-muted">
        Coordinator?{" "}
        <Link prefetch={false} href="/admin/camp/sign-in" className="text-white underline decoration-white/40 underline-offset-[3px]">
          Sign in with your email
        </Link>
      </p>
    </div>
  );
}
