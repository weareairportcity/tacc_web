import type { Metadata } from "next";
import { NotifySettings, STAFF_KINDS } from "@/components/camp/notifications/NotifySettings";
import { staffNotifyPrefsAction, staffPushRemoveAction, staffPushSubscribeAction } from "../../actions";
import { notFound } from "next/navigation";
import { getCamp, ID } from "@/lib/camp/camps";
import { getStaffPhone } from "@/lib/camp/staff";
import { headlineClass, titleClass } from "@/components/camp/ui";
import { NoAccess, pageStaff } from "../../access";
import { CampForm } from "../../CampForm";
import { CampPhotos } from "./CampPhotos";
import { HelpPhone } from "./HelpPhone";
import { ShirtRule } from "./ShirtRule";
import { FoodRule } from "./FoodRule";
import { AppRules } from "./AppRules";
import { RegistrationSwitch } from "./RegistrationSwitch";
import { registrationOpen } from "@/lib/camp/registrations";
import { SummaryPhone } from "./SummaryPhone";
import { PaymentSwitch } from "../../PaymentSwitch";
import { getPaymentProvider } from "@/lib/camp/payment-switch";

export const metadata: Metadata = { title: "Settings" };

function Section({ title, text, children }: { title: string; text: string; children: React.ReactNode }) {
  return (
    <section className="flex flex-wrap gap-x-10 gap-y-4 border-t border-stone-border py-7">
      <div className="flex max-w-[280px] flex-[1_1_220px] flex-col gap-1.5">
        <h2 className={titleClass}>{title}</h2>
        <p className="text-[13px] leading-relaxed text-warm-gray">{text}</p>
      </div>
      <div className="flex min-w-0 flex-[999_1_420px] flex-col gap-4 rounded-[10px] border border-stone-border bg-white p-6 shadow-seline-card">
        {children}
      </div>
    </section>
  );
}

/** Camp details, photos, attendees' help number and your evening text. Room types live on Rooms. */
export default async function CampSettingsPage({ params }: { params: Promise<{ campId: string }> }) {
  const staff = await pageStaff("coordinator");
  if (!staff) return <NoAccess />;
  const { campId } = await params;
  if (!ID.test(campId)) notFound();

  const [camp, phone, provider] = await Promise.all([getCamp(campId), getStaffPhone(staff.email), getPaymentProvider()]);
  if (!camp) notFound();

  return (
    <div className="flex flex-col">
      <header className="pb-6">
        <h1 className={`${headlineClass} text-[34px]`}>Settings</h1>
      </header>
      <Section title="Registration" text="Whether new people can register right now.">
        <RegistrationSwitch campId={camp.id} open={registrationOpen(camp)} draft={camp.status !== "open"} />
      </Section>
      <Section title="The camp" text="Name, dates and whether it's live.">
        <CampForm camp={camp} />
      </Section>
      <Section
        title="Logo and photos"
        text="JPG, PNG or WebP up to 8 MB."
      >
        <CampPhotos camp={camp} />
      </Section>
      <Section title="Help for attendees" text="Every attendee page shows Call and WhatsApp buttons to this number.">
        <HelpPhone campId={camp.id} phone={camp.help_phone} />
      </Section>
      <Section title="Payments" text="Who takes camp payments. This is one switch for every camp, and changes at once.">
        <PaymentSwitch current={provider} />
      </Section>
      <Section title="T-shirts" text="Whether they pick a size at registration, and who can collect one when their pass is scanned.">
        <ShirtRule campId={camp.id} askSize={camp.shirts_on !== 0} on={!!camp.shirt_paid_only} />
      </Section>
      <Section title="Food" text="Whether passes are scanned for food at camp.">
        <FoodRule campId={camp.id} on={camp.coordinator_food !== 0} />
      </Section>
      <Section title="The Commune app" text="App notifications are free; every text costs credits. See what texts have cost on Texts.">
        <AppRules campId={camp.id} required={camp.app_required !== 0} reminders={camp.leader_reminders === 1} details={camp.details_required === 1} />
      </Section>
      <Section
        title="Notifications"
        text="On your phone, for you only. The coordinators' Telegram group has its own switches: send /settings there."
      >
        <NotifySettings kinds={STAFF_KINDS} actions={{ save: staffPushSubscribeAction, remove: staffPushRemoveAction, prefs: staffNotifyPrefsAction }} />
      </Section>
      <Section title="Evening text" text="A short summary at 7 pm, to you.">
        <SummaryPhone phone={phone} />
      </Section>
    </div>
  );
}
