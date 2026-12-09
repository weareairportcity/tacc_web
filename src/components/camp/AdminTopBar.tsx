import Link from "next/link";
import { CommuneLogo } from "./brand";
import { AccountMenu } from "./AccountMenu";

/** Top bar for the pages that aren't inside one camp (the camp list, staff). */
export function AdminTopBar({ email, leader = false }: { email?: string; leader?: boolean }) {
  return (
    <header className="mx-auto grid h-16 max-w-5xl grid-cols-[1fr_auto_1fr] items-center gap-4 px-5">
      <span aria-hidden="true" />
      <Link prefetch={false} href={leader ? "/leaders" : "/admin/camp"} className="flex items-center gap-2">
        <CommuneLogo label={null} />
        <span className="text-[15px] font-medium">commune</span>
      </Link>
      <span className="flex justify-end">
        <AccountMenu name={email ?? ""} leader={leader} />
      </span>
    </header>
  );
}
