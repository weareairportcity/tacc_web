"use client";

import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { useToast } from "@/components/camp/toast";
import { setReportingAction } from "../../actions";

/** Turns "Report a problem" on or off for everyone at this camp. */
export function ReportingSwitch({ campId, open, startsOn }: { campId: string; open: boolean; startsOn: string | null }) {
  const toast = useToast();
  const [on, setOn] = useState(open);
  const [pending, start] = useOneAtATime();

  const flip = (next: boolean) => {
    setOn(next);
    start(async () => {
      const r = await setReportingAction(campId, next);
      if (!r.ok) {
        setOn(!next);
        return toast(r.error, { tone: "error" });
      }
      toast(next ? "People can report problems now" : "Reporting is off");
    });
  };

  return (
    <label className="flex min-h-14 cursor-pointer items-center gap-3 rounded-[14px] border border-stone-border bg-white px-4 py-3">
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="text-[15px] font-medium">Report a problem is {on ? "on" : "off"}</span>
        <span className="text-[13px] leading-snug text-warm-gray">
          {on ? "Everyone registered can send a report from their page." : startsOn ? `Opens by itself on ${startsOn}.` : "Nobody can send a report until you turn it on."}
        </span>
      </span>
      <input type="checkbox" role="switch" checked={on} disabled={pending} onChange={(e) => flip(e.target.checked)} className="peer sr-only" />
      <span
        aria-hidden="true"
        className="relative h-8 w-[52px] flex-none rounded-full bg-stone-muted transition-colors after:absolute after:left-1 after:top-1 after:h-6 after:w-6 after:rounded-full after:bg-white after:transition-transform peer-checked:bg-soot peer-checked:after:translate-x-5 peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-cyan-edge peer-disabled:opacity-60 motion-reduce:transition-none motion-reduce:after:transition-none"
      />
    </label>
  );
}
