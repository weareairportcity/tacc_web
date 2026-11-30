"use client";

import { useState } from "react";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { ErrorText } from "@/components/camp/ui";
import type { PaymentProvider } from "@/lib/camp/payment-switch";
import { cn } from "@/lib/utils";
import { setPaymentProviderAction } from "./actions";

const OPTIONS: { value: PaymentProvider; label: string; hint: string }[] = [
  { value: "off", label: "Off", hint: "Under maintenance: nobody can pay" },
  { value: "moolre", label: "Moolre", hint: "MoMo prompt to the payer's phone" },
  { value: "expresspay", label: "expressPay", hint: "Hosted page, MoMo or card" },
];

/** Who takes camp payments right now. Changes at once for everyone; payments already started still finish. */
export function PaymentSwitch({ current }: { current: PaymentProvider }) {
  const [value, setValue] = useState(current);
  const [error, setError] = useState("");
  const [pending, start] = useOneAtATime();
  return (
    <section aria-label="Payments" className="flex flex-col gap-3 rounded-2xl border border-stone-border bg-white p-4">
      <div className="flex flex-col gap-0.5">
        <h2 className="text-[15px] font-medium">Payments</h2>
        <p className="text-[13px] text-warm-gray">{OPTIONS.find((o) => o.value === value)?.hint}. Payments already started still finish.</p>
      </div>
      <div role="radiogroup" aria-label="Payment provider" className="grid grid-cols-3 gap-1 rounded-full border border-stone-border bg-stone-canvas p-1">
        {OPTIONS.map((o) => (
          <label key={o.value} className={cn("cm-press flex h-11 cursor-pointer items-center justify-center rounded-full text-sm has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-cyan-signal", value === o.value && "bg-soot text-white")}>
            <input
              type="radio"
              name="payment-provider"
              value={o.value}
              checked={value === o.value}
              disabled={pending}
              className="sr-only"
              onChange={() =>
                start(async () => {
                  setError("");
                  const before = value;
                  setValue(o.value);
                  const r = await setPaymentProviderAction(o.value);
                  if (!r.ok) {
                    setValue(before);
                    setError(r.error);
                  }
                })
              }
            />
            {o.label}
          </label>
        ))}
      </div>
      <ErrorText>{error}</ErrorText>
    </section>
  );
}
