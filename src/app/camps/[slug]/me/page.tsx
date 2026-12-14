import { refundsClosed } from "@/lib/camp/refund-window";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { ArrowLeftRight, CalendarDays, Megaphone, Check, ChevronDown, ChevronRight, CircleSlash, Clock, Download, Lock, MessageSquareHeart, QrCode, RotateCcw, UserRound, Users, type LucideIcon } from "lucide-react";
import { dayName } from "@/lib/camp/arrival";
import { getMyRoom } from "@/lib/camp/assignments";
import { reportingOpen } from "@/lib/camp/complaints";
import { feedbackOpen, hasAnswered } from "@/lib/camp/feedback";
import { getGroupFor } from "@/lib/camp/groups";
import { formatCedis } from "@/lib/camp/money";
import { passQrSvg } from "@/lib/camp/pass";
import { makeToken } from "@/lib/camp/tokens";
import { detailsComplete, getPrivateDetails } from "@/lib/camp/profile";
import { listPartMoves } from "@/lib/camp/adjustments";
import { campClosed } from "@/lib/camp/types";
import { daysUntil, listPayments, todayInGhana } from "@/lib/camp/registrations";
import { listMyRequests } from "@/lib/camp/requests";
import { listRoomTypes } from "@/lib/camp/rooms";
import { campAndAttendee } from "@/lib/camp/session";
import { CampBanner, CampLogo } from "@/components/camp/photos";
import { formatDate, formatDay, headlineClass, primaryButtonClass, secondaryButtonClass, titleClass } from "@/components/camp/ui";
import { cn } from "@/lib/utils";
import { SharePayLink, WithdrawRequest } from "./MeControls";
import { NotifyPrompt } from "@/components/camp/notifications/NotifyPrompt";
import { notifyPrefsAction, pushRemoveAction, pushSubscribeAction } from "../actions";
import { PayForm } from "./PayForm";
import { RoomFullCard } from "@/components/camp/RoomFullCard";
import { roomFullness } from "@/lib/camp/room-full";
import { PaymentsPaused } from "@/components/camp/PaymentsPaused";
import { getPaymentProvider } from "@/lib/camp/payment-switch";
import { ResumePayment } from "./ResumePayment";
import { SignOut } from "./SignOut";
import { InboxBell } from "@/components/camp/inbox/InboxBell";
import { unreadCount } from "@/lib/camp/inbox";
import { isFullName } from "@/lib/camp/names";
import { PendingJoin } from "./PendingJoin";
import { RoomHeadline } from "./RoomHeadline";
import { Roommates } from "./Roommates";
import { BeforeCamp } from "./BeforeCamp";

const PAYMENT_LABELS = { pending: "Processing", success: "Paid", failed: "Not completed" } as const;

/**
 * The attendee's home. Not fully paid: what's left to pay comes first, and the
 * pass is locked until check-in opens (the night before camp), then shows its QR with what's owed. Fully paid: the pass
 * with its QR, then a "Before camp" checklist whose next step carries its own
 * button, then the same four actions as tiles that look like buttons.
 */
export default async function MyRegistration({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ app?: string }> }) {
  const [{ slug }, query] = await Promise.all([params, searchParams]);
  const { camp, me } = await campAndAttendee(slug);
  if (!camp) notFound();
  if (!me) redirect(`/camps/${camp.slug}/sign-in?next=${encodeURIComponent(`/camps/${camp.slug}/me`)}`);

  const closed = campClosed(camp);
  // The Home Screen app starts here: once camp is closed it starts on the closed screen.
  if (closed && query.app) redirect(`/camps/${camp.slug}`);

  const fullyPaid = me.status === "fully_paid";
  const cancelled = me.status === "cancelled";
  // From the night before camp (when check-in opens) everyone gets the QR, paid or not: they check in, and get a room once paid.
  const passOpen = !closed && !cancelled && (fullyPaid || daysUntil(camp.starts_on) <= 1);
  // After camp, people who arrived are asked how it went.
  const askFeedback = !cancelled && (closed || !!me.checked_in_at) && feedbackOpen(camp);
  const [payments, moves, group, room, details, requests, qr, answered, roomTypes, unread, provider] = await Promise.all([
    listPayments(me.id),
    listPartMoves(me.id),
    fullyPaid ? getGroupFor(me.id) : null,
    // The room number shows only once they've checked in: rooms keep changing until then.
    fullyPaid && me.checked_in_at ? getMyRoom(me.id) : null,
    getPrivateDetails(me.id),
    listMyRequests(me),
    passOpen ? passQrSvg(camp.id, me.id) : null,
    askFeedback ? hasAnswered(camp.id, me.id) : true,
    fullyPaid ? listRoomTypes(camp.id) : [],
    unreadCount(`attendee:${me.id}`),
    getPaymentProvider(),
  ]);
  const sleeps = roomTypes.find((t) => t.id === me.room_type_id)?.capacity;
  const balance = me.price_pesewas - me.paid_pesewas;
  const paymentsOff = provider === "off";
  const full = await roomFullness(me);
  const share = me.price_pesewas > 0 ? me.paid_pesewas / me.price_pesewas : 1;
  const pending = payments.find((p) => p.status === "pending");
  const paid = payments.filter((p) => p.status === "success");
  const open = requests.filter((r) => r.status === "pending");
  const firstName = me.full_name.split(" ")[0];
  const days = daysUntil(camp.starts_on);
  // Room numbers show from the night before camp, not before.
  const roomShown = days <= 1;
  const revealOn = new Date(Date.parse(`${camp.starts_on}T00:00:00Z`) - 86_400_000).toISOString().slice(0, 10);
  const local = (p: string) => (/^233\d{9}$/.test(p) ? `0${p.slice(3)}` : p);
  const choosing = todayInGhana() <= camp.roommate_deadline_on;
  // Once they have a room, only the people really in it; their group until then.
  const others = room ? room.roommates : group ? group.members.filter((m) => m.registration_id !== me.id).map((m) => m.full_name.split(" ")[0]) : [];
  const together = room ? others.length + 1 : (group?.members.length ?? 0);

  const countdown =
    days > 0 ? (
      <>
        {days} {days === 1 ? "day" : "days"} to <span className="text-cyan-edge">camp</span>
      </>
    ) : (
      <>
        Camp is <span className="text-cyan-edge">here</span>
      </>
    );
  const headline = closed ? (
    <>
      Camp is <span className="text-cyan-edge">closed</span>
    </>
  ) : cancelled ? (
    <>
      Registration <span className="text-cyan-edge">cancelled</span>
    </>
  ) : fullyPaid ? (
    room && roomShown ? <RoomHeadline room={room.label} block={room.block_name} days={days} /> : countdown
  ) : share >= 0.5 ? (
    <>
      You&apos;re <span className="text-cyan-edge">halfway</span> there
    </>
  ) : me.paid_pesewas > 0 ? (
    <>
      You&apos;re <span className="text-cyan-edge">on your way</span>
    </>
  ) : (
    countdown
  );

  const roommatesSub = closed && !group && !room ? "See who was with you" : group
    ? `${together} of ${group.capacity} in your ${room ? "room" : "group"}`
    : room
      ? `Placed in ${room.label}`
      : me.any_room
      ? "Any room is fine"
      : choosing
        ? "Not chosen yet"
        : "We'll place you";
  // A coordinator placing them in a room settles it too.
  const roommatesDone = !!group || !!room || !!me.any_room || !choosing;

  const healthDone = !!details.health_none || !!details.health_notes;
  const detailsDone = camp.details_required ? detailsComplete(details) : !!details.emergency_name;

  return (
    <div className="flex flex-col gap-6 pt-2">
      <div className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-3">
          <p className="flex min-w-0 flex-1 items-center gap-2 text-sm text-warm-gray">
            <CampLogo camp={camp} size={24} />
            <span className="min-w-0 truncate">Hi {firstName}</span>
          </p>
          <span className="flex flex-none items-center gap-2">
            <InboxBell href={`/camps/${camp.slug}/me/notifications`} unread={unread} />
            <SignOut />
          </span>
        </div>
        <h1 className={`cm-rise ${headlineClass}`}>{headline}</h1>
      </div>

      {closed && (
        <p className="flex items-start gap-2.5 rounded-[10px] border border-stone-border bg-white p-4 text-sm leading-relaxed">
          <Lock className="mt-0.5 h-[18px] w-[18px] flex-none" strokeWidth={1.6} aria-hidden="true" />
          <span>
            You can look at your registration, but nothing can be changed.
            {room ? <> Your room was <strong className="font-semibold">{room.label}</strong>.</> : null}
          </span>
        </p>
      )}

      {!answered && (
        <Link prefetch={false}
          href={`/camps/${camp.slug}/feedback/${makeToken("feedback", me.id)}`}
          className="cm-rise cm-press flex items-center gap-3.5 rounded-2xl bg-white p-5 shadow-seline-hero"
        >
          <MessageSquareHeart className="h-6 w-6 flex-none text-cyan-deep" strokeWidth={1.5} aria-hidden="true" />
          <span className="flex flex-1 flex-col">
            <span className="text-[17px] font-medium">{closed ? "Give feedback on Commune and camp" : "How was camp?"}</span>
            <span className="text-sm text-warm-gray">Two minutes, and no name needed.</span>
          </span>
          <ChevronRight className="h-5 w-5 text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
        </Link>
      )}

      {!closed && fullyPaid && choosing && !group && <PendingJoin slug={camp.slug} />}

      {cancelled && (
        <p className="flex items-start gap-2.5 rounded-[10px] border border-stone-border bg-white p-5 text-[15px] leading-relaxed">
          <CircleSlash className="mt-0.5 h-[18px] w-[18px] flex-none" strokeWidth={1.6} aria-hidden="true" />
          This registration is cancelled.
        </p>
      )}

      {!closed && !cancelled && camp.half_price_day && me.arrival_day === camp.half_price_day && (me.full_price_pesewas ?? 0) > me.paid_pesewas && (
        <p className="flex items-start gap-2.5 rounded-[10px] border border-stone-border bg-white p-4 text-sm leading-relaxed">
          <CalendarDays className="mt-0.5 h-[18px] w-[18px] flex-none text-cyan-deep" strokeWidth={1.6} aria-hidden="true" />
          <span>
            {fullyPaid ? (
              <>
                <strong className="font-semibold">You&apos;ve paid {formatCedis(me.paid_pesewas)}. Your room is fully paid for.</strong> That&apos;s for arriving on{" "}
                {dayName(camp.half_price_day)}, at half price.
              </>
            ) : (
              <>
                <strong className="font-semibold">{dayName(camp.half_price_day)} arrival: half price.</strong> {formatCedis(me.full_price_pesewas! / 2)} instead of{" "}
                {formatCedis(me.full_price_pesewas!)}.
              </>
            )}{" "}
            If you come any earlier, you pay {formatCedis(me.full_price_pesewas! - me.paid_pesewas)} more before check-in.
          </span>
        </p>
      )}

      {pending && !cancelled && !closed && (
        <ResumePayment
          slug={camp.slug}
          payment={{
            reference: pending.reference,
            kind: pending.bulk_id ? "bulk" : "single",
            paid_by: "",
            full_name: null,
            people: 1,
            amount_pesewas: pending.amount_pesewas,
            // A sponsor's pay-link checkout carries their email: only the attendee's own resumes here.
            checkout_url: pending.payer_name ? null : (pending.checkout_url ?? null),
            created_at: pending.created_at,
          }}
        />
      )}

      {/* Closed: what's owed is under Your details, not here. */}
      {!closed && !cancelled && !fullyPaid && (
        <>
          <Steps current={1} />
          <section id="pay" aria-label="Your payment" className="cm-rise scroll-mt-20 flex flex-col gap-4 rounded-2xl border border-stone-border bg-white p-5 shadow-seline-card sm:p-6" style={{ animationDelay: "60ms" }}>
            {/* Wraps under Bigger text, so the amount itself never breaks across lines. */}
            <div className="flex flex-wrap items-baseline justify-between gap-3">
              <span className="flex flex-col gap-1">
                <span className="text-sm text-warm-gray">Still to pay</span>
                <span className="font-display text-[40px] leading-none tracking-[-0.025em] whitespace-nowrap tabular-nums">{formatCedis(balance)}</span>
              </span>
              <span className="ml-auto text-right text-[13px] leading-normal text-warm-gray">
                {me.room_type_name}
                <br />
                {formatCedis(me.price_pesewas)}
              </span>
            </div>
            <div className="h-2 overflow-hidden rounded-full bg-stone-border" role="img" aria-label={`${formatCedis(me.paid_pesewas)} of ${formatCedis(me.price_pesewas)} paid`}>
              <div className="cm-grow h-full rounded-full bg-st-paid" style={{ width: `${Math.round(share * 100)}%` }} />
            </div>
            <p className="flex items-center gap-2 text-[13px] text-warm-gray">
              <Clock className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" />
              Paid {formatCedis(me.paid_pesewas)} · due {formatDay(camp.payment_due_on)}
            </p>
            {paymentsOff ? (
              <PaymentsPaused />
            ) : full.full ? (
              <RoomFullCard slug={camp.slug} typeName={me.room_type_name} price={me.price_pesewas} gender={me.gender} options={full.options} />
            ) : (
              <>
                <PayForm
                  slug={camp.slug}
                  balance={balance}
                  fees={camp}
                  dueOn={formatDate(camp.payment_due_on)}
                  moolre={provider === "moolre"}
                  phone={me.phone}
                />
                <SharePayLink slug={camp.slug} />
              </>
            )}
          </section>
          {qr ? <UnpaidPass qr={qr} slug={camp.slug} name={me.full_name} balance={balance} /> : <LockedPass balance={balance} />}
        </>
      )}

      {fullyPaid && !closed && (
        // Folded until camp: the pass is one line. From the first day of camp it opens by itself, ready to scan.
        <details
          open={todayInGhana() >= camp.starts_on}
          aria-label="Your pass"
          className="group cm-rise flex flex-col overflow-hidden rounded-2xl bg-white shadow-seline-hero"
          style={{ animationDelay: "60ms" }}
        >
          <summary className="cm-press flex min-h-[64px] cursor-pointer list-none items-center gap-3 px-5 py-3 [&::-webkit-details-marker]:hidden">
            <QrCode className="h-6 w-6 flex-none" strokeWidth={1.6} aria-hidden="true" />
            <span className="flex flex-1 flex-col">
              <span className="text-[16px] font-medium">Your check-in pass</span>
              <span className="flex items-center gap-1.5 text-[13px] text-warm-gray">
                <Check className="h-3.5 w-3.5 text-st-paid" strokeWidth={2.4} aria-hidden="true" /> Paid in full · show the QR at check-in
              </span>
            </span>
            <span className="text-sm text-warm-gray group-open:hidden">Show</span>
            <span className="hidden text-sm text-warm-gray group-open:inline">Hide</span>
            <ChevronDown className="h-4 w-4 text-warm-gray transition-transform duration-200 group-open:rotate-180 motion-reduce:transition-none" strokeWidth={1.7} aria-hidden="true" />
          </summary>
          <CampBanner camp={camp} className="h-[84px]" />
          <div className="flex flex-col gap-3.5 p-5">
            <p className="text-[15px] font-medium">{me.full_name}</p>
            {qr && (
              <div className="flex flex-col items-center gap-3 rounded-[12px] border border-stone-border px-3.5 pt-[18px] pb-4">
                <span className="w-[196px] bg-white [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="Your check-in QR code" dangerouslySetInnerHTML={{ __html: qr }} />
                <span className="text-[15px] font-medium">Show this at check-in</span>
                <a href={`/camps/${camp.slug}/me/pass`} download={`${camp.slug}-pass.png`} className={`${secondaryButtonClass} h-11`}>
                  <Download className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Save as image
                </a>
              </div>
            )}
          </div>
        </details>
      )}

      {fullyPaid && !closed && (
        <BeforeCamp
          items={[
            { done: true, title: "Registered", sub: `${formatDay(me.created_at)} · ${me.room_type_name}` },
            {
              done: true,
              title: "Paid in full",
              sub: `${formatCedis(me.price_pesewas)}${paid[0]?.paid_at ? ` · ${formatDay(paid[0].paid_at)}` : ""}`,
            },
            {
              done: detailsDone,
              title: camp.details_required ? (detailsDone ? "Emergency and health" : "Emergency contact and health") : "Emergency contact",
              sub: details.emergency_name
                ? `${details.emergency_name} · ${local(details.emergency_phone)}${camp.details_required && healthDone ? (details.health_none ? " · no health conditions" : " · health noted") : ""}`
                : camp.details_required
                  ? "Someone we can call if something happens at camp, and anything about your health."
                  : "Someone we can call if something happens at camp.",
              action: (
                <Link prefetch={false} href={`/camps/${camp.slug}/me/details`} className={`${primaryButtonClass} h-12 w-full text-[15px]`}>
                  <UserRound className="h-[17px] w-[17px]" strokeWidth={1.7} aria-hidden="true" /> {camp.details_required ? "Add emergency and health" : "Add emergency contact"}
                </Link>
              ),
            },
            {
              done: roommatesDone,
              title: group || room ? "Roommates" : "Choose roommates",
              sub: room && !group
                ? roomShown
                  ? `A coordinator placed you in ${room.label}.`
                  : "A coordinator has placed you."
                : group
                ? `With ${others.length ? others.join(", ") : "nobody yet"}. ${together} of ${group.capacity}${choosing && together < group.capacity ? `; friends can join until ${formatDay(camp.roommate_deadline_on)}` : ""}.`
                : me.any_room
                  ? "Any room is fine. We'll place you."
                  : choosing
                    ? `${sleeps ? `Your room has ${sleeps} beds. ` : ""}Pick your roommates by ${formatDay(camp.roommate_deadline_on)}, or we'll place you.`
                    : "The deadline has passed. We'll place you.",
              action: (
                <span className="flex flex-col gap-2">
                  <Link prefetch={false} href={`/camps/${camp.slug}/roommates`} className={`${primaryButtonClass} h-12 w-full text-[15px]`}>
                    <Users className="h-[17px] w-[17px]" strokeWidth={1.7} aria-hidden="true" /> Choose roommates
                  </Link>
                  <span className="px-2 py-1 text-center text-[13px] leading-normal text-warm-gray">
                    Friend already has a group? Ask them to send you the link, then tap it.
                  </span>
                </span>
              ),
            },
          ]}
          reveal={{
            slug: camp.slug,
            shown: roomShown,
            on: formatDay(revealOn),
            room: room ? { label: room.label, with: room.roommates, type: room.room_type_name } : null,
          }}
        />
      )}

      {room && roomShown && <Roommates people={room.contacts} />}

      {open.map((r) => (
        <p key={r.id} className="flex items-center gap-3 rounded-[10px] border border-stone-border bg-white px-4 py-2 text-sm">
          <Clock className="h-4 w-4 flex-none" strokeWidth={1.7} aria-hidden="true" />
          <span className="flex-1">
            {r.kind === "refund" ? `Refund of ${formatCedis(r.amount_pesewas ?? 0)} asked` : `Move to ${r.to_room_type_name} asked`} · waiting
          </span>
          {!closed && <WithdrawRequest slug={camp.slug} requestId={r.id} />}
        </p>
      ))}

      {/* Add to Home Screen and turn on notifications: every visit until both are done. Their full name comes first (layout). */}
      {!closed && !cancelled && isFullName(me.full_name) && (
        <NotifyPrompt who="attendee" actions={{ save: pushSubscribeAction.bind(null, camp.slug), remove: pushRemoveAction, prefs: notifyPrefsAction.bind(null, camp.slug) }} />
      )}

      <section className="flex flex-col">
        <h2 className={`${titleClass} mb-3`}>Your registration</h2>
        <nav aria-label="Your registration" className="grid grid-cols-2 gap-2.5">
          {!cancelled &&
            (fullyPaid ? (
              <Tile href={`/camps/${camp.slug}/roommates`} icon={Users} label="Roommates" sub={roommatesSub} state={closed ? undefined : roommatesDone ? "done" : "todo"} />
            ) : (
              <Tile icon={Users} label="Roommates" sub={closed ? "Camp is closed" : "After full payment"} state="locked" />
            ))}
          <Tile
            href={`/camps/${camp.slug}/me/details`}
            icon={UserRound}
            label="Your details"
            sub={closed ? "See what you gave us" : detailsDone ? (camp.details_required ? "Emergency and health added" : "Emergency contact added") : camp.details_required ? "Add emergency contact and health" : "Add an emergency contact"}
            state={closed ? undefined : detailsDone ? "done" : "todo"}
          />
          {!cancelled && (
            <Tile href={closed ? undefined : `/camps/${camp.slug}/me/room`} state={closed ? "locked" : undefined} icon={ArrowLeftRight} label="Your room type" sub={`${me.room_type_name} · ${formatCedis(me.price_pesewas)}`} />
          )}
          {!cancelled &&
            (!closed && reportingOpen(camp) ? (
              <Tile href={`/camps/${camp.slug}/me/report`} icon={Megaphone} label="Report a problem" sub="Tell the coordinators and your leaders" />
            ) : (
              <Tile icon={Megaphone} label="Report a problem" sub={closed ? "Camp is closed" : camp.reporting === null ? `Opens ${formatDay(camp.starts_on)}` : "Closed for now"} state="locked" />
            ))}
          {(!cancelled || me.paid_pesewas > 0) && (
            closed ? (
              <Tile icon={RotateCcw} label="Cancel or refund" sub="Camp is closed" state="locked" />
            ) : refundsClosed(camp) ? (
              <Tile href={`/camps/${camp.slug}/me/cancel`} icon={RotateCcw} label={cancelled ? "Refunds" : "Can't stay?"} sub="Refunds have closed. Speak to a coordinator" />
            ) : (
              <Tile href={`/camps/${camp.slug}/me/cancel`} icon={RotateCcw} label={cancelled ? "Ask for a refund" : "Cancel or refund"} sub="Ask for money back" />
            )
          )}
        </nav>
      </section>

      {(payments.length > 0 || moves.length > 0) && (
        // History stays folded until asked for: one line says what matters.
        <details className="group rounded-[14px] border border-stone-border bg-white">
          <summary className="cm-press flex min-h-14 cursor-pointer list-none items-center gap-3 px-4 [&::-webkit-details-marker]:hidden">
            <span className="flex-1 text-[15px]">
              <span className="font-medium">{payments.length > 0 ? `${payments.length} ${payments.length === 1 ? "payment" : "payments"}` : "Moved to you"}</span>
              <span className="text-warm-gray"> · {formatCedis(me.paid_pesewas)} paid</span>
            </span>
            <span className="text-sm text-warm-gray group-open:hidden">Show</span>
            <span className="hidden text-sm text-warm-gray group-open:inline">Hide</span>
          </summary>
          <ul className="flex flex-col px-4 pb-1 text-sm tabular-nums">
            {payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-border py-3.5">
                <span>
                  <span className="font-medium">{formatCedis(p.amount_pesewas)}</span>
                  {p.fee_pesewas > 0 && <span className="text-warm-gray"> + {formatCedis(p.fee_pesewas)} fee</span>}
                  {p.payer_name && <span className="text-warm-gray"> · by {p.bulk_id ? "a coordinator" : p.payer_name}</span>}
                </span>
                <span className="flex items-center gap-3">
                  <span className="text-warm-gray">{formatDay((p.paid_at ?? p.created_at).slice(0, 10))}</span>
                  <span className={p.status === "success" ? "flex items-center gap-1" : "text-warm-gray"}>
                    {p.status === "success" && <Check className="h-3.5 w-3.5" strokeWidth={2.2} aria-hidden="true" />}
                    {PAYMENT_LABELS[p.status]}
                  </span>
                  {p.status === "success" && (
                    <Link prefetch={false} href={`/camps/r/${encodeURIComponent(p.reference)}`} className="underline decoration-stone-muted underline-offset-[3px]">
                      Receipt
                    </Link>
                  )}
                </span>
              </li>
            ))}
            {moves.map((m) => (
              <li key={m.id} className="flex flex-wrap items-center justify-between gap-2 border-t border-stone-border py-3.5">
                <span>
                  <span className="font-medium">{formatCedis(m.amount_pesewas)}</span>
                  <span className="text-warm-gray"> · moved {m.direction === "out" ? `to ${m.other_name}` : `to you from ${m.other_name}`}</span>
                </span>
                <span className="text-warm-gray">{formatDay(m.created_at.slice(0, 10))}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

/** Registered · Paid · Roommates · Room, joined by a line. `current` is the step to do now. */
function Steps({ current }: { current: number }) {
  const labels = ["Registered", "Paid", "Roommates", "Room"];
  return (
    <ol aria-label="Your progress" className="grid grid-cols-4 px-0.5">
      {labels.map((label, i) => (
        <li
          key={label}
          aria-current={i === current ? "step" : undefined}
          className={cn("relative flex flex-col items-center gap-1.5 text-[12px]", i <= current ? "text-ink-black" : "text-warm-gray", i === current && "font-medium")}
        >
          {i < labels.length - 1 && (
            <span aria-hidden="true" className={cn("absolute top-[11px] right-[calc(-50%+16px)] left-[calc(50%+16px)] h-0.5", i < current ? "bg-soot" : "bg-stone-border")} />
          )}
          {i < current ? (
            <span className="flex h-6 w-6 items-center justify-center rounded-full bg-soot text-white">
              <Check className="h-3.5 w-3.5" strokeWidth={2.6} aria-hidden="true" />
            </span>
          ) : i === current ? (
            <span className="cm-pulse flex h-6 w-6 items-center justify-center rounded-full border-2 border-cyan-signal bg-white">
              <span className="h-2 w-2 rounded-full bg-cyan-signal" />
            </span>
          ) : (
            <span className="h-6 w-6 rounded-full border border-stone-muted bg-white" />
          )}
          {label}
        </li>
      ))}
    </ol>
  );
}

/** No QR until it can be used: a greyed pass that says what unlocks it. */
/** Check-in is open and they still owe: the QR works, and says plainly the room waits for the balance. */
function UnpaidPass({ qr, slug, name, balance }: { qr: string; slug: string; name: string; balance: number }) {
  return (
    <section aria-label="Your pass" className="cm-rise flex flex-col gap-3.5 rounded-2xl bg-white p-5 shadow-seline-hero" style={{ animationDelay: "120ms" }}>
      <span className="flex items-center gap-3">
        <QrCode className="h-6 w-6 flex-none" strokeWidth={1.6} aria-hidden="true" />
        <span className="flex flex-col">
          <span className="text-[16px] font-medium">Your check-in pass</span>
          <span className="text-[13px] text-warm-gray">{name}</span>
        </span>
      </span>
      <p className="rounded-[12px] bg-st-part/25 p-3 text-[14px] leading-snug">
        <strong className="font-semibold">Not fully paid.</strong> You can check in with this, but you get a room only once the {formatCedis(balance)} is paid. We&apos;ll
        tell you your room as soon as it is.
      </p>
      <div className="flex flex-col items-center gap-3 rounded-[12px] border border-stone-border px-3.5 pt-[18px] pb-4">
        <span className="w-[196px] bg-white [&_svg]:h-auto [&_svg]:w-full" role="img" aria-label="Your check-in QR code" dangerouslySetInnerHTML={{ __html: qr }} />
        <span className="text-[15px] font-medium">Show this at check-in</span>
        <a href={`/camps/${slug}/me/pass`} download={`${slug}-pass.png`} className={`${secondaryButtonClass} h-11`}>
          <Download className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> Save as image
        </a>
      </div>
    </section>
  );
}

function LockedPass({ balance }: { balance: number }) {
  return (
    <section aria-label="Your pass" className="cm-rise flex items-center gap-4 rounded-2xl border border-dashed border-stone-muted p-[18px]" style={{ animationDelay: "120ms" }}>
      <span aria-hidden="true" className="relative grid h-[84px] w-[84px] flex-none grid-cols-9 gap-px rounded-[10px] border border-stone-border bg-white p-1.5">
        {Array.from({ length: 81 }, (_, i) => (
          <span key={i} className={cn("aspect-square rounded-[2px]", (i * 7 + Math.floor(i / 9)) % 3 ? "bg-stone-border" : "")} />
        ))}
        <span className="absolute inset-0 flex items-center justify-center">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-soot">
            <Lock className="h-[18px] w-[18px] text-white" strokeWidth={1.8} />
          </span>
        </span>
      </span>
      <span className="flex flex-col gap-1">
        <span className="text-[15px] font-medium">Your check-in pass</span>
        <span className="text-[13px] leading-normal text-warm-gray">Opens the night before camp, paid or not. Your room comes once you&apos;ve paid in full: {formatCedis(balance)} to go.</span>
      </span>
    </section>
  );
}

/** One action: a whole-card link that looks and presses like a button. */
function Tile({ href, icon: Icon, label, sub, state }: { href?: string; icon: LucideIcon; label: string; sub: string; state?: "done" | "todo" | "locked" }) {
  const status =
    state === "done" ? (
      <span className="inline-flex items-center gap-1">
        <Check className="h-[13px] w-[13px] text-st-paid" strokeWidth={2.4} aria-hidden="true" />
        {sub}
      </span>
    ) : state === "todo" ? (
      <span className="inline-flex items-center gap-1.5 font-medium text-ink-black">
        <span className="h-[7px] w-[7px] flex-none rounded-full bg-cyan-signal" aria-hidden="true" />
        {sub}
      </span>
    ) : state === "locked" ? (
      <span className="inline-flex items-center gap-1">
        <Lock className="h-[13px] w-[13px]" strokeWidth={1.8} aria-hidden="true" />
        {sub}
      </span>
    ) : (
      sub
    );
  if (!href) {
    return (
      <span aria-disabled="true" className="flex min-h-[124px] flex-col gap-3.5 rounded-[14px] border border-dashed border-stone-muted p-4 text-warm-gray">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-[#f0efee]">
          <Icon className="h-5 w-5 text-ash-gray" strokeWidth={1.5} aria-hidden="true" />
        </span>
        <span className="mt-auto flex flex-col gap-0.5">
          <span className="text-[15px] font-medium">{label}</span>
          <span className="text-[13px]">{status}</span>
        </span>
      </span>
    );
  }
  return (
    <Link prefetch={false}
      href={href}
      className="cm-press flex min-h-[124px] flex-col gap-3.5 rounded-[14px] border border-stone-border bg-white p-4 shadow-seline-card transition-colors hover:border-stone-muted"
    >
      <span className="flex items-start justify-between">
        <span className="flex h-10 w-10 items-center justify-center rounded-full bg-stone-rail">
          <Icon className="h-5 w-5" strokeWidth={1.5} aria-hidden="true" />
        </span>
        <ChevronRight className="h-4 w-4 text-ash-gray" strokeWidth={1.8} aria-hidden="true" />
      </span>
      <span className="mt-auto flex flex-col gap-0.5">
        <span className="text-[15px] font-medium">{label}</span>
        <span className="text-[13px] text-warm-gray">{status}</span>
      </span>
    </Link>
  );
}
