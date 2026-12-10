import { describe, expect, it, vi } from "vitest";
import { listInbox } from "@/lib/camp/inbox";
import { sendBroadcast } from "@/lib/camp/broadcast";
import { textVersion } from "@/lib/camp/sms";
import { ACTOR, openCamp, paidUp } from "./helpers";

const sms = vi.hoisted(() => ({ sent: [] as string[] }));
vi.mock("@/lib/mnotify", async (original) => ({
  ...(await original<object>()),
  sendSMS: vi.fn(async (_to: string, text: string) => (sms.sent.push(text), true)),
}));

describe("a long message with photos", () => {
  it("is kept in each person's Inbox in full, and the text carries the start and a link", async () => {
    const { camp, roomTypeId } = await openCamp();
    const ama = await paidUp(camp, roomTypeId, { full_name: "Ama Reader", gender: "female" });
    const long = `Please read all of this. ${"Bring your Bible and a notebook. ".repeat(20)}`.trim();
    const photo = `https://media.example.com/camp-post-${crypto.randomUUID()}.jpg`;

    await sendBroadcast(ACTOR, camp, "all", long, "app", [photo]);

    expect(sms.sent[0]).toMatch(/Read the rest in Commune: https:\/\/.+\/me\/notifications/);
    const [item] = await listInbox(`attendee:${ama.id}`);
    expect(item.post).toEqual({ body: long, photos: [photo] });
    expect(item.url).toMatch(/\/me\/notifications\?open=/);
    expect(item.body.length).toBeLessThan(200);
    expect(textVersion(long, 1, "https://x/c")).toMatch(/Read the rest in Commune: https:\/\/x\/c$/);
    expect(textVersion("Short note", 0, "https://x/c")).toBe("Short note");
    await expect(sendBroadcast(ACTOR, camp, "all", long, "app", ["https://evil.example/a.jpg"])).rejects.toThrow(/photos again/);
  });
});
