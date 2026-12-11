import { batch } from "@/lib/cf";
import { auditStatement } from "@/lib/camp/audit";
import { requireCampRole } from "@/lib/camp/auth";
import { ID, getCamp } from "@/lib/camp/camps";
import { listComplaints } from "@/lib/camp/complaints";
import { complaintsPdf, smallPhotos } from "@/lib/camp/complaints-pdf";
import { scopeFor } from "@/lib/camp/reports";
import { CampError } from "@/lib/camp/types";

/** Complaints › Export all as PDF: every complaint this person can see, open first. Logged. */
export async function GET(request: Request, { params }: { params: Promise<{ campId: string }> }) {
  let staff;
  try {
    staff = await requireCampRole("coordinator", "leader");
  } catch (err) {
    if (err instanceof CampError) return new Response(err.message, { status: 403 });
    throw err;
  }
  const { campId } = await params;
  const camp = ID.test(campId) ? await getCamp(campId) : null;
  if (!camp || (staff.role === "leader" && camp.status === "draft")) return new Response("Not found", { status: 404 });
  const rows = await listComplaints(camp.id, scopeFor(staff));
  const photos = await smallPhotos(rows, new URL(request.url).origin);
  await batch("app", [
    auditStatement({ actor: staff.email, campId: camp.id, action: "complaints.export", entity: "camp", entityId: camp.id, after: { count: rows.length } }),
  ]);
  const day = new Date().toISOString().slice(0, 10);
  return new Response(new Uint8Array(complaintsPdf(camp, rows, photos, staff.email)), {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${camp.slug}-complaints-${day}.pdf"`,
      "Cache-Control": "no-store",
    },
  });
}
