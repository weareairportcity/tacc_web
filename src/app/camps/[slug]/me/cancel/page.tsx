import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { listMyRequests } from "@/lib/camp/requests";
import { campClosed } from "@/lib/camp/types";
import { campAndAttendee } from "@/lib/camp/session";
import { Intro } from "@/components/camp/subpage";
import { PayBalance } from "@/components/camp/PayBalance";
import { CancelForm } from "./CancelForm";
import { refundsClosed } from "@/lib/camp/refund-window";

export const metadata: Metadata = { title: "Cancel" };

/** Cancelling, asking for money back, and the refund policy. */
export default async function CancelPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  if (!me) redirect(`/camps/${camp.slug}`);
  if (campClosed(camp)) redirect(`/camps/${camp.slug}/me`);
  const waiting = (await listMyRequests(me)).find((r) => r.kind === "refund" && r.status === "pending");
  const cancelled = me.status === "cancelled";
  const balance = me.price_pesewas - me.paid_pesewas;
  const closed = refundsClosed(camp);
  return (
    <div className="flex flex-col gap-6">
      <PayBalance slug={camp.slug} balance={balance} cancelled={cancelled} />
      <Intro
        slug={camp.slug}
        title={
          cancelled && closed ? (
            <>
              Refunds are <span className="text-cyan-edge">closed</span>
            </>
          ) : cancelled ? (
            <>
              Ask for a <span className="text-cyan-edge">refund</span>
            </>
          ) : (
            <>
              Can&apos;t <span className="text-cyan-edge">come</span>?
            </>
          )
        }
      >
        {closed && me.paid_pesewas > 0
          ? "The time to withdraw and ask for a refund has passed. If you need to talk about your money, please speak to a coordinator."
          : "Tell us what you'd like. We'll text you when a coordinator has looked at it."}
      </Intro>
      <CancelForm
        slug={camp.slug}
        paid={me.paid_pesewas}
        cancelled={cancelled}
        refundsClosed={closed}
        waiting={waiting ? { id: waiting.id, amount: waiting.amount_pesewas ?? 0 } : null}
      />
      {!closed && <section className="flex flex-col gap-2.5 rounded-2xl bg-stone-rail p-5">
        <h2 className="font-display text-xl tracking-[-0.017em]">Good to know</h2>
        <ul className="flex list-disc flex-col gap-2 pl-5 text-[15px] leading-relaxed">
          <li>A coordinator looks at each request and decides.</li>
          <li>
            <strong className="font-semibold">Refunds are sent to the number that paid</strong>{" "}(or the card), in 1 to 5 working days. If a friend paid for you, it goes back to
            them.
          </li>
          <li>The payment fee you paid can&apos;t be given back.</li>
        </ul>
      </section>}
    </div>
  );
}
