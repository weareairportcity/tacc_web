import JSZip from "jszip";
import { formatInTimeZone } from "date-fns-tz";

// The photo archive: every photo loose at the top of one zip (no folders),
// named so they sort by note, plus photos.csv saying whose each one is and
// carrying their letter. Originals where Drive hands them over; the wall
// preview stands in for any that won't come through, and the CSV says so.

export type ZipPhoto = { originalUrl: string | null; originalName: string | null; previewUrl: string | null };
export type ZipNote = { name: string; letter: string; sentAt: string; photos: ZipPhoto[] };

// Safe on Windows, macOS and phones alike.
const safe = (name: string) =>
  name
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 60) || "Unnamed";

const csvCell = (value: string | number) => {
  const s = String(value);
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

async function download(url: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`${url}: ${res.status}`);
  return res.blob();
}

export async function buildPhotoZip(notes: ZipNote[], onProgress: (f: number) => void) {
  // Oldest first, so note 001 is the first one sent.
  const ordered = [...notes].sort((a, b) => a.sentAt.localeCompare(b.sentAt));
  const pad = String(ordered.length).length < 3 ? 3 : String(ordered.length).length;

  const jobs = ordered.flatMap((note, n) =>
    note.photos.map((photo, p) => ({ note, n, photo, p })),
  );
  const rows: (string | number)[][] = [];
  const zip = new JSZip();
  let done = 0;

  async function run(job: (typeof jobs)[number]) {
    const { note, n, photo, p } = job;
    let blob: Blob | null = null;
    let source = "Original";
    let ext = photo.originalName?.match(/\.([a-z0-9]{2,5})$/i)?.[1]?.toLowerCase() ?? "jpg";
    if (photo.originalUrl) blob = await download(photo.originalUrl).catch(() => null);
    if (!blob && photo.previewUrl) {
      blob = await download(photo.previewUrl).catch(() => null);
      source = "Wall preview (original could not be fetched)";
      ext = "jpg";
    }
    const fileName = `${String(n + 1).padStart(pad, "0")} - ${safe(note.name)} - ${p + 1}.${ext}`;
    if (blob) zip.file(fileName, blob);
    rows.push([
      blob ? fileName : "(missing)",
      n + 1,
      note.name,
      p + 1,
      note.photos.length,
      formatInTimeZone(note.sentAt, "Africa/Accra", "yyyy-MM-dd HH:mm"),
      blob ? source : "Missing — neither the original nor the preview could be fetched",
      note.letter,
    ]);
    onProgress((++done / jobs.length) * 0.9);
  }

  // A few at a time: quick, without opening dozens of 10 MB downloads at once.
  const queue = [...jobs];
  await Promise.all(
    Array.from({ length: 4 }, async () => {
      for (let job = queue.shift(); job; job = queue.shift()) await run(job);
    }),
  );
  if (jobs.length && !rows.some((r) => r[0] !== "(missing)")) {
    throw new Error("No photo could be downloaded");
  }

  rows.sort((a, b) => Number(a[1]) - Number(b[1]) || Number(a[3]) - Number(b[3]));
  const header = ["File name", "Note #", "Name", "Photo #", "Photos in note", "Sent (Accra time)", "Source", "Letter"];
  // BOM so Excel reads names and letters as UTF-8.
  const csv = "﻿" + [header, ...rows].map((r) => r.map(csvCell).join(",")).join("\r\n") + "\r\n";
  zip.file("photos.csv", csv);

  // Photos are already compressed; storing them keeps the zip quick to make.
  const blob = await zip.generateAsync({ type: "blob", compression: "STORE" }, (m) =>
    onProgress(0.9 + (m.percent / 100) * 0.1),
  );
  return blob;
}
