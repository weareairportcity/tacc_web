"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { CommuneLoader } from "@/components/camp/brand";
import { headlineClass, primaryButtonClass } from "@/components/camp/ui";
import { checkLinkPaymentAction } from "../../../actions";

export function LinkPaid({ slug, token, reference, first }: { slug: string; token: string; reference: string; first: string }) {
  const [status, setStatus] = useState<"pending" | "success" | "failed">("pending");
  useEffect(() => {
    let tries = 0;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const r = await checkLinkPaymentAction(slug, token, reference);
      const s = r.ok ? r.data : "failed";
      setStatus(s);
      if (s === "pending" && ++tries < 30) timer = setTimeout(check, 4000);
    };
    check();
    return () => clearTimeout(timer);
  }, [slug, token, reference]);

  return (
    <div className="flex flex-col items-start gap-4 pt-10">
      {status === "pending" ? (
        <>
          <CommuneLoader size={56} />
          <h1 className={`${headlineClass} text-[32px]`}>Confirming your payment…</h1>
        </>
      ) : status === "success" ? (
        <h1 className={`cm-rise ${headlineClass} text-[32px]`}>
          Thank you. <span className="text-cyan-edge">{first}</span> will see it.
        </h1>
      ) : (
        <>
          <h1 className={`${headlineClass} text-[32px]`}>The payment didn&apos;t go through</h1>
          <Link prefetch={false} href={`/camps/${slug}/pay/${token}`} className={`${primaryButtonClass} h-12 w-full`}>
            Try again
          </Link>
        </>
      )}
    </div>
  );
}
