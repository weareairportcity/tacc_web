import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { Check, Link2, Lock, Plus } from "lucide-react";
import { getGroupFor, getOthersInRoom } from "@/lib/camp/groups";
import { campOrigin } from "@/lib/camp/origin";
import { campClosed } from "@/lib/camp/types";
import { todayInGhana } from "@/lib/camp/registrations";
import { listRoomTypes } from "@/lib/camp/rooms";
import { getPrivateDetails, mustGiveDetails } from "@/lib/camp/profile";
import { campAndAttendee } from "@/lib/camp/session";
import { Choice, Intro, Note } from "@/components/camp/subpage";
import { AttendeeBar } from "@/components/camp/shell/AttendeeBar";
import { unreadCount } from "@/lib/camp/inbox";
import { formatDay } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { AnyRoom, CreateGroup, LeaveGroup, RemoveMember, ShareLink } from "./RoommateControls";

export const metadata: Metadata = { title: "Roommates" };

const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0]!.toUpperCase())
    .join("");

/**
 * Roommates. Three numbered ways in: start a group (and send its link), join
 * a friend's group (by tapping their link: the only way in), or any room. In a
 * group: the places as faces, the WhatsApp link, the members, and Leave.
 */
export default async function RoommatesPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  if (!me) redirect(`/camps/${camp.slug}`);
  if (me.status !== "fully_paid") redirect(`/camps/${camp.slug}/me`);
  if (!campClosed(camp) && mustGiveDetails(camp, me, await getPrivateDetails(me.id))) redirect(`/camps/${camp.slug}/me`);

  const [group, origin, types] = await Promise.all([getGroupFor(me.id), campOrigin(), listRoomTypes(camp.id)]);
  const deadline = formatDay(camp.roommate_deadline_on);
  const gender = me.gender === "male" ? "men" : "women";
  const sleeps = types.find((t) => t.id === me.room_type_id)?.capacity;
  const firstName = me.full_name.split(" ")[0];
  const unread = await unreadCount(`attendee:${me.id}`);
  const others = await getOthersInRoom(me.id, group?.id ?? null);
  const otherList = (list: typeof others) =>
    list.map((o) => (
      <li key={o.registration_id} className="flex min-h-[60px] items-center border-t border-stone-border">
        <span className="flex flex-col">
          <span className="text-base font-medium">{o.full_name}</span>
          <span className="text-[13px] text-warm-gray">
            {o.fellowship}
            {o.added ? `${o.fellowship ? " · " : ""}added by a coordinator` : ""}
          </span>
        </span>
      </li>
    ));

  if (!group) {
    const closed = campClosed(camp) || todayInGhana() > camp.roommate_deadline_on;
    return (
      <div className="flex flex-col gap-3.5">
        <Intro
          slug={camp.slug}
          title={
            <>
              Choose your <span className="text-cyan-edge">roommates</span>
            </>
          }
        >
          {others.length > 0 ? (
            "These are the people in your room."
          ) : closed ? (
            campClosed(camp) ? "Camp is closed." : "Choosing roommates has closed. You get your room when you check in."
          ) : (
            <>
              {sleeps ? `${me.room_type_name} rooms have ${sleeps} ${gender} in each. ` : ""}Choose your roommates by{" "}
              <strong className="font-medium text-ink-black">{deadline}</strong>. If you don&apos;t, we&apos;ll place you.
            </>
          )}
        </Intro>

        {others.length > 0 && (
          <section className="flex flex-col">
            <h2 className="mb-2 font-display text-xl tracking-[-0.017em]">In your room</h2>
            <ul className="flex flex-col">{otherList(others)}</ul>
          </section>
        )}

        {!closed && others.length === 0 && (
          <>
            {me.any_room ? (
              <Note icon={Check} className="mt-3">
                You chose <strong className="font-semibold">any room</strong>. A coordinator will place you with others. You can still change your mind until {deadline}.
              </Note>
            ) : (
              <h2 className="mt-3 font-display text-xl tracking-[-0.017em]">Pick one</h2>
            )}
            {!me.any_room && (
              <>
                <Choice num={1} title="Start a group" sub={`You get a link to send to your friends on WhatsApp.${sleeps ? ` Up to ${sleeps} people.` : ""}`} primary delay={120}>
                  <CreateGroup slug={camp.slug} />
                </Choice>
                <Choice num={2} title="Join a friend's group" sub="Ask your friend to send you their group link on WhatsApp. Tap the link and it brings you here to join." delay={180}>
                  <Note icon={Link2}>
                    No link yet? Your friend finds it on their Roommates page under <strong className="font-semibold">Send on WhatsApp</strong>.
                  </Note>
                </Choice>
              </>
            )}
            <Choice
              num={me.any_room ? 1 : 3}
              title="Any room is fine"
              sub={`We'll put you in a room with others. You can still change your mind until ${deadline}.`}
              delay={240}
            >
              <AnyRoom slug={camp.slug} on={!!me.any_room} />
            </Choice>
          </>
        )}
      </div>
    );
  }

  const isOwner = group.owner_registration_id === me.id;
  const open = !campClosed(camp) && group.state === "open";
  // Only the people really sharing their room: a group member with a bed elsewhere isn't one.
  const myRoom = group.members.find((m) => m.registration_id === me.id)?.room_id;
  const roomId = myRoom ?? group.members.find((m) => m.room_id)?.room_id;
  const here = group.members.filter((m) => (myRoom ? m.room_id === myRoom : !m.room_id || m.room_id === roomId));
  const left = here.length < group.members.length ? 0 : group.free;
  // Their own group, then anyone else in the room, then the beds still free.
  const faces = [...here, ...others];
  const places = faces.length + left;

  return (
    <div className="flex flex-col gap-6">
      <Intro
        slug={camp.slug}
        title={
          <>
            Your room of <span className="text-cyan-edge">{Math.max(group.capacity, places)}</span>
          </>
        }
      >
        {me.room_type_name} · {gender} ·{" "}
        {open ? `choose by ${deadline}. A coordinator gives your group a room after that.` : "choosing roommates has closed, so this group is final."}
      </Intro>

      <section aria-label="Your group" className="cm-rise flex flex-col gap-[18px] rounded-2xl bg-white p-5 shadow-seline-hero" style={{ animationDelay: "60ms" }}>
        <ul className="grid grid-cols-4 gap-2" aria-label={`${faces.length} of ${places} places taken`}>
          {Array.from({ length: places }, (_, i) => {
            const m = faces[i];
            return (
              <li key={i} className="flex flex-col items-center gap-1.5 text-center text-[13px]">
                <span
                  className={cn(
                    "flex h-[60px] w-[60px] items-center justify-center rounded-full text-base font-medium",
                    m ? (m.registration_id === me.id ? "bg-cyan-signal text-ink-black" : "bg-soot text-white") : "cm-breathe border-2 border-dashed border-stone-muted",
                  )}
                >
                  {m ? initials(m.full_name) : <Plus className="h-5 w-5 text-ash-gray" strokeWidth={1.6} aria-hidden="true" />}
                </span>
                <span className={cn("max-w-full truncate", !m && "text-warm-gray")}>{m ? (m.registration_id === me.id ? "You" : m.full_name.split(" ")[0]) : "Free"}</span>
              </li>
            );
          })}
        </ul>
        {open ? (
          left > 0 ? (
            <>
              <p className="text-center text-base leading-normal">
                {left} {left === 1 ? "place" : "places"} left. <span className="text-warm-gray">Send this to {left} more {left === 1 ? "friend" : "friends"}.</span>
              </p>
              <ShareLink url={`${origin}/camps/${camp.slug}/join/${group.code}`} campName={camp.name} firstName={firstName} />
              <p className="text-center text-[13px] leading-normal text-warm-gray">
                Friends join by tapping your link. Only people in {me.room_type_name} ({gender}) can join.
              </p>
            </>
          ) : (
            <p className="flex items-center justify-center gap-2 text-center text-base">
              <Check className="h-[18px] w-[18px] text-st-paid" strokeWidth={2.4} aria-hidden="true" /> Your room is full.
            </p>
          )
        ) : (
          <p className="flex items-start gap-2 text-sm leading-relaxed">
            <Lock className="mt-0.5 h-4 w-4 flex-none" strokeWidth={1.7} aria-hidden="true" />
            {campClosed(camp) ? "Camp is closed. This is your group as it was." : "Choosing roommates has closed. Anyone without a bed gets one when they check in."}
          </p>
        )}
      </section>

      <section className="flex flex-col">
        <h2 className="mb-2 font-display text-xl tracking-[-0.017em]">In this group</h2>
        <ul className="flex flex-col">
          {here.map((m) => (
            <li key={m.registration_id} className="flex min-h-[60px] items-center justify-between gap-3 border-t border-stone-border">
              <span className="flex flex-col">
                <span className="text-base font-medium">
                  {m.full_name}
                  {m.registration_id === me.id ? " (you)" : ""}
                </span>
                <span className="text-[13px] text-warm-gray">
                  {m.fellowship}
                  {m.registration_id === group.owner_registration_id ? " · started the group" : ""}
                </span>
              </span>
              {isOwner && open && m.registration_id !== me.id && <RemoveMember slug={camp.slug} registrationId={m.registration_id} name={m.full_name} />}
            </li>
          ))}
        </ul>
      </section>

      {others.length > 0 && (
        <section className="flex flex-col">
          <h2 className="mb-2 font-display text-xl tracking-[-0.017em]">Also in your room</h2>
          <ul className="flex flex-col">{otherList(others)}</ul>
        </section>
      )}

      {open && (
        <section className="flex flex-col gap-2.5">
          <p className="text-sm leading-relaxed text-warm-gray">Changed your mind? You can leave until {deadline}.</p>
          <LeaveGroup slug={camp.slug} isOwner={isOwner} />
        </section>
      )}
      <AttendeeBar slug={camp.slug} roommates unread={unread} closed={campClosed(camp)} />
    </div>
  );
}
