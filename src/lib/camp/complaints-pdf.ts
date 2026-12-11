import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatAccraLong } from "@/components/camp/ui";
import { actorName } from "./history-words";
import type { Complaint } from "./complaints";
import { CATEGORY_WORDS } from "./complaints-shared";
import type { Camp } from "./types";

/**
 * Complaints as one short A4 triage sheet, not a report to read through:
 * - the top says how many, and where the open ones are, block by block;
 * - open complaints follow, grouped by block so someone can walk the
 *   building with it, each with its room large on the left and a small
 *   photo (a link to the full one) on the right;
 * - resolved ones are folded into a compact table at the end.
 * Photos come through the site's image service at 256 px, a few KB each.
 */

type RGB = [number, number, number];
const INK: RGB = [12, 10, 9];
const BODY: RGB = [68, 64, 60];
const MUTED: RGB = [120, 113, 108];
const RULE: RGB = [232, 230, 229];
const WASH: RGB = [245, 245, 244];
const CYAN: RGB = [47, 144, 218];
const PAGE_W = 595.28;
const PAGE_H = 841.89;
const M = 40;
const INNER = PAGE_W - M * 2;
const ROOM_COL = 96;
const THUMB = 58;
const NO_ROOM = "No room yet";

type Photo = { data: string; w: number; h: number };

/** Plain text jsPDF's built-in font can draw. */
const clean = (s: string) =>
  String(s ?? "")
    .replace(/[‘’]/g, "'")
    .replace(/[“”]/g, '"')
    .replace(/[–—]/g, "-")
    .replace(/\s*\r?\n\s*/g, " ")
    .replace(/[^\x20-\x7e -ÿ]/g, "")
    .trim();

/** Ghana time is UTC. */
const stamp = (iso: string) =>
  new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });

function span(fromIso: string, toMs: number) {
  const mins = Math.max(0, Math.round((toMs - new Date(fromIso).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 48) return `${hours} h`;
  return `${Math.round(hours / 24)} days`;
}

const localPhone = (p: string) => (/^233\d{9}$/.test(p) ? `0${p.slice(3, 5)} ${p.slice(5, 8)} ${p.slice(8)}` : p);

/** A small copy of each photo, through the site's own image service. A photo that won't load is left out. */
export async function smallPhotos(rows: Complaint[], origin: string): Promise<Map<string, Photo>> {
  const out = new Map<string, Photo>();
  await Promise.all(
    rows
      .filter((r) => /^https:\/\/media\.theairportcitychurch\.com\//.test(r.photo_url))
      .map(async (r) => {
        try {
          const res = await fetch(`${origin}/_next/image?url=${encodeURIComponent(r.photo_url)}&w=256&q=75`, {
            headers: { Accept: "image/jpeg" },
            signal: AbortSignal.timeout(8000),
          });
          if (!res.ok || !(res.headers.get("content-type") ?? "").startsWith("image/jpeg")) return;
          const bytes = new Uint8Array(await res.arrayBuffer());
          let binary = "";
          for (let i = 0; i < bytes.length; i += 8192) binary += String.fromCharCode(...bytes.subarray(i, i + 8192));
          const data = `data:image/jpeg;base64,${btoa(binary)}`;
          const p = new jsPDF().getImageProperties(data);
          out.set(r.id, { data, w: p.width, h: p.height });
        } catch {
          /* the link in the row is enough */
        }
      }),
  );
  return out;
}

/** Fits a photo in a box, keeping its shape. */
function fit(p: Photo, box: number) {
  const scale = Math.min(box / p.w, box / p.h);
  return { w: p.w * scale, h: p.h * scale };
}

/**
 * Who it's for. In-house: everything. Facility managers: what's wrong and
 * where, never who reported it (no name, phone or fellowship).
 */
export type ComplaintsAudience = "inhouse" | "facility";

export function complaintsPdf(
  camp: Pick<Camp, "name">,
  rows: Complaint[],
  photos: Map<string, Photo>,
  printedBy: string,
  now = new Date(),
  options: { title?: string; audience?: ComplaintsAudience } = {},
): ArrayBuffer {
  const facility = options.audience === "facility";
  const doc = new jsPDF({ orientation: "portrait", unit: "pt", format: "a4" });
  const nowMs = now.getTime();
  const open = rows.filter((r) => r.status === "open");
  const resolved = rows.filter((r) => r.status === "resolved");
  const set = (size: number, color: RGB, style: "normal" | "bold" = "normal") => {
    doc.setFont("helvetica", style);
    doc.setFontSize(size);
    doc.setTextColor(...color);
  };
  const rule = (y: number, x1 = M, x2 = PAGE_W - M) => {
    doc.setDrawColor(...RULE);
    doc.setLineWidth(0.6);
    doc.line(x1, y, x2, y);
  };

  // ── Top: what this is, how many, where ────────────────────────────────────
  let y = M + 18;
  set(22, INK);
  doc.text(clean(options.title ?? "Complaints"), M, y);
  set(9, MUTED);
  doc.text(clean(camp.name), PAGE_W - M, y - 8, { align: "right" });
  doc.text(formatAccraLong(now.toISOString()), PAGE_W - M, y + 3, { align: "right" });
  if (facility) {
    y += 16;
    set(9, MUTED);
    doc.text("For facility managers: what and where only. No personal details.", M, y);
  }
  y += 20;

  // The one coloured thing on the page: how many are still open.
  const withPhotos = rows.filter((r) => r.photo_url).length;
  set(10, CYAN, "bold");
  const openText = `${open.length} open`;
  doc.text(openText, M, y);
  let x = M + doc.getTextWidth(openText);
  set(10, BODY);
  const rest = `  ·  ${resolved.length} resolved  ·  ${rows.length} in all${withPhotos ? `  ·  ${withPhotos} with a photo` : ""}`;
  doc.text(rest, x, y);
  y += 14;

  // Open ones by block, as a line of tallies: where to go first.
  const byBlock = new Map<string, Complaint[]>();
  for (const c of open) {
    const key = c.room_label ? (c.block_name ?? "Rooms with no block") : NO_ROOM;
    byBlock.set(key, [...(byBlock.get(key) ?? []), c]);
  }
  const blocks = [...byBlock.entries()].sort((a, b) => (a[0] === NO_ROOM ? 1 : b[0] === NO_ROOM ? -1 : b[1].length - a[1].length || a[0].localeCompare(b[0])));
  if (blocks.length) {
    y += 6;
    x = M;
    for (const [name, list] of blocks) {
      set(8.5, INK);
      const label = clean(name);
      const count = String(list.length);
      const w = doc.getTextWidth(label) + 8 + doc.getTextWidth(count) + 20;
      if (x + w > PAGE_W - M) {
        x = M;
        y += 22;
      }
      doc.setDrawColor(...RULE);
      doc.setFillColor(255, 255, 255);
      doc.roundedRect(x, y, w, 17, 8.5, 8.5, "FD");
      doc.text(label, x + 10, y + 11.5);
      set(8.5, CYAN, "bold");
      doc.text(count, x + w - 10, y + 11.5, { align: "right" });
      x += w + 6;
    }
    y += 17;
  }
  y += 16;
  rule(y);
  y += 22;

  const footer = () => {
    const total = doc.getNumberOfPages();
    for (let i = 1; i <= total; i++) {
      doc.setPage(i);
      set(7.5, MUTED);
      doc.text(`Exported by ${clean(printedBy)} · ${formatAccraLong(now.toISOString())}`, M, PAGE_H - 24);
      doc.text(`${i} / ${total}`, PAGE_W - M, PAGE_H - 24, { align: "right" });
    }
  };
  const room = (need: number) => {
    if (y + need > PAGE_H - 48) {
      doc.addPage();
      y = M + 6;
    }
  };

  // ── Open: grouped by block, room large on the left ────────────────────────
  if (open.length === 0) {
    set(11, BODY);
    doc.text("Nothing open. Every complaint has been resolved.", M, y);
    y += 26;
  }
  for (const [name, list] of blocks) {
    room(70);
    set(11, INK, "bold");
    doc.text(clean(name), M, y);
    set(9, MUTED);
    doc.text(`${list.length} open`, PAGE_W - M, y, { align: "right" });
    y += 8;
    rule(y);
    y += 16;

    for (const c of [...list].sort((a, b) => String(a.room_label ?? "").localeCompare(String(b.room_label ?? ""), undefined, { numeric: true }))) {
      const photo = photos.get(c.id);
      const textX = M + ROOM_COL;
      const textW = INNER - ROOM_COL - (c.photo_url ? THUMB + 14 : 0);
      set(9.5, BODY);
      const body = doc.splitTextToSize(clean(c.body), textW) as string[];
      set(7.5, MUTED);
      const type = doc.splitTextToSize(clean(c.room_type_name ?? ""), ROOM_COL - 12) as string[];
      const textH = 13 + body.length * 12.5 + 12;
      const leftH = 16 + type.length * 9.5;
      const h = Math.max(textH, leftH, c.photo_url ? THUMB : 0);
      room(h + 14);
      const top = y;

      // Left: where. Room code large, what they booked under it.
      set(13, INK, "bold");
      doc.text(clean(c.room_label ?? "No room"), M, top + 4);
      set(7.5, MUTED);
      doc.text(type, M, top + 16);

      // Middle: who and when, then what's wrong.
      // Facility managers see what it's about in place of who reported it.
      set(9.5, INK, "bold");
      const who = facility ? CATEGORY_WORDS[c.category] : clean(c.full_name);
      doc.text(who, textX, top + 4);
      const nameW = doc.getTextWidth(who);
      set(8, MUTED);
      const meta = facility ? "" : clean([CATEGORY_WORDS[c.category], c.fellowship, localPhone(c.phone)].filter(Boolean).join(" · "));
      const ago = `${stamp(c.created_at)} · ${span(c.created_at, nowMs)} ago`;
      const agoW = doc.getTextWidth(ago);
      const metaRoom = textW - nameW - agoW - 18;
      if (metaRoom > 30) doc.text(doc.splitTextToSize(meta, metaRoom)[0] as string, textX + nameW + 8, top + 4);
      doc.text(ago, textX + textW, top + 4, { align: "right" });
      set(9.5, BODY);
      doc.text(body, textX, top + 18, { lineHeightFactor: 1.32 });

      // Right: the photo, small, linking to the full one.
      if (c.photo_url) {
        const px = PAGE_W - M - THUMB;
        if (photo) {
          const s = fit(photo, THUMB);
          doc.setFillColor(...WASH);
          doc.roundedRect(px, top - 6, THUMB, THUMB, 4, 4, "F");
          doc.addImage(photo.data, "JPEG", px + (THUMB - s.w) / 2, top - 6 + (THUMB - s.h) / 2, s.w, s.h);
        } else {
          doc.setDrawColor(...RULE);
          doc.roundedRect(px, top - 6, THUMB, THUMB, 4, 4, "S");
          set(7.5, MUTED);
          doc.text("Photo", px + THUMB / 2, top + THUMB / 2 - 3, { align: "center" });
        }
        doc.link(px, top - 6, THUMB, THUMB, { url: c.photo_url });
      }

      y = top + h + 4;
      rule(y, textX);
      y += 16;
    }
    y += 6;
  }

  // ── Resolved: one compact table ───────────────────────────────────────────
  if (resolved.length) {
    room(90);
    y += 4;
    set(11, INK, "bold");
    doc.text("Resolved", M, y);
    set(9, MUTED);
    doc.text(`${resolved.length}`, PAGE_W - M, y, { align: "right" });
    y += 8;
    const PHOTO_COL = 40;
    autoTable(doc, {
      startY: y,
      margin: { left: M, right: M, bottom: 48 },
      theme: "plain",
      styles: { font: "helvetica", fontSize: 7.5, textColor: BODY, cellPadding: { top: 5, bottom: 5, left: 3, right: 3 }, lineColor: RULE, lineWidth: { bottom: 0.6 }, valign: "top" },
      headStyles: { fontStyle: "normal", textColor: MUTED, fontSize: 7, lineWidth: { bottom: 0.6 } },
      columnStyles: {
        0: { cellWidth: 70, fontStyle: "bold", textColor: INK },
        1: { cellWidth: 92 },
        2: { cellWidth: "auto" },
        3: { cellWidth: 120 },
        4: { cellWidth: PHOTO_COL, minCellHeight: 0 },
      },
      head: [["Room", facility ? "About" : "Person", "Complaint", "Resolved", ""]],
      body: resolved.map((c) => [
        `${clean(c.room_label ?? "No room")}\n${clean(c.block_name ?? "")}`.trim(),
        facility ? `${CATEGORY_WORDS[c.category]}\n${clean(c.room_type_name ?? "")}` : `${clean(c.full_name)}\n${clean(c.room_type_name ?? "")}`,
        `${clean(c.body)}\n${stamp(c.created_at)}`,
        [
          c.resolved_at ? `${stamp(c.resolved_at)}, after ${span(c.created_at, new Date(c.resolved_at).getTime())}` : "",
          // A leader's name would say whose fellowship it was: in-house only.
          c.resolved_by && !facility ? `by ${clean(actorName(c.resolved_by, null))}` : "",
          c.resolution_note ? `"${clean(c.resolution_note)}"` : "",
        ]
          .filter(Boolean)
          .join("\n"),
        "",
      ]),
      didParseCell: (d) => {
        if (d.section === "body" && d.column.index === 4 && resolved[d.row.index]?.photo_url) d.cell.styles.minCellHeight = 34;
      },
      didDrawCell: (d) => {
        if (d.section !== "body" || d.column.index !== 4) return;
        const c = resolved[d.row.index];
        if (!c?.photo_url) return;
        const photo = photos.get(c.id);
        const box = 30;
        const px = d.cell.x + d.cell.width - box - 2;
        const py = d.cell.y + 4;
        if (photo) {
          const s = fit(photo, box);
          doc.addImage(photo.data, "JPEG", px + (box - s.w) / 2, py + (box - s.h) / 2, s.w, s.h);
        } else {
          set(7, MUTED);
          doc.text("Photo", px + box / 2, py + box / 2, { align: "center" });
        }
        doc.link(px, py, box, box, { url: c.photo_url });
      },
    });
  }

  footer();
  return doc.output("arraybuffer");
}
