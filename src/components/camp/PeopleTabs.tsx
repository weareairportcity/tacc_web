import Link from "next/link";
import { cn } from "@/lib/utils";

/** People's views: everyone and fellowships ranked. Health has its own page in the sidebar. `base`: this side's People address. */
export function PeopleTabs({ base, current }: { base: string; current: "everyone" | "fellowships" }) {
  const tabs = [
    { key: "everyone" as const, href: base, label: "Everyone" },
    { key: "fellowships" as const, href: `${base}/fellowships`, label: "Fellowships" },
  ];
  return (
    <nav
      aria-label="People views"
      className="grid w-full max-w-[320px] grid-cols-2 gap-1 rounded-full border border-stone-border bg-white p-[3px]"
    >
      {tabs.map((t) => (
        <Link
          key={t.key}
          href={t.href}
          aria-current={current === t.key ? "page" : undefined}
          className={cn("cm-press flex h-9 items-center justify-center rounded-full text-sm font-medium", current === t.key ? "bg-soot text-white" : "text-[#57534e]")}
        >
          {t.label}
        </Link>
      ))}
    </nav>
  );
}
