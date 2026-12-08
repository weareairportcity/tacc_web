"use client";

import { useEffect, useState } from "react";
import { RotateCcw } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { useToast } from "@/components/camp/toast";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { cn } from "@/lib/utils";
import { resetPracticeAction } from "../../actions";

/** The big button on a practice camp: tap, then tap again, and the check-in test starts over. */
export function ResetPractice({ campId }: { campId: string }) {
  const toast = useToast();
  const [sure, setSure] = useState(false);
  const [pending, start] = useOneAtATime();
  useEffect(() => {
    if (!sure) return;
    const timer = setTimeout(() => setSure(false), 5000);
    return () => clearTimeout(timer);
  }, [sure]);

  const reset = () =>
    start(async () => {
      const r = await resetPracticeAction(campId);
      if (!r.ok) {
        setSure(false);
        return toast(r.error, { tone: "error" });
      }
      // This phone's own copy of the practice list and any kept scans go too.
      try {
        for (const key of ["commune.roster", "commune.scanQueue", "commune.scanProblems", "commune.scanTell"]) localStorage.removeItem(`${key}.${campId}`);
      } catch {}
      window.location.reload();
    });

  return (
    <section aria-label="Start the practice again" className="flex flex-col gap-2">
      <button
        type="button"
        disabled={pending}
        onClick={() => (sure ? reset() : setSure(true))}
        className={cn("cm-press flex h-16 w-full items-center justify-center gap-2.5 rounded-full text-lg font-medium", sure ? "bg-[#bd2c1a] text-white" : "bg-soot text-white")}
      >
        <Busy pending={pending} text="Resetting…">
          <RotateCcw className="h-5 w-5" strokeWidth={1.9} aria-hidden="true" />
          {sure ? "Tap again to reset" : "Reset the check-in test"}
        </Busy>
      </button>
      <p className="text-center text-[13px] text-warm-gray">Practice camp only. Check-ins, beds and keys go back to the start, for everyone practising.</p>
    </section>
  );
}
