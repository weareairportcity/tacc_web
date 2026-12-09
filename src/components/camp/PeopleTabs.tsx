import Link from "next/link";
import { cn } from "@/lib/utils";

/** People's views: everyone, fellowships ranked and (coordinators) possible duplicates. Health has its own page in the sidebar. `base`: this side's People address. */
export function PeopleTabs({ base, current, duplicates = false }: { base: string; current: "everyone" | "fellowships" | "duplicates"; duplicates?: boolean }) {
  const tabs = [
    { key: "everyone" as const, href: base, label: "Everyone" },
    { key: "fellowships" as const, href: `${base}/fellowships`, label: "Fellowships" },
    // Coordinators only: they are the ones who cancel.
    ...(duplicates ? [{ key: "duplicates" as const, href: `${base}/duplicates`, label: "Duplicates" }] : []),
  ];
  return (
    <nav
      aria-label="People views"
      className={cn("grid w-full gap-1 rounded-full border border-stone-border bg-white p-[3px]", duplicates ? "max-w-[440px] grid-cols-3" : "max-w-[320px] grid-cols-2")}
    >
      {tabs.map((t) => (
        <Link prefetch={false}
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
