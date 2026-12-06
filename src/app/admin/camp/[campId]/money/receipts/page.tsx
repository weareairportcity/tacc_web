import { redirect } from "next/navigation";

/** Receipts now live on Money, one tab per provider. Old links and bookmarks land there with their filters. */
export default async function ReceiptsPage({
  params,
  searchParams,
}: {
  params: Promise<{ campId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { campId } = await params;
  const qs = new URLSearchParams(Object.entries(await searchParams).flatMap(([k, v]) => (typeof v === "string" ? [[k, v]] : []))).toString();
  redirect(`/admin/camp/${encodeURIComponent(campId)}/money${qs ? `?${qs}` : ""}`);
}
