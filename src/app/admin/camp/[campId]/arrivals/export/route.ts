import { batch } from "@/lib/cf";
import { campDays } from "@/lib/camp/arrival";
import { listArrivals } from "@/lib/camp/arrivals";
import { arrivalsCsv, arrivalsPdf, type ArrivalsView } from "@/lib/camp/arrivals-export";
import { auditStatement } from "@/lib/camp/audit";
import { requireCampRole } from "@/lib/camp/auth";
import { ID, getCamp } from "@/lib/camp/camps";
import { csvResponse } from "@/lib/camp/csv";
import { CampError } from "@/lib/camp/types";

/** Coordinators: the open Arrivals tab as CSV or PDF (?tab=<date>|transport|unanswered&format=csv|pdf). Logged. */
export async function GET(request: Request, { params }: { params: Promise<{ campId: string }> }) {
  let staff;
  try {
    staff = await requireCampRole("coordinator");
  } catch (err) {
    if (err instanceof CampError) return new Response(err.message, { status: 403 });
    throw err;
  }
  const { campId } = await params;
  const camp = ID.test(campId) ? await getCamp(campId) : null;
  if (!camp) return new Response("Not found", { status: 404 });
  const url = new URL(request.url);
  const tab = url.searchParams.get("tab") ?? "";
  const format = url.searchParams.get("format") === "pdf" ? "pdf" : "csv";
  const days = campDays(camp);
  const day = days.find((d) => d.date === tab);
  const view: ArrivalsView = tab === "transport" ? { kind: "transport" } : tab === "unanswered" ? { kind: "unanswered" } : day ? { kind: "day", ...day } : { kind: "transport" };
  const people = await listArrivals(camp.id);
  const part = view.kind === "day" ? view.name.toLowerCase().replace(/[^a-z0-9]+/g, "-") : view.kind;
  const filename = `${camp.slug}-arrivals-${part}.${format}`;
  await batch("app", [
    auditStatement({ actor: staff.email, campId: camp.id, action: "arrivals.export", entity: "camp", entityId: camp.id, after: { tab: part, format } }),
  ]);
  if (format === "csv") return csvResponse(arrivalsCsv(people, days, view), filename);
  return new Response(new Uint8Array(arrivalsPdf(camp, people, days, view, staff.email)), {
    headers: { "Content-Type": "application/pdf", "Content-Disposition": `attachment; filename="${filename}"`, "Cache-Control": "no-store" },
  });
}
