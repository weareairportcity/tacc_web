import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { getCampBySlug } from "@/lib/camp/camps";
import { formatCedis } from "@/lib/camp/money";
import { getRegistration } from "@/lib/camp/registrations";
import { campClosed } from "@/lib/camp/types";
import { readToken } from "@/lib/camp/tokens";
import { CampBackLink, CampBanner } from "@/components/camp/photos";
import { formatDate, headlineClass } from "@/components/camp/ui";
import { PayForSomeone } from "./PayForSomeone";
import { RoomFullCard } from "@/components/camp/RoomFullCard";
import { roomFullness } from "@/lib/camp/room-full";
import { PaymentsPaused } from "@/components/camp/PaymentsPaused";
import { getPaymentProvider } from "@/lib/camp/payment-switch";

export const metadata: Metadata = { title: "Pay for camp" };

/** A pay link a parent or sponsor opens without signing in. It pays this one registration only. */
export default async function PayLinkPage({ params }: { params: Promise<{ slug: string; token: string }> }) {
  const { slug, token } = await params;
  const camp = await getCampBySlug(slug);
  const id = readToken("pay", token);
  const reg = camp && id ? await getRegistration(id) : null;
  if (!camp || !reg || reg.camp_id !== camp.id) notFound();
  const first = reg.full_name.split(" ")[0];
  const balance = reg.price_pesewas - reg.paid_pesewas;
  const provider = await getPaymentProvider();
  const full = await roomFullness(reg);

  return (
    <div className="flex flex-col gap-3">
    <CampBackLink href={`/camps/${camp.slug}`} camp={camp} />
    <section className="cm-rise flex flex-col overflow-hidden rounded-2xl bg-white shadow-seline-hero">
      <CampBanner camp={camp} className="h-28" />
      <div className="flex flex-col gap-5 p-5 sm:p-6">
        <p className="text-sm text-warm-gray">
          {camp.name} · {formatDate(camp.starts_on)}
        </p>
        <h1 className={`${headlineClass} text-[32px]`}>
          Pay for <span className="text-cyan-edge">{first}</span>
        </h1>
        {campClosed(camp) ? (
          <p className="text-[15px]">Camp is closed, so payments are off.</p>
        ) : reg.status === "cancelled" ? (
          <p className="text-[15px]">This registration is cancelled.</p>
        ) : balance <= 0 ? (
          <p className="text-[15px]">{first} is already fully paid. Thank you.</p>
        ) : (
          <>
            <dl className="flex flex-col gap-2 rounded-[12px] bg-stone-canvas p-4 text-sm tabular-nums">
              <div className="flex justify-between">
                <dt className="text-warm-gray">{reg.room_type_name}</dt>
                <dd>{formatCedis(reg.price_pesewas)}</dd>
              </div>
              <div className="flex justify-between">
                <dt className="text-warm-gray">Already paid</dt>
                <dd>{formatCedis(reg.paid_pesewas)}</dd>
              </div>
              <div className="flex justify-between border-t border-stone-border pt-2 font-semibold">
                <dt>Still to pay</dt>
                <dd>{formatCedis(balance)}</dd>
              </div>
            </dl>
            {provider === "off" ? <PaymentsPaused /> : full.full ? <RoomFullCard slug={camp.slug} typeName={reg.room_type_name} price={reg.price_pesewas} gender={reg.gender} options={[]} forSomeone={first} /> : <PayForSomeone slug={camp.slug} token={token} balance={balance} fees={camp} dueOn={formatDate(camp.payment_due_on)} moolre={provider === "moolre"} />}
          </>
        )}
      </div>
    </section>
    </div>
  );
}
