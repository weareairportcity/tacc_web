import { NextResponse } from "next/server";
import { campOrigin } from "@/lib/camp/origin";
import { campAndAttendee } from "@/lib/camp/session";
import { makeToken } from "@/lib/camp/tokens";

/** "Give feedback" on the closed screen: signs them in if needed, then on to their own feedback link. */
export async function GET(_request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { camp, me } = await campAndAttendee(slug);
  const origin = await campOrigin();
  if (!camp) return NextResponse.redirect(`${origin}/camps`);
  const home = `/camps/${camp.slug}`;
  if (!me) return NextResponse.redirect(`${origin}${home}/sign-in?next=${encodeURIComponent(`${home}/feedback`)}`);
  if (me.status === "cancelled") return NextResponse.redirect(`${origin}${home}`);
  return NextResponse.redirect(`${origin}${home}/feedback/${makeToken("feedback", me.id)}`);
}
