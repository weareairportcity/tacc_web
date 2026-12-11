import { jsPDF } from "jspdf";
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
const RES_COL = 46;
const GREEN: RGB = [22, 128, 61];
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

  // Every complaint by block; the tallies count the open ones: where to go first.
  const byBlock = new Map<string, Complaint[]>();
  for (const c of rows) {
    const key = c.room_label ? (c.block_name ?? "Rooms with no block") : NO_ROOM;
    byBlock.set(key, [...(byBlock.get(key) ?? []), c]);
  }
  const openIn = (list: Complaint[]) => list.filter((c) => c.status === "open").length;
  const blocks = [...byBlock.entries()].sort((a, b) => (a[0] === NO_ROOM ? 1 : b[0] === NO_ROOM ? -1 : openIn(b[1]) - openIn(a[1]) || b[1].length - a[1].length || a[0].localeCompare(b[0])));
  const tallies = blocks.filter(([, list]) => openIn(list) > 0);
  if (tallies.length) {
    y += 6;
    x = M;
    for (const [name, list] of tallies) {
      set(8.5, INK);
      const label = clean(name);
      const count = String(openIn(list));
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

  // ── Every complaint, grouped by block; a Resolved column on the right ─────
  if (rows.length === 0) {
    set(11, BODY);
    doc.text("No complaints.", M, y);
    y += 26;
  }
  for (const [name, list] of blocks) {
    room(70);
    set(11, INK, "bold");
    doc.text(clean(name), M, y);
    set(9, MUTED);
    const left = openIn(list);
    doc.text(left ? `${left} open of ${list.length}` : `All ${list.length} resolved`, PAGE_W - M - RES_COL - 8, y, { align: "right" });
    set(7, MUTED);
    doc.text("Resolved", PAGE_W - M - RES_COL / 2, y, { align: "center" });
    y += 8;
    rule(y);
    y += 16;

    // Open first, then by room.
    const order = [...list].sort((a, b) => (a.status === b.status ? String(a.room_label ?? "").localeCompare(String(b.room_label ?? ""), undefined, { numeric: true }) : a.status === "open" ? -1 : 1));
    for (const c of order) {
      const done = c.status === "resolved";
      const photo = photos.get(c.id);
      const textX = M + ROOM_COL;
      const textW = INNER - ROOM_COL - RES_COL - 8 - (c.photo_url ? THUMB + 14 : 0);
      set(9.5, BODY);
      const body = doc.splitTextToSize(clean(c.body), textW) as string[];
      set(7.5, MUTED);
      // In-house, what it's about sits under the room type, leaving the name line for the phone.
      const type = [...(doc.splitTextToSize(clean(c.room_type_name ?? ""), ROOM_COL - 12) as string[]), ...(facility ? [] : [`${CATEGORY_WORDS[c.category]} complaint`])];
      // A resolved one says how it ended, in one small line under what was wrong.
      set(7.5, MUTED);
      const ending = done
        ? (doc.splitTextToSize(
            clean(
              [
                c.resolved_at ? `Resolved ${stamp(c.resolved_at)}, after ${span(c.created_at, new Date(c.resolved_at).getTime())}` : "Resolved",
                // A leader's name would say whose fellowship it was: in-house only.
                c.resolved_by && !facility ? `by ${actorName(c.resolved_by, null)}` : "",
                c.resolution_note ? `"${c.resolution_note}"` : "",
              ]
                .filter(Boolean)
                .join(" · "),
            ),
            textW,
          ) as string[])
        : [];
      // Who, then fellowship and phone beside the name; when they don't fit there, on their own line under it.
      set(9.5, INK, "bold");
      const who = facility ? CATEGORY_WORDS[c.category] : clean(c.full_name);
      const nameW = doc.getTextWidth(who);
      set(8, MUTED);
      const meta = facility ? "" : clean([c.fellowship, localPhone(c.phone)].filter(Boolean).join(" · "));
      const ago = `${stamp(c.created_at)} · ${span(c.created_at, nowMs)} ago`;
      const metaBeside = !meta || doc.getTextWidth(meta) <= textW - nameW - doc.getTextWidth(ago) - 18;
      const drop = metaBeside ? 0 : 11;
      const textH = 13 + drop + body.length * 12.5 + ending.length * 10 + 8;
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
      doc.text(who, textX, top + 4);
      set(8, MUTED);
      if (meta && metaBeside) doc.text(meta, textX + nameW + 8, top + 4);
      if (meta && !metaBeside) doc.text(doc.splitTextToSize(meta, textW)[0] as string, textX, top + 15);
      doc.text(ago, textX + textW, top + 4, { align: "right" });
      set(9.5, done ? MUTED : BODY);
      doc.text(body, textX, top + 18 + drop, { lineHeightFactor: 1.32 });
      if (ending.length) {
        set(7.5, MUTED);
        doc.text(ending, textX, top + 18 + drop + body.length * 12.5 + 2);
      }

      // Far right: a green check once resolved, an empty dashed circle while open.
      const cx = PAGE_W - M - RES_COL / 2;
      const cy = top + 1;
      if (done) {
        doc.setDrawColor(...GREEN);
        doc.setLineWidth(1.3);
        doc.circle(cx, cy, 7, "S");
        doc.line(cx - 3.2, cy + 0.2, cx - 0.9, cy + 2.6);
        doc.line(cx - 0.9, cy + 2.6, cx + 3.4, cy - 2.4);
        if (c.resolved_at) {
          set(6.5, MUTED);
          doc.text(new Date(c.resolved_at).toLocaleString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }), cx, cy + 17, { align: "center" });
        }
      } else {
        doc.setDrawColor(...RULE);
        doc.setLineWidth(1);
        doc.setLineDashPattern([2, 2], 0);
        doc.circle(cx, cy, 7, "S");
        doc.setLineDashPattern([], 0);
      }
      doc.setLineWidth(0.6);

      // Right: the photo, small, linking to the full one.
      if (c.photo_url) {
        const px = PAGE_W - M - RES_COL - 8 - THUMB;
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

      y = top + h + 2;
      rule(y, textX, PAGE_W - M);
      y += 14;
    }
    y += 6;
  }

  footer();
  return doc.output("arraybuffer");
}
