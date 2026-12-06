import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatAccraLong, formatDate } from "@/components/camp/ui";
import { ARRIVAL_TIMES, TIME_WORDS, TRANSPORT_WORDS, type ArrivalTime } from "./arrival";
import type { ArrivalPerson } from "./arrivals";
import { toCsv } from "./csv";

/**
 * Arrivals as a file, for whichever tab is open: a camp day (split by
 * morning, afternoon, evening), Transport (bus, own way, by day), or the
 * people who haven't answered. CSV has one row a person; the PDF is grouped
 * like the page.
 */

export type ArrivalsView = { kind: "day"; date: string; name: string } | { kind: "transport" } | { kind: "unanswered" };
type Section = { title: string; rows: ArrivalPerson[] };

const HEAD = ["Name", "Fellowship", "Day", "Time", "Transport", "Checked in"];

const dayName = (days: { date: string; name: string }[], date: string) => days.find((d) => d.date === date)?.name ?? date;
const checkedIn = (p: ArrivalPerson) => (p.checked_in_at ? formatAccraLong(p.checked_in_at) : "");
const row = (p: ArrivalPerson, days: { date: string; name: string }[]) => [
  p.full_name,
  p.fellowship,
  p.arrival_day ? dayName(days, p.arrival_day) : "",
  p.arrival_time ? TIME_WORDS[p.arrival_time] : "",
  p.transport ? TRANSPORT_WORDS[p.transport] : "",
  checkedIn(p),
];

export function viewTitle(v: ArrivalsView) {
  return v.kind === "day" ? `Arriving ${v.name}` : v.kind === "transport" ? "Transport" : "Haven't said yet";
}

/** The page's groups for this view. */
export function arrivalSections(people: ArrivalPerson[], days: { date: string; name: string }[], v: ArrivalsView): Section[] {
  if (v.kind === "unanswered") return [{ title: "Haven't said yet", rows: people.filter((p) => !p.arrival_day) }];
  if (v.kind === "day") {
    const day = people.filter((p) => p.arrival_day === v.date);
    return [
      ...(ARRIVAL_TIMES as readonly ArrivalTime[]).map((t) => ({ title: TIME_WORDS[t], rows: day.filter((p) => p.arrival_time === t) })),
      { title: "Time not given", rows: day.filter((p) => !p.arrival_time) },
    ].filter((s) => s.rows.length);
  }
  const out: Section[] = [];
  for (const [t, label] of [
    ["bus", "By bus"],
    ["self", "Own way"],
  ] as const) {
    for (const d of days) {
      const rows = people.filter((p) => p.transport === t && p.arrival_day === d.date);
      if (rows.length) out.push({ title: `${label} · ${d.name}`, rows });
    }
  }
  return out;
}

export function arrivalsCsv(people: ArrivalPerson[], days: { date: string; name: string }[], v: ArrivalsView) {
  const rows = arrivalSections(people, days, v).flatMap((s) => s.rows);
  return toCsv([HEAD, ...rows.map((p) => row(p, days))]);
}

const INK: [number, number, number] = [12, 10, 9];
const MUTED: [number, number, number] = [120, 113, 108];
const RULE: [number, number, number] = [232, 230, 229];
const WASH: [number, number, number] = [250, 250, 249];
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 40;

export function arrivalsPdf(
  camp: { name: string; venue?: string | null; starts_on: string; ends_on: string },
  people: ArrivalPerson[],
  days: { date: string; name: string }[],
  v: ArrivalsView,
  printedBy: string,
): ArrayBuffer {
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const printed = `Printed by ${printedBy} · ${formatAccraLong(new Date().toISOString())}`;
  const footer = () => {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(8);
    doc.setTextColor(...MUTED);
    doc.text(printed, M, PAGE_H - 28);
    doc.text(String(doc.getCurrentPageInfo().pageNumber), PAGE_W - M, PAGE_H - 28, { align: "right" });
  };
  const sections = arrivalSections(people, days, v);
  const total = sections.reduce((n, s) => n + s.rows.length, 0);
  const arrived = sections.reduce((n, s) => n + s.rows.filter((p) => p.checked_in_at).length, 0);

  let y = M;
  doc.setFont("helvetica", "bold");
  doc.setFontSize(16);
  doc.setTextColor(...INK);
  doc.text(camp.name, M, y + 12);
  doc.setFont("helvetica", "normal");
  doc.setFontSize(9);
  doc.setTextColor(...MUTED);
  doc.text(`Arrivals · ${viewTitle(v)}`, M, y + 26);
  doc.text([camp.venue, `${formatDate(camp.starts_on)} – ${formatDate(camp.ends_on)}`].filter(Boolean).join(" · "), M, y + 38);
  doc.setTextColor(...INK);
  doc.text(`${total} ${total === 1 ? "person" : "people"} · ${arrived} checked in`, M, y + 54);
  y += 66;
  doc.setDrawColor(...RULE);
  doc.setLineWidth(0.8);
  doc.line(M, y, PAGE_W - M, y);

  if (!sections.length) {
    doc.setFontSize(10);
    doc.setTextColor(...MUTED);
    doc.text("Nobody here yet.", M, y + 24);
    footer();
  }
  for (const s of sections) {
    const last = (doc as jsPDF & { lastAutoTable?: { finalY: number } }).lastAutoTable;
    let top = (last?.finalY ?? y) + 22;
    if (top > PAGE_H - 120) {
      doc.addPage();
      top = M;
    }
    doc.setFont("helvetica", "bold");
    doc.setFontSize(10);
    doc.setTextColor(...INK);
    doc.text(`${s.title}  (${s.rows.length})`, M, top);
    autoTable(doc, {
      startY: top + 8,
      margin: { left: M, right: M, bottom: 48 },
      head: [["#", ...HEAD]],
      body: s.rows.map((p, i) => [String(i + 1), ...row(p, days)]),
      theme: "plain",
      styles: { font: "helvetica", fontSize: 8, cellPadding: { top: 4, bottom: 4, left: 3, right: 3 }, textColor: INK, lineColor: RULE, lineWidth: 0.4, overflow: "linebreak" },
      headStyles: { fontStyle: "bold", fillColor: WASH, textColor: INK },
      didDrawPage: footer,
    });
  }
  return doc.output("arraybuffer");
}
