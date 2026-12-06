import { execFile } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { google } from "googleapis";
import { listNotes, listOriginals } from "../src/lib/grace/drive";
import { buildPhotoZip } from "../src/app/Grace-in-Continuity/wall/zip";

/**
 * The wall's "Export photos" zip, made locally straight from Drive (no server
 * in between, so no response-size limit on the originals).
 *
 *   npx tsx --env-file=.env.local scripts/export-grace-photos-zip.ts [out.zip]
 */

const run = promisify(execFile);
const OUT = process.argv[2] ?? "Grace in Continuity - Photos.zip";

const auth = new google.auth.OAuth2(
  process.env.GOOGLE_DRIVE_CLIENT_ID,
  process.env.GOOGLE_DRIVE_CLIENT_SECRET,
);
auth.setCredentials({ refresh_token: process.env.GOOGLE_DRIVE_REFRESH_TOKEN });

// The zip builder fetches by URL; here a "drive:<id>" URL means that file's bytes.
// Downloads go through curl: Node's own connections to Google keep dropping
// on this machine, while curl (with its retries) gets through.
globalThis.fetch = (async (input: string) => {
  const id = String(input).replace(/^drive:/, "");
  const { token } = await auth.getAccessToken();
  const dir = mkdtempSync(join(tmpdir(), "grace-"));
  const file = join(dir, "photo");
  try {
    const { stdout } = await run("curl", [
      "-sS", "--retry", "8", "--retry-all-errors", "--retry-delay", "3", "--max-time", "300",
      "-H", `Authorization: Bearer ${token}`,
      "-o", file, "-w", "%{http_code}",
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(id)}?alt=media`,
    ]);
    const status = Number(stdout.trim());
    console.log(`  ${status} ${id}`);
    return new Response(status === 200 ? readFileSync(file) : null, { status });
  } catch (err) {
    console.log(`  failed ${id}: ${(err as Error).message.split("\n").pop()}`);
    throw err;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}) as typeof fetch;

async function main() {
  console.log("Listing notes…");
  const notes = await listNotes();
  console.log("Listing originals…");
  const originals = await listOriginals(notes.map((n) => n.id));
  console.log(`${notes.length} notes`);

  let last = -1;
  const blob = await buildPhotoZip(
    notes.map(({ id, name, letter, sentAt, previewIds }) => {
      const files = originals.get(id) ?? [];
      return {
        name,
        letter,
        sentAt,
        photos: Array.from({ length: Math.max(files.length, previewIds.length) }, (_, i) => ({
          originalUrl: files[i] ? `drive:${files[i].id}` : null,
          originalName: files[i]?.name ?? null,
          previewUrl: previewIds[i] ? `drive:${previewIds[i]}` : null,
        })),
      };
    }),
    (f) => {
      const pct = Math.floor(f * 10) * 10;
      if (pct !== last) console.log(`${(last = pct)}%`);
    },
  );
  writeFileSync(OUT, Buffer.from(await blob.arrayBuffer()));
  console.log(`Wrote ${OUT} (${(blob.size / 1024 / 1024).toFixed(1)} MB)`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
