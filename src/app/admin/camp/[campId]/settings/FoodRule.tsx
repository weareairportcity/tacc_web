"use client";

import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { useToast } from "@/components/camp/toast";
import { setCoordinatorFoodAction } from "../../actions";

/** Whether coordinators' scanners show the Food tab. The food team and leaders scan food either way. */
export function FoodRule({ campId, on: initial }: { campId: string; on: boolean }) {
  const toast = useToast();
  const [on, setOn] = useState(initial);
  const [pending, start] = useOneAtATime();
  const flip = (next: boolean) => {
    setOn(next);
    start(async () => {
      const r = await setCoordinatorFoodAction(campId, next);
      if (!r.ok) {
        setOn(!next);
        return toast(r.error, { tone: "error" });
      }
      toast(next ? "Coordinators can scan for food" : "Food tab hidden for coordinators");
    });
  };
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={on} disabled={pending} onChange={(e) => flip(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-soot" />
      <span className="flex flex-col gap-1">
        <span className="text-[15px] font-medium">Coordinators scan for food</span>
        <span className="text-[13px] leading-snug text-warm-gray">
          Off: coordinators&apos; scanners show Check-in only, with no Food tab. The food team and group leaders still scan for food.
        </span>
      </span>
    </label>
  );
}
