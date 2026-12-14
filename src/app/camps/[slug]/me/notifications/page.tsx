import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { listInbox } from "@/lib/camp/inbox";
import { campClosed } from "@/lib/camp/types";
import { campAndAttendee } from "@/lib/camp/session";
import { Intro } from "@/components/camp/subpage";
import { InboxList } from "@/components/camp/inbox/InboxList";
import { MarkRead } from "@/components/camp/inbox/MarkRead";
import { PayBalance } from "@/components/camp/PayBalance";
import { markInboxReadAction } from "../../actions";

export const metadata: Metadata = { title: "Inbox" };

/** An attendee's notifications: every app notification sent to them, to open again later. */
export default async function MyNotificationsPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ open?: string }> }) {
  const { slug } = await params;
  const { open } = await searchParams;
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  if (!me) redirect(`/camps/${camp.slug}`);
  const items = await listInbox(`attendee:${me.id}`);
  const unread = items.filter((i) => !i.read_at).length;
  const balance = me.price_pesewas - me.paid_pesewas;
  return (
    <div className="flex flex-col gap-6">
      <PayBalance slug={camp.slug} balance={balance} cancelled={me.status === "cancelled" || campClosed(camp)} />
      <Intro
        slug={camp.slug}
        title="Inbox"
      >
        Everything Commune has sent to your phone, newest first. Tap one to read it all.
      </Intro>
      <InboxList items={items} open={open} />
      <MarkRead action={markInboxReadAction.bind(null, camp.slug)} unread={unread} />
    </div>
  );
}
