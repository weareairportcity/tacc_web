import { writeFileSync, readFileSync } from "node:fs";
import path from "node:path";
import { createClient } from "@supabase/supabase-js";
import { buildSummaryPdf, type GroupSummary } from "../src/lib/soulwinning/summary-pdf";
import type { LeaderboardRow, Overview } from "../src/lib/soulwinning/admin";
import type { SwCampaign } from "../src/lib/soulwinning/types";

const CAMPAIGN_ID = "7aacaddc-68dd-456d-a32b-4444bb7b8a38";

type EntryRow = {
  counted: boolean;
  soul_name: string;
  spoke_in_tongues: boolean;
  coming_to_church: boolean;
  group_id: string | null;
  duplicate_status: string;
  created_at: string;
  entrant_id: string;
  sw_entrants: { name: string; fellowship: string | null; pfcc: string | null } | null;
};

function labelFor(dimension: "fellowship" | "pfcc" | "entrant", row: EntryRow) {
  const member = row.sw_entrants;
  if (dimension === "entrant") return member?.name?.trim() || "Not given";
  if (dimension === "pfcc") return member?.pfcc?.trim() || "Not given";
  return member?.fellowship?.trim() || "Not given";
}

function rank(entries: EntryRow[], dimension: "fellowship" | "pfcc" | "entrant", limit: number): LeaderboardRow[] {
  const buckets = new Map<string, LeaderboardRow>();
  for (const row of entries) {
    const label = labelFor(dimension, row);
    const member = row.sw_entrants;
    const sublabel =
      dimension === "entrant"
        ? [member?.fellowship?.trim(), member?.pfcc?.trim()].filter(Boolean).join(" · ") || null
        : null;
    const current = buckets.get(label) ?? { label, sublabel, souls: 0, tongues: 0, church: 0 };
    current.souls += 1;
    if (row.spoke_in_tongues) current.tongues += 1;
    if (row.coming_to_church) current.church += 1;
    buckets.set(label, current);
  }
  return [...buckets.values()].sort((a, b) => b.souls - a.souls || a.label.localeCompare(b.label)).slice(0, limit);
}

function groupSummary(counted: EntryRow[]): GroupSummary {
  const buckets = new Map<string, EntryRow[]>();
  const singles: EntryRow[] = [];
  for (const row of counted) {
    if (row.group_id) {
      const list = buckets.get(row.group_id) ?? [];
      list.push(row);
      buckets.set(row.group_id, list);
    } else {
      singles.push(row);
    }
  }

  let entries = 0;
  let souls = 0;
  let people = singles.length;
  let largest = 0;
  for (const members of buckets.values()) {
    const sameName = members.every((item) => item.soul_name === members[0].soul_name);
    if (sameName && members.length > 1) {
      entries += 1;
      souls += members.length;
      largest = Math.max(largest, members.length);
    } else {
      people += members.length;
    }
  }
  return { entries, souls, people, largest };
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase env");

  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: campaignRow, error: campaignError } = await supabase
    .from("sw_campaigns")
    .select("*")
    .eq("id", CAMPAIGN_ID)
    .maybeSingle();
  if (campaignError) throw campaignError;
  if (!campaignRow) throw new Error("Campaign not found");

  const campaign: SwCampaign = {
    ...(campaignRow as SwCampaign),
    goal_total: 1909,
  };

  const { data: entries, error: entryError } = await supabase
    .from("sw_soul_entries")
    .select(
      "counted, soul_name, spoke_in_tongues, coming_to_church, group_id, duplicate_status, created_at, entrant_id, sw_entrants(name, fellowship, pfcc)"
    )
    .eq("campaign_id", CAMPAIGN_ID)
    .limit(8000);
  if (entryError) throw entryError;

  const rows = (entries as unknown as EntryRow[]) ?? [];
  const counted = rows.filter((row) => row.counted);

  const overview: Overview = {
    total_souls: counted.length,
    tongues_count: counted.filter((row) => row.spoke_in_tongues).length,
    church_count: counted.filter((row) => row.coming_to_church).length,
    pending_duplicates: rows.filter((row) => row.duplicate_status === "pending").length,
    entrant_count: new Set(counted.map((row) => row.entrant_id)).size,
    group_count: new Set(counted.map((row) => row.group_id).filter(Boolean)).size,
    located_count: 0,
  };

  const logoPath = path.join(process.cwd(), "public/logo.png");
  const logo = `data:image/png;base64,${readFileSync(logoPath).toString("base64")}`;

  const blob = buildSummaryPdf({
    campaign,
    overview,
    fellowships: rank(counted, "fellowship", 12),
    pfccs: rank(counted, "pfcc", 12),
    members: rank(counted, "entrant", 12),
    groups: groupSummary(counted),
    logo,
    printedAt: new Date(),
  });

  const out = path.join(process.cwd(), "docs/soulwinning/1909-summary.pdf");
  writeFileSync(out, Buffer.from(await blob.arrayBuffer()));
  console.log(JSON.stringify({ out, total_souls: overview.total_souls, groups: groupSummary(counted) }));
}

void main();
