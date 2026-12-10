import { Bell, BedDouble, Megaphone, CalendarClock, CircleAlert, CreditCard, Inbox, KeyRound, MessageSquare, UserPlus, type LucideIcon } from "lucide-react";
import type { InboxItem } from "@/lib/camp/inbox";
import { InboxRow } from "./InboxRow";

const ICON: Record<string, LucideIcon> = {
  registration: UserPlus,
  payment: CreditCard,
  payment_received: CreditCard,
  payment_failed: CircleAlert,
  payment_problem: CircleAlert,
  request: Inbox,
  request_answered: Inbox,
  room_ready: BedDouble,
  due_soon: CalendarClock,
  camp_tomorrow: CalendarClock,
  messages: MessageSquare,
  complaint: Megaphone,
  complaint_resolved: Megaphone,
  keys: KeyRound,
};

const stamp = (iso: string) => Date.parse(iso.endsWith("Z") ? iso : `${iso.replace(" ", "T")}Z`);
const ghanaDay = (t: number) => new Date(t).toISOString().slice(0, 10); // Ghana is UTC+0

/** Today (in Ghana) first, then Earlier; empty sections left out. */
function bySection(items: InboxItem[]) {
  const today = ghanaDay(Date.now());
  return [
    { title: "Today", rows: items.filter((i) => ghanaDay(stamp(i.created_at)) === today) },
    { title: "Earlier", rows: items.filter((i) => ghanaDay(stamp(i.created_at)) !== today) },
  ].filter((s) => s.rows.length);
}

function ago(t: number) {
  const mins = Math.max(0, Math.round((Date.now() - t) / 60000));
  if (mins < 1) return "now";
  if (mins < 60) return `${mins} min`;
  const hours = Math.round(mins / 60);
  if (hours < 24) return `${hours} h`;
  return new Date(t).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "Africa/Accra" });
}

/**
 * Notifications, newest first, Today then Earlier. Each opens in place to
 * show all of it, with a button to where it pointed. Ones new since the last visit get the cyan dot
 * (the page marks them read once shown, and the dot stays for this visit).
 */
export function InboxList({ items, open }: { items: InboxItem[]; open?: string }) {
  if (!items.length)
    return (
      <div className="flex flex-col items-center gap-2 rounded-[10px] border border-stone-border bg-white p-8 text-center">
        <Bell className="h-6 w-6 text-ash-gray" strokeWidth={1.5} aria-hidden="true" />
        <p className="text-[15px] font-medium">Nothing yet</p>
        <p className="text-sm text-warm-gray">Updates sent to your phone show up here too, so you can open them later.</p>
      </div>
    );
  const sections = bySection(items);

  return (
    <div className="flex flex-col gap-5">
      {sections.map((s) => (
        <section key={s.title} className="flex flex-col gap-2">
          <h2 className="text-[13px] font-medium text-warm-gray">{s.title}</h2>
          <ul className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">
            {s.rows.map((i) => {
              const Icon = ICON[i.kind] ?? Bell;
              const unread = !i.read_at;
              return (
                <InboxRow
                  key={i.id}
                  item={i}
                  icon={<Icon className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />}
                  when={ago(stamp(i.created_at))}
                  unread={unread}
                  start={!!open && i.url.includes(`open=${open}`)}
                />
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
