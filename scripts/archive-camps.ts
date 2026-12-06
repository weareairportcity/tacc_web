/**
 * Hides Test Camp 2 and Therefore Are Saints from /camps. Direct links still work.
 *
 *   npx tsx --env-file=.env.local scripts/archive-camps.ts --yes
 */
import { getCampBySlug, listCamps, listPublicCamps, updateCamp } from "@/lib/camp/camps";

const ACTOR = "support@theairportcitychurch.com";
const SLUGS = ["test-camp-2", "therefore-are-saints"] as const;

if (!process.argv.includes("--yes")) {
  throw new Error("Refusing to run without --yes.");
}

async function main() {
  const camps = await listCamps();
  for (const slug of SLUGS) {
    const camp = camps.find((c) => c.slug === slug);
    if (!camp) {
      console.log(`Not found: ${slug}`);
      continue;
    }
    if (camp.status === "archived") {
      console.log(`Already archived: ${camp.name} (${slug})`);
      continue;
    }
    await updateCamp(ACTOR, camp.id, {
      name: camp.name,
      venue: camp.venue,
      starts_on: camp.starts_on,
      ends_on: camp.ends_on,
      registration_opens_on: camp.registration_opens_on,
      registration_closes_on: camp.registration_closes_on,
      payment_due_on: camp.payment_due_on,
      roommate_deadline_on: camp.roommate_deadline_on,
      fee_bps: camp.fee_bps,
      momo_fee_bps: camp.momo_fee_bps,
      status: "archived",
    });
    console.log(`Archived ${camp.name} (${slug}) was ${camp.status}`);
  }

  const listed = await listPublicCamps();
  console.log("On /camps:", listed.map((c) => `${c.name} (${c.slug})`).join(", ") || "(none)");
  for (const slug of SLUGS) {
    const camp = await getCampBySlug(slug);
    console.log(`Link /camps/${slug}:`, camp ? `${camp.name} · ${camp.status}` : "missing");
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
