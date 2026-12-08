import { GoBack } from "@/components/camp/GoBack";
import { headlineClass } from "@/components/camp/ui";
import { NoAccess, pageStaff } from "../access";
import { PrintButton } from "./PrintButton";

/**
 * A one-page guide per role, five steps each, to read on a phone or print on A4. Leaders reach
 * it at /leaders/guide (the proxy maps it here), coordinators from More.
 */

type Step = [title: string, text: string];

const COORDINATOR: Step[] = [
  ["Set the camp up", "Settings: the camp's dates and the help number attendees can call or WhatsApp. Rooms: the room types and prices. When someone starts a group, that room appears on Rooms. Rename it at the venue."],
  ["Open registration and share the link", "Copy the camp's link (People shows it while nobody has registered) and share it. Today opens with what needs you: requests waiting, payments to check, people to place."],
  ["Watch the money", "People shows who still has to pay. Tick people and Pay for them to pay for several at once. Requests holds refunds and room changes to say yes or no to."],
  ["Place everyone in rooms", "Rooms: tap someone, then a highlighted room. Or Place everyone. At the venue, tap the pencil on a room and type its number, then text everyone their room."],
  ["Check people in at camp", "Check-in opens a full-screen camera. Green: let them in. Blue: already in. Amber: money to pay. Red: stop. Black: saved on the phone with no signal. Tap Scan next after each one; that's when they're told. No pass: search, top right. T-shirts work the same way."],
];

const LEADER: Step[] = [
  ["Sign in with your leader code", "The camp admin gives you a code for your fellowship, PFCC or group. Open the leaders' page, type it once, and this phone stays signed in."],
  ["See where your people are", "People opens on how many of your people are paid in full. Tap Not paid, Part paid or Paid in full to see just them. Tap a name for their phone and details."],
  ["Remind the ones still to pay", "Remind the people still to pay: each message opens in WhatsApp with that person's own pay link, written for you. Nothing sends until you press send there."],
  ["Pay for several people", "Tick the people you're paying for, then Pay for them. One payment clears every balance you picked."],
  ["Scan at camp", "From the day before camp your page opens on the camera. Green means checked in; amber, red or blue say why not. Tap Scan next after each one. No pass: search, top right. Keys and Alerts sit under it."],
];

export default async function GuidePage() {
  const staff = await pageStaff("coordinator", "leader");
  if (!staff) return <NoAccess />;
  const leader = staff.role === "leader";
  const steps = leader ? LEADER : COORDINATOR;
  return (
    <main className="mx-auto flex max-w-2xl flex-col gap-6 px-5 py-8 print:max-w-none print:p-0">
      <div className="flex items-center justify-between gap-3 print:hidden">
        <GoBack fallback={leader ? "/leaders" : "/admin/camp"} label="Back" />
        <PrintButton />
      </div>
      <header className="flex flex-col gap-2">
        <p className="text-sm text-warm-gray">Commune · one-page guide</p>
        <h1 className={`${headlineClass} text-[34px]`}>
          Commune for <span className="text-cyan-edge">{leader ? "leaders" : "coordinators"}</span>
        </h1>
        <p className="text-[15px] leading-relaxed text-warm-gray">Five steps, in the order a camp needs them.</p>
      </header>
      <ol className="flex flex-col">
        {steps.map(([title, text], i) => (
          <li key={title} className="relative flex gap-4 pb-6 last:pb-0">
            {i < steps.length - 1 && <span aria-hidden="true" className="absolute top-9 bottom-1 left-[17px] w-0.5 bg-stone-border" />}
            <span className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-soot text-[15px] font-semibold text-white">{i + 1}</span>
            <span className="flex flex-col gap-1 pt-1">
              <span className="text-[17px] font-medium">{title}</span>
              <span className="text-[15px] leading-relaxed text-[#57534e]">{text}</span>
            </span>
          </li>
        ))}
      </ol>
      <p className="border-t border-stone-border pt-4 text-[13px] text-warm-gray">Stuck? Ask the camp admin. Every screen also says what to do next.</p>
    </main>
  );
}
