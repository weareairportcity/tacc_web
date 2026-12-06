import { notFound, redirect } from "next/navigation";
import { campAndAttendee } from "@/lib/camp/session";

/** Old SMS links pointed here. Pay sits first on home; hashes are dropped on HTTP redirects. */
export default async function PayShortcutPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  const dest = `/camps/${camp.slug}/me`;
  if (me) redirect(dest);
  redirect(`/camps/${camp.slug}/sign-in?next=${encodeURIComponent(dest)}`);
}