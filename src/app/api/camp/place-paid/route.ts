import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { placeAllPaid, placePaid } from "@/lib/camp/paid-later";

export const maxDuration = 120;

/**
 * The Worker asks this when a payment completes someone's balance ({ registration_id }),
 * and every hour with no id, for anyone checked in and paid in full who has no room yet.
 */
export async function POST(request: Request) {
  const secret = process.env.SW_API_ADMIN_SECRET ?? "";
  const given = (request.headers.get("authorization") ?? "").replace(/^Bearer /, "");
  const ok = secret.length > 0 && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return new NextResponse("Unauthorized", { status: 401 });
  const body = (await request.json().catch(() => ({}))) as { registration_id?: unknown };
  try {
    if (typeof body.registration_id === "string" && /^[0-9a-f-]{36}$/i.test(body.registration_id)) {
      return NextResponse.json({ room: await placePaid(body.registration_id) });
    }
    return NextResponse.json(await placeAllPaid());
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : "failed" }, { status: 500 });
  }
}
