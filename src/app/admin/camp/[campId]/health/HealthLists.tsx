"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Search } from "lucide-react";
import { PersonPanel } from "../people/PersonPanel";
import { headlineClass, inputClass } from "@/components/camp/ui";
import { saysNothing } from "@/lib/camp/health-words";
import type { HealthRow } from "@/lib/camp/profile";
import { cn } from "@/lib/utils";

const localPhone = (p: string) => (/^233\d{9}$/.test(p) ? `0${p.slice(3, 5)} ${p.slice(5, 8)} ${p.slice(8)}` : p);

const missingWhat = (r: HealthRow) => {
  const emergency = Boolean(r.emergency_name.trim() && r.emergency_phone);
  const health = Boolean(r.health_none || r.health_notes.trim());
  if (!emergency && !health) return "Emergency contact and health";
  if (!emergency) return "Emergency contact";
  return "Health";
};

/** Ticked "no conditions", or typed something that means it ("None", "N/A", "nil"). */
const noConditions = (r: HealthRow) => r.health_none || saysNothing(r.health_notes);

type Tab = "conditions" | "none" | "missing";
const TABS: { id: Tab; label: string }[] = [
  { id: "conditions", label: "Has conditions" },
  { id: "none", label: "No conditions" },
  { id: "missing", label: "Not added yet" },
];

/**
 * Three tabs: people with a health condition (what coordinators and the medical
 * team need first), people with none, and people who haven't answered. Tap a
 * name for their panel.
 */
export function HealthLists({ campId, added, missing }: { campId: string; added: HealthRow[]; missing: HealthRow[] }) {
  const router = useRouter();
  const [q, setQ] = useState("");
  const [tab, setTab] = useState<Tab>("conditions");
  const [person, setPerson] = useState<string | null>(null);
  const term = q.trim().toLowerCase();
  const shownAdded = useMemo(
    () => added.filter((r) => !term || r.full_name.toLowerCase().includes(term) || r.fellowship.toLowerCase().includes(term)),
    [added, term],
  );
  const shownMissing = useMemo(
    () => missing.filter((r) => !term || r.full_name.toLowerCase().includes(term) || r.fellowship.toLowerCase().includes(term)),
    [missing, term],
  );
  const shown: Record<Tab, HealthRow[]> = {
    conditions: shownAdded.filter((r) => !noConditions(r)),
    none: shownAdded.filter(noConditions),
    missing: shownMissing,
  };
  const emergency = (r: HealthRow) => (r.emergency_name ? `${r.emergency_name} · ${localPhone(r.emergency_phone)}` : "—");

  return (
    <div className="flex flex-col gap-5">
      <header className="flex flex-col gap-3">
        <h1 className={`${headlineClass} text-[34px]`}>Health</h1>
        <p className="text-[15px] text-warm-gray">
          {added.length} {added.length === 1 ? "person has" : "people have"} added an emergency contact and health details.
          {missing.length ? ` ${missing.length} ${missing.length === 1 ? "has" : "haven’t"} yet.` : ""}
        </p>
      </header>

      <label className="relative flex">
        <Search className="pointer-events-none absolute left-3.5 top-1/2 h-[18px] w-[18px] -translate-y-1/2 text-warm-gray" strokeWidth={1.6} aria-hidden="true" />
        <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search by name or fellowship" aria-label="Search people" className={`${inputClass} pl-10`} />
      </label>

      <div role="tablist" aria-label="Health" className="flex gap-1 self-start overflow-x-auto rounded-full border border-stone-border bg-white p-1 shadow-seline-card">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            id={`health-tab-${t.id}`}
            aria-selected={tab === t.id}
            aria-controls="health-panel"
            onClick={() => setTab(t.id)}
            className={cn(
              "cm-press inline-flex h-9 flex-none items-center gap-1.5 rounded-full px-4 text-sm font-medium",
              tab === t.id ? "bg-soot text-white" : "text-warm-gray hover:text-soot",
            )}
          >
            {t.label}
            <span className={cn("tabular-nums", tab === t.id ? "text-white/70" : "text-ash-gray")}>{shown[t.id].length}</span>
          </button>
        ))}
      </div>

      <div role="tabpanel" id="health-panel" aria-labelledby={`health-tab-${tab}`}>
        {tab === "conditions" && (
          <HealthTable
            empty={term ? "Nobody here matches that search." : "Nobody who has answered has a health condition."}
            rows={shown.conditions}
            columns={["Name", "Fellowship", "Health", "Emergency"]}
            onOpen={setPerson}
            cell={(r) => [r.full_name, r.fellowship, r.health_notes.trim(), emergency(r)]}
          />
        )}
        {tab === "none" && (
          <HealthTable
            empty={term ? "Nobody here matches that search." : "Nobody has said they have no conditions yet."}
            rows={shown.none}
            columns={["Name", "Fellowship", "Emergency"]}
            onOpen={setPerson}
            cell={(r) => [r.full_name, r.fellowship, emergency(r)]}
          />
        )}
        {tab === "missing" && (
          <HealthTable
            empty={term ? "Nobody here matches that search." : "Everyone registered has added their emergency contact and health details."}
            rows={shown.missing}
            columns={["Name", "Fellowship", "Still to add"]}
            onOpen={setPerson}
            cell={(r) => [r.full_name, r.fellowship, missingWhat(r)]}
          />
        )}
      </div>

      <PersonPanel key={person ?? "none"} campId={campId} id={person} onClose={() => setPerson(null)} onChanged={() => router.refresh()} />
    </div>
  );
}

function HealthTable({
  empty,
  rows,
  columns,
  onOpen,
  cell,
}: {
  empty: string;
  rows: HealthRow[];
  columns: string[];
  onOpen: (id: string) => void;
  cell: (r: HealthRow) => string[];
}) {
  return (
    <section className="flex flex-col gap-2.5">
      {rows.length === 0 ? (
        <p className="rounded-[10px] border border-stone-border bg-white p-6 text-center text-[15px] text-warm-gray">{empty}</p>
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">
          <table className="w-full border-collapse text-sm">
            <thead className="max-sm:sr-only">
              <tr className="text-left text-xs text-warm-gray">
                {columns.map((c) => (
                  <th key={c} className="px-4 py-3 font-medium">
                    {c}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => {
                const cells = cell(r);
                return (
                  <tr key={r.id} className="cm-row cursor-pointer border-t border-stone-border first:border-t-0 sm:first:border-t" onClick={() => onOpen(r.id)}>
                    {cells.map((v, i) => (
                      <td key={columns[i]} className={cn("px-4 py-3 align-top", i === 0 ? "font-medium" : "text-warm-gray max-sm:hidden")}>
                        {i === 0 ? (
                          <span className="flex flex-col gap-0.5">
                            <span className="text-ink-black">{v}</span>
                            <span className="text-[13px] font-normal text-warm-gray sm:hidden">{cells.slice(1).join(" · ")}</span>
                          </span>
                        ) : (
                          v
                        )}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
