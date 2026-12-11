import { batch } from "@/lib/cf";
import { auditStatement } from "@/lib/camp/audit";
import { requireCampRole } from "@/lib/camp/auth";
import { ID, getCamp } from "@/lib/camp/camps";
import { listComplaints } from "@/lib/camp/complaints";
import { CATEGORY_WORDS } from "@/lib/camp/complaints-shared";
import { complaintsPdf, smallPhotos, type ComplaintsAudience } from "@/lib/camp/complaints-pdf";
import { scopeFor } from "@/lib/camp/reports";
import { CampError } from "@/lib/camp/types";

/**
 * Complaints › Export: a PDF of what this person can see. ?category=room|other
 * keeps one kind; ?ids=a,b keeps the ones ticked; ?for=facility leaves out
 * who reported them (for facility managers), in-house otherwise. Logged.
 */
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
  const url = new URL(request.url);
  const category = url.searchParams.get("category");
  const kind = category === "room" || category === "other" ? category : null;
  const ids = new Set((url.searchParams.get("ids") ?? "").split(",").filter((id) => ID.test(id)));
  const audience: ComplaintsAudience = url.searchParams.get("for") === "facility" ? "facility" : "inhouse";

  const rows = (await listComplaints(camp.id, scopeFor(staff))).filter((c) => (!kind || c.category === kind) && (!ids.size || ids.has(c.id)));
  const photos = await smallPhotos(rows, url.origin);
  const title = `${ids.size ? "Selected " : ""}${kind ? `${CATEGORY_WORDS[kind]} complaints` : "Complaints"}`.replace(/^Selected (\w)/, (_, c: string) => `Selected ${c.toLowerCase()}`);
  await batch("app", [
    auditStatement({ actor: staff.email, campId: camp.id, action: "complaints.export", entity: "camp", entityId: camp.id, after: { count: rows.length, category: kind ?? "all", selected: ids.size || undefined, for: audience } }),
  ]);
  const day = new Date().toISOString().slice(0, 10);
  const name = [camp.slug, kind ? `${kind}-complaints` : "complaints", audience === "facility" ? "facility" : null, day].filter(Boolean).join("-");
  return new Response(new Uint8Array(complaintsPdf(camp, rows, photos, staff.email, new Date(), { title, audience })), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${name}.pdf"`, "Cache-Control": "no-store" },
  });
}
