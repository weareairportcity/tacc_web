import { NextResponse } from "next/server";
import { currentRole } from "@/lib/grace/auth";
import { fetchOriginal } from "@/lib/grace/drive";

/** Untouched original photos, streamed from Drive for the admin's zip export only. */

const DRIVE_ID = /^[\w-]{10,100}$/;

export async function GET(request: Request) {
  if ((await currentRole()) !== "admin") {
    return NextResponse.json({ error: "Only the admin code can export photos." }, { status: 403 });
  }
  const id = new URL(request.url).searchParams.get("id");
  if (!id || !DRIVE_ID.test(id)) {
    return NextResponse.json({ error: "Photo not found." }, { status: 404 });
  }

  const original = await fetchOriginal(id);
  if (!original?.body) return NextResponse.json({ error: "Photo not found." }, { status: 404 });

  return new Response(original.body, {
    headers: {
      "Content-Type": original.mimeType,
      "Cache-Control": "private, max-age=31536000, immutable",
    },
  });
}
