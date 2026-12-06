/**
 * Creates "Until the Spirit Be Poured" (10–13 Dec 2026) with the EYC '26 logo
 * and the five room types, and deletes Test Camp 2 attendees only.
 *
 *   npx tsx --env-file=.env.local scripts/setup-until-the-spirit.ts --yes
 */
import { readFileSync } from "node:fs";
import { createCamp, listCamps, setCampPhoto, setHelpPhone } from "@/lib/camp/camps";
import { createRoomType } from "@/lib/camp/rooms";
import { batch, putMedia, query } from "@/lib/cf";

const ACTOR = "support@theairportcitychurch.com";
const NAME = "Until the Spirit Be Poured";
const TEST_CAMP = "test-camp-2";
const LOGO = process.env.EYC_LOGO ?? "/tmp/eyc26/logo.png";
const ROOM_TYPES = [
  { name: "Two in a room with AC", capacity: 2, price_pesewas: 160_000 },
  { name: "Two in a room with fan", capacity: 2, price_pesewas: 120_000 },
  { name: "6 in a room with AC", capacity: 6, price_pesewas: 75_000 },
  { name: "6 in a room with fan", capacity: 6, price_pesewas: 50_000 },
  { name: "8 in a room with fan", capacity: 8, price_pesewas: 30_000 },
] as const;

if (!process.argv.includes("--yes")) {
  throw new Error("Refusing to run without --yes (this deletes Test Camp 2 attendees).");
}

async function wipeTestCamp2() {
  const camp = (await listCamps()).find((c) => c.slug === TEST_CAMP || c.name === "Test Camp 2");
  if (!camp) {
    console.log("Test Camp 2 not found; nothing to wipe.");
    return;
  }
  const [{ n }] = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_registrations WHERE camp_id = ?", [camp.id]);
  console.log(`Test Camp 2 attendees before wipe: ${n}`);
  const inCamp = "SELECT id FROM camp_registrations WHERE camp_id = ?";
  await batch("app", [
    { sql: "DELETE FROM camp_feedback_invites WHERE camp_id = ?", params: [camp.id] },
    { sql: `DELETE FROM camp_group_invites WHERE registration_id IN (${inCamp})`, params: [camp.id] },
    { sql: `DELETE FROM camp_group_members WHERE registration_id IN (${inCamp})`, params: [camp.id] },
    { sql: "DELETE FROM camp_groups WHERE camp_id = ?", params: [camp.id] },
    { sql: `DELETE FROM camp_room_assignments WHERE registration_id IN (${inCamp})`, params: [camp.id] },
    { sql: "DELETE FROM camp_requests WHERE camp_id = ?", params: [camp.id] },
    { sql: "DELETE FROM camp_bulk_payments WHERE camp_id = ?", params: [camp.id] },
    { sql: "DELETE FROM camp_registrations WHERE camp_id = ?", params: [camp.id] },
  ]);
  const [{ left }] = await query<{ left: number }>("app", "SELECT COUNT(*) AS left FROM camp_registrations WHERE camp_id = ?", [camp.id]);
  const others = await query<{ n: number }>("app", "SELECT COUNT(*) AS n FROM camp_registrations WHERE camp_id <> ?", [camp.id]);
  console.log(`Test Camp 2 attendees after wipe: ${left}. Other camps untouched: ${others[0]?.n ?? 0} registrations.`);
}

async function main() {
  await wipeTestCamp2();

  const existing = (await listCamps()).find((c) => c.slug === "until-the-spirit-be-poured" || c.name === NAME);
  if (existing) {
    console.log(`Camp already exists: ${existing.slug} (${existing.id}). Updating logo and rooms.`);
    await finish(existing.id, existing.slug);
    return;
  }

  const id = await createCamp(ACTOR, {
    name: NAME,
    venue: "Anagkazo Bible School",
    starts_on: "2026-12-10",
    ends_on: "2026-12-13",
    registration_opens_on: "2026-11-15",
    registration_closes_on: "2026-12-09",
    payment_due_on: "2026-12-10",
    roommate_deadline_on: "2026-12-08",
    fee_bps: 250,
    momo_fee_bps: 150,
    status: "open",
  });
  const camp = (await listCamps()).find((c) => c.id === id);
  if (!camp) throw new Error("Created camp missing from list.");
  console.log(`Created ${camp.name} → ${camp.slug} (${camp.id})`);
  await setHelpPhone(ACTOR, camp.id, "0550076503");
  await finish(camp.id, camp.slug);
}

async function finish(campId: string, slug: string) {
  const body = readFileSync(LOGO);
  const url = await putMedia(`camp-${slug}-logo-${Date.now()}.png`, body, "image/png");
  console.log(`logo: ${url}`);
  await setCampPhoto(ACTOR, campId, "logo", url, "");

  const existing = await query<{ name: string; id: string }>("app", "SELECT id, name FROM camp_room_types WHERE camp_id = ?", [campId]);
  const byName = new Map(existing.map((r) => [r.name, r.id]));
  for (const type of ROOM_TYPES) {
    const id = byName.get(type.name) ?? (await createRoomType(ACTOR, campId, { name: type.name, price_pesewas: type.price_pesewas, capacity: type.capacity }));
    console.log(`Room type ${type.name}: ${id} · GHS ${type.price_pesewas / 100}`);
  }

  console.log(`Share: https://commune.theairportcitychurch.com/camps/${slug}`);
  console.log(`Register: https://commune.theairportcitychurch.com/camps/${slug}/register`);
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
