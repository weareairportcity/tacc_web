"use client";

import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { useToast } from "@/components/camp/toast";
import { setCoordinatorFoodAction } from "../../actions";

/** Food scanning on or off for everyone: coordinators, key distributors, leaders and the food team. */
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
      toast(next ? "Food scanning is on" : "Food scanning is off for everyone");
    });
  };
  return (
    <label className="flex cursor-pointer items-start gap-3">
      <input type="checkbox" checked={on} disabled={pending} onChange={(e) => flip(e.target.checked)} className="mt-0.5 h-5 w-5 flex-none accent-soot" />
      <span className="flex flex-col gap-1">
        <span className="text-[15px] font-medium">Food scanning</span>
        <span className="text-[13px] leading-snug text-warm-gray">
          Off: nobody scans for food. The Food tab is hidden for coordinators, key distributors, leaders and the food team, and any food scan is refused.
        </span>
      </span>
    </label>
  );
}
