import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import JSZip from "jszip";
import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { createClient } from "@supabase/supabase-js";
import { FELLOWSHIPS, GROUPS, PFCCS, groupForFellowship, type Group } from "../src/lib/fellowships";

/**
 * Entire 1909 soul-winning export, laid out in the church structure
 * (PFCC → group → fellowship), as CSV and PDF.
 *
 *   npx tsx --env-file=.env.local scripts/export-1909-separated-zip.ts <out-dir>
 *
 * Writes the full list (sectioned PDF, structure-sorted CSV) plus a folder
 * for each PFCC, group and fellowship, and zips the same tree.
 */

const CAMPAIGN_ID = "7aacaddc-68dd-456d-a32b-4444bb7b8a38";
const OUT = process.argv[2] ?? "docs/soulwinning/1909-export";

type ExportRow = {
  soul_name: string;
  kind: "Person" | "Group";
  souls: number;
  phone: string | null;
  tongues: number;
  church: number;
  entrant_name: string;
  fellowship: string;
  pfcc: string;
  group: string;
  created_at: string;
};

type Raw = {
  soul_name: string;
  phone: string | null;
  spoke_in_tongues: boolean;
  coming_to_church: boolean;
  created_at: string;
  group_id: string | null;
  sw_entrants: { name: string; fellowship: string | null; pfcc: string | null } | null;
};

const DETAIL_HEADERS = ["Name", "Type", "Souls", "Phone", "Spoke in tongues", "Coming to church", "Won by", "Fellowship"];
const CSV_HEADERS = ["PFCC", "Group", "Fellowship", "Name", "Type", "Souls", "Phone", "Spoke in tongues", "Coming to church", "Won by"];
const SUMMARY_HEADERS = ["PFCC", "Group", "Fellowship", "Souls", "Spoke in tongues", "Coming to church"];

const NONE = "—";

/** Standard PDF fonts have no emoji. Drop those characters so one name cannot break the row. */
const pdfSafe = (value: string) => value.replace(/[^\t\n\r\u0020-\u00ff]/g, "").replace(/[ \t]{2,}/g, " ").trim();

const detailCells = (row: ExportRow) => [
  pdfSafe(row.soul_name),
  row.kind,
  String(row.souls),
  pdfSafe(row.phone ?? ""),
  row.kind === "Group" ? String(row.tongues) : row.tongues ? "Yes" : "No",
  row.kind === "Group" ? String(row.church) : row.church ? "Yes" : "No",
  pdfSafe(row.entrant_name),
  pdfSafe(row.fellowship),
];

const csvCells = (row: ExportRow) => [
  row.pfcc,
  row.group,
  row.fellowship,
  row.soul_name,
  row.kind,
  String(row.souls),
  row.phone ?? "",
  row.kind === "Group" ? String(row.tongues) : row.tongues ? "Yes" : "No",
  row.kind === "Group" ? String(row.church) : row.church ? "Yes" : "No",
  row.entrant_name,
];

const soulCount = (rows: ExportRow[]) => rows.reduce((sum, row) => sum + row.souls, 0);
const tongueCount = (rows: ExportRow[]) => rows.reduce((sum, row) => sum + row.tongues, 0);
const churchCount = (rows: ExportRow[]) => rows.reduce((sum, row) => sum + row.church, 0);

function rank(list: readonly string[], value: string): number {
  const index = list.indexOf(value);
  return index === -1 ? list.length + 1 : index;
}

function toRow(row: Raw, extra?: { souls: number; tongues: number; church: number; kind: "Person" | "Group" }): ExportRow {
  const fellowship = row.sw_entrants?.fellowship?.trim() || "Not given";
  const listed = FELLOWSHIPS.find((item) => item.name === fellowship);
  const group = listed?.group ?? groupForFellowship(fellowship);
  return {
    soul_name: row.soul_name,
    kind: extra?.kind ?? "Person",
    souls: extra?.souls ?? 1,
    phone: row.phone,
    tongues: extra?.tongues ?? (row.spoke_in_tongues ? 1 : 0),
    church: extra?.church ?? (row.coming_to_church ? 1 : 0),
    entrant_name: row.sw_entrants?.name ?? "—",
    fellowship,
    pfcc: listed?.pfcc ?? (row.sw_entrants?.pfcc?.trim() || "Not given"),
    group: group ?? NONE,
    created_at: row.created_at,
  };
}

/** One class is one row — 75 identical names must not become 75 lines. */
function collapseExportRows(rows: Raw[]): ExportRow[] {
  const grouped = new Map<string, Raw[]>();
  const singles: Raw[] = [];
  for (const row of rows) {
    if (row.group_id) {
      const list = grouped.get(row.group_id) ?? [];
      list.push(row);
      grouped.set(row.group_id, list);
    } else {
      singles.push(row);
    }
  }

  const collapsed = singles.map((row) => toRow(row));
  for (const members of grouped.values()) {
    const sameName = members.every((item) => item.soul_name === members[0].soul_name);
    if (sameName && members.length > 1) {
      const lead = members.find((item) => item.phone) ?? members[0];
      collapsed.push(
        toRow(lead, {
          kind: "Group",
          souls: members.length,
          tongues: members.filter((item) => item.spoke_in_tongues).length,
          church: members.filter((item) => item.coming_to_church).length,
        })
      );
    } else {
      for (const member of members) collapsed.push(toRow(member));
    }
  }

  return collapsed.sort((a, b) => {
    const pfcc = rank(PFCCS, a.pfcc) - rank(PFCCS, b.pfcc);
    if (pfcc) return pfcc;
    const group = rank([...GROUPS, NONE], a.group) - rank([...GROUPS, NONE], b.group);
    if (group) return group;
    const fellowship = rank(FELLOWSHIPS.map((item) => item.name), a.fellowship) - rank(FELLOWSHIPS.map((item) => item.name), b.fellowship);
    if (fellowship) return fellowship;
    return a.created_at.localeCompare(b.created_at);
  });
}

function csv(rows: ExportRow[]): string {
  const escape = (value: string) => (/[",\n]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value);
  return [CSV_HEADERS, ...rows.map(csvCells)].map((row) => row.map(escape).join(",")).join("\r\n");
}

type Doc = jsPDF & { lastAutoTable?: { finalY: number } };

function paintHeader(doc: jsPDF, campaignName: string, title: string, rows: ExportRow[]) {
  const souls = soulCount(rows);
  const date = new Date().toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric" });
  doc.setFontSize(16);
  doc.setTextColor(12, 10, 9);
  doc.text(title, 40, 40);
  doc.setFontSize(10);
  doc.setTextColor(120);
  doc.text(`${campaignName} · ${souls.toLocaleString()} ${souls === 1 ? "soul" : "souls"} · ${date}`, 40, 58);
  doc.text(`Spoke in tongues: ${tongueCount(rows)} · Coming to church: ${churchCount(rows)}`, 40, 74);
}

function drawTable(doc: Doc, rows: ExportRow[], startY: number, headers = DETAIL_HEADERS): number {
  autoTable(doc, {
    head: [headers],
    body: rows.map(detailCells),
    startY,
    margin: { left: 40, right: 40, bottom: 36 },
    styles: { fontSize: 8, cellPadding: 4, textColor: [12, 10, 9] },
    headStyles: { fillColor: [51, 152, 225], textColor: 255 },
    alternateRowStyles: { fillColor: [250, 250, 249] },
  });
  return (doc.lastAutoTable?.finalY ?? startY) + 16;
}

function ensureRoom(doc: Doc, y: number, needed: number): number {
  if (y + needed < 540) return y;
  doc.addPage();
  return 48;
}

/** One flat sheet: a fellowship, or a group that is a single table. */
function flatPdf(rows: ExportRow[], campaignName: string, title: string): ArrayBuffer {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }) as Doc;
  paintHeader(doc, campaignName, title, rows);
  drawTable(doc, rows, 90);
  return doc.output("arraybuffer");
}

type SummaryLine = { pfcc: string; group: string; fellowship: string; rows: ExportRow[] };

function summaryLines(rows: ExportRow[]): SummaryLine[] {
  const lines: SummaryLine[] = [];
  for (const row of rows) {
    const last = lines.at(-1);
    if (last && last.pfcc === row.pfcc && last.group === row.group && last.fellowship === row.fellowship) {
      last.rows.push(row);
    } else {
      lines.push({ pfcc: row.pfcc, group: row.group, fellowship: row.fellowship, rows: [row] });
    }
  }
  return lines;
}

/** Full list, opened with the structure, then one table per group inside each PFCC. */
function structuredPdf(rows: ExportRow[], campaignName: string): ArrayBuffer {
  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }) as Doc;
  paintHeader(doc, campaignName, "All souls won", rows);

  const lines = summaryLines(rows);
  autoTable(doc, {
    head: [SUMMARY_HEADERS],
    body: lines.map((line) => [
      line.pfcc,
      line.group,
      line.fellowship,
      String(soulCount(line.rows)),
      String(tongueCount(line.rows)),
      String(churchCount(line.rows)),
    ]),
    startY: 90,
    margin: { left: 40, right: 40 },
    styles: { fontSize: 9, cellPadding: 4, textColor: [12, 10, 9] },
    headStyles: { fillColor: [12, 10, 9], textColor: 255 },
    alternateRowStyles: { fillColor: [250, 250, 249] },
  });

  const pfccs = [...new Set(rows.map((row) => row.pfcc))].sort((a, b) => rank(PFCCS, a) - rank(PFCCS, b));
  for (const pfcc of pfccs) {
    const pfccRows = rows.filter((row) => row.pfcc === pfcc);
    doc.addPage();
    let y = 48;
    doc.setFontSize(16);
    doc.setTextColor(12, 10, 9);
    doc.text(`${pfcc} · ${soulCount(pfccRows).toLocaleString()} souls`, 40, y);
    y += 22;

    const groups = [...new Set(pfccRows.map((row) => row.group))].sort(
      (a, b) => rank([...GROUPS, NONE], a) - rank([...GROUPS, NONE], b)
    );
    for (const group of groups) {
      const groupRows = pfccRows.filter((row) => row.group === group);
      if (group !== NONE) {
        y = ensureRoom(doc, y, 80);
        doc.setFontSize(12);
        doc.setTextColor(51, 152, 225);
        doc.text(`${group} · ${soulCount(groupRows).toLocaleString()} souls`, 40, y);
        y += 10;
      }
      y = drawTable(doc, groupRows, y);
    }
  }

  return doc.output("arraybuffer");
}

/** A PFCC file: one section per group. A single group or fellowship stays one table. */
function scopedPdf(rows: ExportRow[], campaignName: string, title: string): ArrayBuffer {
  const groups = [...new Set(rows.map((row) => row.group))];
  if (groups.length < 2) return flatPdf(rows, campaignName, title);

  const doc = new jsPDF({ orientation: "landscape", unit: "pt", format: "a4" }) as Doc;
  paintHeader(doc, campaignName, title, rows);
  let y = 90;
  for (const group of groups.sort((a, b) => rank([...GROUPS, NONE], a) - rank([...GROUPS, NONE], b))) {
    const groupRows = rows.filter((row) => row.group === group);
    y = ensureRoom(doc, y, 80);
    doc.setFontSize(12);
    doc.setTextColor(51, 152, 225);
    doc.text(`${group === NONE ? "No group" : group} · ${soulCount(groupRows).toLocaleString()} souls`, 40, y);
    y = drawTable(doc, groupRows, y + 10);
  }
  return doc.output("arraybuffer");
}

const safeName = (value: string) =>
  value.replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").toLowerCase() || "unnamed";

function writePair(
  zip: JSZip,
  dir: string,
  folder: string,
  name: string,
  rows: ExportRow[],
  campaignName: string,
  title: string,
  pdfBytes: ArrayBuffer
) {
  const csvBody = `﻿${csv(rows)}`;
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, `${name}.csv`), csvBody);
  writeFileSync(join(dir, `${name}.pdf`), Buffer.from(pdfBytes));
  const zipFolder = folder ? zip.folder(folder) : zip;
  zipFolder?.file(`${name}.csv`, csvBody);
  zipFolder?.file(`${name}.pdf`, pdfBytes);
}

async function main() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) throw new Error("Missing Supabase env");
  const supabase = createClient(url, key, { auth: { persistSession: false, autoRefreshToken: false } });

  const { data: campaign, error: campaignError } = await supabase
    .from("sw_campaigns")
    .select("name, slug")
    .eq("id", CAMPAIGN_ID)
    .single();
  if (campaignError) throw campaignError;

  const raw: Raw[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await supabase
      .from("sw_soul_entries")
      .select("soul_name, phone, spoke_in_tongues, coming_to_church, created_at, group_id, sw_entrants(name, fellowship, pfcc)")
      .eq("campaign_id", CAMPAIGN_ID)
      .eq("counted", true)
      .order("created_at")
      .range(from, from + 999);
    if (error) throw error;
    raw.push(...(data as unknown as Raw[]));
    if (data.length < 1000) break;
  }

  const rows = collapseExportRows(raw);
  const zip = new JSZip();
  mkdirSync(OUT, { recursive: true });

  writePair(
    zip,
    OUT,
    "",
    `${campaign.slug}-all-souls`,
    rows,
    campaign.name,
    "All souls won",
    structuredPdf(rows, campaign.name)
  );

  const byPfcc = [...new Set(rows.map((row) => row.pfcc))].sort((a, b) => rank(PFCCS, a) - rank(PFCCS, b));
  for (const pfcc of byPfcc) {
    const list = rows.filter((row) => row.pfcc === pfcc);
    const name = safeName(pfcc);
    writePair(zip, join(OUT, "pfccs"), "pfccs", name, list, campaign.name, pfcc, scopedPdf(list, campaign.name, pfcc));
  }

  const byGroup = [...new Set(rows.map((row) => row.group).filter((group) => group !== NONE))].sort(
    (a, b) => rank(GROUPS, a as Group) - rank(GROUPS, b as Group)
  );
  for (const group of byGroup) {
    const list = rows.filter((row) => row.group === group);
    const name = safeName(group);
    writePair(
      zip,
      join(OUT, "groups"),
      "groups",
      name,
      list,
      campaign.name,
      group,
      scopedPdf(list, campaign.name, group)
    );
  }

  const byFellowship = [...new Set(rows.map((row) => row.fellowship))].sort(
    (a, b) => rank(FELLOWSHIPS.map((item) => item.name), a) - rank(FELLOWSHIPS.map((item) => item.name), b)
  );
  for (const fellowship of byFellowship) {
    const list = rows.filter((row) => row.fellowship === fellowship);
    const name = safeName(fellowship);
    writePair(
      zip,
      join(OUT, "fellowships"),
      "fellowships",
      name,
      list,
      campaign.name,
      `Fellowship: ${fellowship}`,
      flatPdf(list, campaign.name, `Fellowship: ${fellowship}`)
    );
  }

  const zipFile = join(OUT, `${campaign.slug}-souls-by-structure.zip`);
  writeFileSync(zipFile, await zip.generateAsync({ type: "nodebuffer" }));

  const structure = summaryLines(rows).map((line) => ({
    pfcc: line.pfcc,
    group: line.group,
    fellowship: line.fellowship,
    souls: soulCount(line.rows),
    tongues: tongueCount(line.rows),
    church: churchCount(line.rows),
  }));
  console.log(
    JSON.stringify(
      {
        dir: OUT,
        zip: zipFile,
        souls: soulCount(rows),
        rows: rows.length,
        structure,
      },
      null,
      2
    )
  );
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
