import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ID } from "@/lib/camp/camps";
import { NoAccess, pageStaff } from "../../../access";
import { BulkPaid, type BulkPaidFrom } from "./BulkPaid";

export const metadata: Metadata = { title: "Payment" };

const FROM_VALUES = new Set<BulkPaidFrom>(["people", "money", "history", "pay", "report"]);

function resolveFrom(raw: string | undefined, leader: boolean, pastor: boolean, reference: string, orderId: string | undefined): BulkPaidFrom {
  if (raw && FROM_VALUES.has(raw as BulkPaidFrom)) return raw as BulkPaidFrom;
  if (leader) return "people";
  if (pastor) return "report";
  if (reference && !orderId) return "money";
  return "people";
}

/** Where expressPay sends a coordinator or leader back after paying for several people (?order-id=…&token=…). */
export default async function BulkPaidPage({
  params,
  searchParams,
}: {
  params: Promise<{ campId: string }>;
  searchParams: Promise<{ reference?: string; "order-id"?: string; from?: string }>;
}) {
  const staff = await pageStaff("coordinator", "leader", "pastor");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();
  const q = await searchParams;
  const reference = String(q.reference ?? q["order-id"] ?? "");
  const from = resolveFrom(q.from, staff.role === "leader", staff.role === "pastor", q.reference ?? "", q["order-id"]);
  return <BulkPaid campId={campId} reference={reference} leader={staff.role === "leader"} pastor={staff.role === "pastor"} from={from} />;
}