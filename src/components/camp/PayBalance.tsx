import Link from "next/link";
import { formatCedis } from "@/lib/camp/money";
import { primaryButtonClass } from "@/components/camp/ui";

/** On /me subpages: a gentle nudge when there's still camp money to pay. */
export function PayBalance({ slug, balance, cancelled }: { slug: string; balance: number; cancelled: boolean }) {
  if (cancelled || balance <= 0) return null;
  return (
    <div className="flex flex-col gap-3 rounded-[14px] border border-cyan-edge bg-cyan-tint/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
      <p className="text-[15px] leading-relaxed">
        You still have <span className="font-medium text-ink-black">{formatCedis(balance)}</span> to pay for camp.
      </p>
      <Link prefetch={false} href={`/camps/${slug}/me#pay`} className={`${primaryButtonClass} h-10 shrink-0 px-4 text-sm`}>
        Pay {formatCedis(balance)}
      </Link>
    </div>
  );
}