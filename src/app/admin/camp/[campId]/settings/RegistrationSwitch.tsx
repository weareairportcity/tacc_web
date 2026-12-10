"use client";

import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { useToast } from "@/components/camp/toast";
import { setRegistrationOpenAction } from "../../actions";

/** Open or close registration now, whatever the dates say. */
export function RegistrationSwitch({ campId, open: initial, draft }: { campId: string; open: boolean; draft: boolean }) {
  const toast = useToast();
  const [open, setOpen] = useState(initial);
  const [pending, start] = useOneAtATime();

  const flip = (next: boolean) => {
    setOpen(next);
    start(async () => {
      const r = await setRegistrationOpenAction(campId, next);
      if (!r.ok) {
        setOpen(!next);
        return toast(r.error, { tone: "error" });
      }
      toast(next ? "Registration is open" : "Registration is closed");
    });
  };

  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" role="switch" checked={open} disabled={pending || draft} onChange={(e) => flip(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-soot" />
      <span className="flex flex-col gap-1">
        <span className="text-[15px] font-medium">{open ? "Registration is open" : "Registration is closed"}</span>
        <span className="text-[13px] leading-snug text-warm-gray">
          {draft
            ? "This camp is a draft. Make it live above first."
            : "Tick to let new people register, untick to stop them. This overrides the registration dates until you change it. People already registered can still sign in and pay."}
        </span>
      </span>
    </label>
  );
}
