import { timingSafeEqual } from "node:crypto";
import { revalidatePath } from "next/cache";
import { NextResponse } from "next/server";
import { finishRoomMoves } from "@/lib/camp/requests";

/**
 * The Worker calls this with the admin secret when Moolre has confirmed the money
 * for a downgrade (workers/soulwinning/src/camp-payouts.ts).
 */
export async function POST(request: Request) {
  const secret = process.env.SW_API_ADMIN_SECRET ?? "";
  const given = Buffer.from((request.headers.get("authorization") ?? "").replace(/^Bearer /, ""));
  const ok = secret.length > 0 && given.length === Buffer.byteLength(secret) && timingSafeEqual(given, Buffer.from(secret));
  if (!ok) return new NextResponse("Unauthorized", { status: 401 });
  try {
    const moved = await finishRoomMoves();
    if (moved.length) revalidatePath("/admin/camp", "layout");
    return NextResponse.json({ moved: moved.length });
  } catch (err) {
    console.error("finish moves failed", err);
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
