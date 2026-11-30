import { Wrench } from "lucide-react";

/** Shown where someone would pay while payments are switched off for maintenance. */
export function PaymentsPaused({ className = "" }: { className?: string }) {
  return (
    <div role="status" className={`flex items-start gap-3 rounded-[14px] border border-stone-border bg-white p-4 ${className}`}>
      <Wrench className="mt-0.5 h-4 w-4 flex-none text-st-part" strokeWidth={1.8} aria-hidden="true" />
      <p className="flex flex-col gap-1 text-sm">
        <span className="font-medium">Payments are under maintenance</span>
        <span className="text-warm-gray">We&apos;re upgrading how you pay, and it will be back shortly. Your place is safe. Please check again soon.</span>
      </p>
    </div>
  );
}
