import { putMedia, query } from "@/lib/cf";
import { MAX_PHOTOS } from "./sms";
import { CampError } from "./types";

/**
 * Coordinators' long messages and photos (camp_posts). Photos are shrunk on the
 * phone, stored in R2 under an unguessable name, and shown in people's Inbox.
 */

const PHOTO = /^https?:\/\/[^\s"']+\/camp-post-[0-9a-f-]{36}\.jpg$/;
const MAX_BYTES = 700 * 1024;

export const postLink = (slug: string) =>
  `${process.env.CAMP_PUBLIC_URL?.trim().replace(/\/+$/, "") || "https://commune.theairportcitychurch.com"}/camps/${slug}/me/notifications`;

export function checkPhotos(photos: unknown): string[] {
  const list = Array.isArray(photos) ? photos.map(String) : [];
  if (list.length > MAX_PHOTOS) throw new CampError(`Up to ${MAX_PHOTOS} photos.`);
  if (!list.every((u) => PHOTO.test(u))) throw new CampError("Add the photos again.");
  return list;
}

export async function uploadPostPhoto(bytes: Uint8Array) {
  if (bytes.length > MAX_BYTES) throw new CampError("That photo is too large.");
  if (bytes[0] !== 0xff || bytes[1] !== 0xd8) throw new CampError("That doesn't look like a photo.");
  return putMedia(`camp-post-${crypto.randomUUID()}.jpg`, bytes, "image/jpeg");
}

export type Post = { body: string; photos: string[] };

export async function postsById(ids: string[]) {
  const out = new Map<string, Post>();
  const unique = [...new Set(ids)].slice(0, 90);
  if (!unique.length) return out;
  const rows = await query<{ id: string; body: string; photos_json: string }>(
    "app",
    `SELECT id, body, photos_json FROM camp_posts WHERE id IN (${unique.map(() => "?").join(",")})`,
    unique,
  );
  for (const r of rows) out.set(r.id, { body: r.body, photos: JSON.parse(r.photos_json) as string[] });
  return out;
}
