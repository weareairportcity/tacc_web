import { execFile } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import { afterAll, describe, expect, it } from "vitest";
import { WORKER_DIR } from "../setup/constants";

// The down files must undo 0028 back to 0004 cleanly so all can apply again.
// Uses its own throwaway database, not the one the other tests share.

const dir = mkdtempSync(join(tmpdir(), "camp-migration-"));
afterAll(() => rmSync(dir, { recursive: true, force: true }));

// Async, so the test worker isn't blocked while wrangler runs.
const run = promisify(execFile);
const wrangler = async (...args: string[]) =>
  (
    await run("npx", ["wrangler", "d1", ...args, "--local", "--persist-to", dir], {
      cwd: WORKER_DIR,
      env: { ...process.env, CI: "1" },
    })
  ).stdout;

const apply = () => wrangler("migrations", "apply", "tacc");
const down = (name: string) => wrangler("execute", "tacc", "--file", `migrations-tacc/down/${name}.down.sql`);
const tables = async () => {
  const out = await wrangler(
    "execute", "tacc", "--json",
    "--command", "SELECT name FROM sqlite_master WHERE type = 'table' AND (name = 'camps' OR name LIKE 'camp\\_%' ESCAPE '\\') ORDER BY name",
  );
  return (JSON.parse(out)[0].results as { name: string }[]).map((r) => r.name);
};

describe("camp migrations", () => {
  it("apply, roll back and re-apply", { timeout: 300_000 }, async () => {
    const foundation = ["camp_audit_log", "camp_room_types", "camp_rooms", "camp_staff", "camps"];
    const registrations = [...foundation, "camp_payments", "camp_rate_limits", "camp_registrations"].sort();
    const groups = [...registrations, "camp_group_invites", "camp_group_members", "camp_groups"].sort();
    const assignments = [...groups, "camp_room_assignments"].sort();
    const refunds = [...assignments, "camp_refunds", "camp_room_sms"].sort();
    const places = [...refunds, "camp_room_type_places"].sort();
    const v2 = [...places, "camp_bulk_payments", "camp_daily_summaries", "camp_requests", "camp_saved_views"].sort();
    const leaders = [...v2, "camp_leader_codes"].sort();
    const feedback = [...leaders, "camp_feedback", "camp_feedback_invites"].sort();
    const cheaper = [...feedback, "camp_scan_counts"].sort();
    const logs = [...cheaper, "camp_access_log", "camp_active_days", "camp_presence"].sort();
    const notify = [...logs, "camp_notify_once", "camp_notify_prefs", "camp_push_subs", "camp_telegram_chats"].sort();
    const payExperience = [...notify, "camp_pay_experience"].sort();
    const appFirst = [...payExperience, "camp_sms_log"].sort();
    const teamApp = [...appFirst, "camp_team_app"].sort();
    const base = [...teamApp, "camp_inbox"].sort();
    const beforeComplaints = [...base, "camp_scheduled_sends"].sort();
    const beforeReads = [...beforeComplaints, "camp_complaints"].sort();
    const beforeSwitch = [...beforeReads, "camp_complaint_reads"].sort();
    const beforeBlocks = [...beforeSwitch, "camp_payment_switch"].sort();
    const beforePayouts = [...beforeBlocks, "camp_room_blocks"].sort();
    const beforeParts = [...beforePayouts, "camp_payouts"].sort();
    const beforeKeys = [...beforeParts, "camp_part_moves"].sort();
    const beforeSplit = [...beforeKeys, "camp_room_keys"].sort();
    const beforePractice = [...beforeSplit, "camp_key_rooms"].sort();
    const withPractice = [...beforePractice, "camp_practice_start"].sort();
    const withDismissals = [...withPractice, "camp_duplicate_dismissals"].sort();
    const beforePosts = [...withDismissals, "camp_key_owned_only", "camp_key_ops"].sort();
    const expected = [...beforePosts, "camp_posts", "camp_meals", "camp_meal_counts", "camp_attendance"].sort();
    await apply();
    expect(await tables()).toEqual(expected);

    await down("0061_camp_attendance");
    await down("0060_camp_coordinator_food");
    await down("0059_camp_food_codes");
    await down("0058_camp_meals");
    await down("0057_camp_key_back_on_leaving");
    await down("0055_camp_unpaid_loses_bed");
    await down("0054_camp_posts");
    await down("0053_camp_map_url");
    await down("0052_camp_registration_switch");
    await down("0051_camp_key_offline");
    expect(await tables()).toEqual(withDismissals);
    await down("0050_camp_duplicate_dismissals");
    expect(await tables()).toEqual(withPractice);
    await down("0048_camp_practice_start");
    expect(await tables()).toEqual(beforePractice);
    await down("0047_camp_half_day_reserved");
    await down("0046_camp_key_rooms");
    await down("0045_read_indexes");
    expect(await tables()).toEqual(beforeSplit);
    await down("0044_camp_key_gender");
    expect(await tables()).toEqual(beforeSplit);
    await down("0043_camp_key_distributors");
    expect(await tables()).toEqual(beforeKeys);
    await down("0042_camp_part_moves");
    expect(await tables()).toEqual(beforeParts);
    await down("0041_camp_payouts");
    expect(await tables()).toEqual(beforePayouts);
    await down("0040_camp_room_floor");
    expect(await tables()).toEqual(beforePayouts);
    await down("0039_camp_room_blocks");
    expect(await tables()).toEqual(beforeBlocks);
    await down("0038_camp_payment_switch");
    expect(await tables()).toEqual(beforeSwitch);
    await down("0037_camp_complaint_reads");
    expect(await tables()).toEqual(beforeReads);
    await down("0036_camp_complaints");
    expect(await tables()).toEqual(beforeComplaints);
    await down("0035_camp_scheduled_messages");
    expect(await tables()).toEqual(beforeComplaints);
    await down("0034_camp_arrival");
    expect(await tables()).toEqual(base);
    await down("0033_camp_places_paid_few");
    expect(await tables()).toEqual(base);
    await down("0032_camp_places_paid");
    expect(await tables()).toEqual(base);
    await down("0031_camp_room_type_subtext");
    expect(await tables()).toEqual(base);
    await down("0030_camp_places_total");
    expect(await tables()).toEqual(base);
    await down("0029_camp_details_required");
    expect(await tables()).toEqual(base);
    await down("0028_camp_medical");
    expect(await tables()).toEqual(base);
    await down("0027_camp_groups_inbox");
    expect(await tables()).toEqual(teamApp);
    await down("0026_camp_team_app");
    expect(await tables()).toEqual(appFirst);
    await down("0025_camp_app_first");
    expect(await tables()).toEqual(payExperience);
    await down("0024_camp_pay_experience");
    expect(await tables()).toEqual(notify);
    await down("0023_camp_shirts_switch");
    expect(await tables()).toEqual(notify);
    await down("0022_camp_notifications");
    expect(await tables()).toEqual(logs);
    await down("0021_camp_expresspay");
    expect(await tables()).toEqual(logs);
    await down("0020_camp_logs");
    expect(await tables()).toEqual(cheaper);
    await down("0019_camp_help_phone");
    expect(await tables()).toEqual(cheaper);
    await down("0018_camp_cheaper_reads");
    expect(await tables()).toEqual(feedback);
    await down("0017_camp_groups_link_only");
    expect(await tables()).toEqual(feedback);
    await down("0016_camp_gender_change");
    expect(await tables()).toEqual(feedback);
    await down("0015_camp_shirt_rule");
    expect(await tables()).toEqual(feedback);
    await down("0014_camp_feedback");
    expect(await tables()).toEqual(leaders);
    await down("0013_camp_checkout_url");
    expect(await tables()).toEqual(leaders);
    await down("0012_camp_leader_codes");
    expect(await tables()).toEqual(v2);

    await down("0011_camp_v2");
    expect(await tables()).toEqual(places);

    await down("0010_camp_photos");
    expect(await tables()).toEqual(places);
    await down("0009_camp_places_left");
    expect(await tables()).toEqual(refunds);
    await down("0008_camp_refunds");
    expect(await tables()).toEqual(assignments);
    await down("0007_camp_room_assignments");
    expect(await tables()).toEqual(groups);
    await down("0006_camp_groups");
    expect(await tables()).toEqual(registrations);
    await down("0005_camp_registrations");
    expect(await tables()).toEqual(foundation);
    await down("0004_camp_foundation");
    expect(await tables()).toEqual([]);

    await apply();
    expect(await tables()).toEqual(expected);
  });
});
