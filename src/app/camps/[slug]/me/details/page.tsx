import type { Metadata } from "next";
import { ATTENDEE_KINDS, NotifySettings } from "@/components/camp/notifications/NotifySettings";
import { notifyPrefsAction, pushRemoveAction, pushSubscribeAction } from "../../actions";
import { notFound, redirect } from "next/navigation";
import { getMyRoom } from "@/lib/camp/assignments";
import { getGroupFor } from "@/lib/camp/groups";
import { getPrivateDetails } from "@/lib/camp/profile";
import { todayInGhana } from "@/lib/camp/registrations";
import { campAndAttendee } from "@/lib/camp/session";
import { Intro } from "@/components/camp/subpage";
import { arrivalLine, campDays } from "@/lib/camp/arrival";
import { formatCedis } from "@/lib/camp/money";
import { campClosed } from "@/lib/camp/types";
import { DeleteMe } from "../DeleteMe";
import { PFCC_GROUPS } from "@/lib/fellowships";
import { PayBalance } from "@/components/camp/PayBalance";
import { DetailsForm } from "./DetailsForm";

export const metadata: Metadata = { title: "Details" };

export default async function DetailsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  if (!me) redirect(`/camps/${camp.slug}`);
  const [details, group, room] = await Promise.all([getPrivateDetails(me.id), getGroupFor(me.id), me.checked_in_at ? getMyRoom(me.id) : null]);
  const balance = me.price_pesewas - me.paid_pesewas;
  if (campClosed(camp)) {
    const local = (n: string) => (n ? `0${n.slice(3)}` : "");
    const rows = [
      ["Name", me.full_name],
      ["Phone number", local(me.phone)],
      ["Fellowship", me.fellowship],
      ["Emergency contact", [details.emergency_name, local(details.emergency_phone)].filter(Boolean).join(" · ")],
      ["Health", details.health_none ? "No health conditions" : details.health_notes],
      ["Arrival", arrivalLine(me)],
      ["Room type", `${me.room_type_name} · ${formatCedis(me.price_pesewas)}`],
      ["Paid", formatCedis(me.paid_pesewas)],
      ...(balance > 0 && me.status !== "cancelled" ? [["Not paid", formatCedis(balance)]] : []),
    ];
    return (
      <div className="flex flex-col gap-6">
        <Intro slug={camp.slug} title={<>Your <span className="text-cyan-edge">details</span></>}>
          Camp is closed, so these can&apos;t be changed.
        </Intro>
        <dl className="flex flex-col rounded-2xl border border-stone-border bg-white px-5">
          {rows.map(([k, v]) => (
            <div key={k} className="flex flex-col gap-0.5 border-t border-stone-border py-3.5 first:border-t-0">
              <dt className="text-[13px] text-warm-gray">{k}</dt>
              <dd className="text-[15px] break-words">{v || "Not given"}</dd>
            </div>
          ))}
        </dl>
        {/* Removing their data stays possible whatever the camp's state. */}
        <DeleteMe slug={camp.slug} cancelled={me.status === "cancelled"} paid={me.paid_pesewas} />
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-6">
      <PayBalance slug={camp.slug} balance={balance} cancelled={me.status === "cancelled"} />
      <Intro
        slug={camp.slug}
        title={
          <>
            Your <span className="text-cyan-edge">details</span>
          </>
        }
      >
        Tap a section to check it or change it.
      </Intro>
      <DetailsForm
        slug={camp.slug}
        phone={me.phone}
        initial={{
          full_name: me.full_name,
          email: me.email,
          shirt_size: me.shirt_size,
          emergency_name: details.emergency_name,
          emergency_phone: details.emergency_phone ? `0${details.emergency_phone.slice(3)}` : "",
          health_notes: details.health_notes,
          health_none: details.health_none === 1,
        }}
        fellowship={{ now: me.fellowship, groups: PFCC_GROUPS.map((g) => ({ pfcc: g.pfcc, names: g.fellowships.map((f) => f.name) })) }}
        arrival={{ days: campDays(camp), halfDay: camp.half_price_day, now: { arrival_day: me.arrival_day, arrival_time: me.arrival_time, transport: me.transport } }}
        cancelled={me.status === "cancelled"}
        healthAgreed={!!details.health_consent_at}
        shirtsOn={camp.shirts_on !== 0}
        required={camp.details_required !== 0}
        paid={me.paid_pesewas}
        notifications={
      <section id="notifications" className="flex flex-col gap-3 rounded-[14px] border border-stone-border bg-white p-4 sm:p-5">
        <h2 className="text-[17px] font-medium">Notifications</h2>
        <NotifySettings
          kinds={ATTENDEE_KINDS}
          actions={{ save: pushSubscribeAction.bind(null, camp.slug), remove: pushRemoveAction, prefs: notifyPrefsAction.bind(null, camp.slug) }}
        />
      </section>
        }
        gender={{
          now: me.gender,
          inGroup: !!group,
          room: room?.label ?? null,
          // After the roommate deadline rooms are being finalised, so a coordinator changes it.
          canChange: me.status !== "cancelled" && todayInGhana() <= camp.roommate_deadline_on,
        }}
      />
    </div>
  );
}
