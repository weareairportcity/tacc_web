/**
 * iPhone launch images for the installed Commune app: the logo on the app's background, shown by
 * the phone itself while the app opens (it can only show a still picture, so the animated logo
 * takes over once the first page arrives, see src/app/camps/[slug]/app/route.ts).
 * Run: npx tsx scripts/make-launch-images.ts   (writes public/commune/launch/*.png)
 * Keep DEVICES in step with src/app/camps/layout.tsx (it imports this list).
 */
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { LAUNCH_DEVICES } from "../src/lib/camp/launch-devices";

const BACKGROUND = "#fafaf9";
const logo = (px: number) => `
<svg xmlns="http://www.w3.org/2000/svg" width="${px}" height="${px}" viewBox="0 0 48 48">
  <rect width="48" height="48" rx="12" fill="#0c0a09"/>
  <circle cx="11.5" cy="20" r="3.2" fill="#fff"/><circle cx="19.8" cy="16.5" r="3.2" fill="#fff"/>
  <circle cx="28.2" cy="16.5" r="3.2" fill="#3ba6f1"/><circle cx="36.5" cy="20" r="3.2" fill="#fff"/>
  <path d="M9 27.5Q24 40.5 39 27.5" fill="none" stroke="#fff" stroke-width="3.8" stroke-linecap="round"/>
</svg>`;

async function main() {
  mkdirSync("public/commune/launch", { recursive: true });
  for (const d of LAUNCH_DEVICES) {
    const w = d.width * d.ratio;
    const h = d.height * d.ratio;
    const size = Math.round(Math.min(w, h) * 0.24);
    await sharp({ create: { width: w, height: h, channels: 3, background: BACKGROUND } })
      .composite([{ input: Buffer.from(logo(size)), left: Math.round((w - size) / 2), top: Math.round((h - size) / 2) }])
      .png({ compressionLevel: 9, palette: true })
      .toFile(`public/commune/launch/${w}x${h}.png`);
    console.log(`${w}x${h}`);
  }
}
main();
