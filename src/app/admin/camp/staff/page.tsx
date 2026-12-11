import { parseAdminEmails } from "@/lib/camp/roles";
import { listStaff } from "@/lib/camp/staff";
import { listCamps } from "@/lib/camp/camps";
import { query } from "@/lib/cf";
import { FOOD_SLOTS, leaderGroups, leaderScopes, listLeaderCodes } from "@/lib/camp/leaders";
import { AdminPage } from "@/components/camp/AdminPage";
import { ToastProvider } from "@/components/camp/toast";
import { titleClass } from "@/components/camp/ui";
import { NoAccess, pageStaff } from "../access";
import { GroupLeaderCodes } from "./GroupLeaderCodes";
import { KeyDistributorCodes } from "./KeyDistributorCodes";
import { MedicalCode } from "./MedicalCode";
import { FoodCodes } from "./FoodCodes";
import { LeaderCodes } from "./LeaderCodes";
import { StaffList } from "./StaffList";

export default async function CampStaffPage() {
  const me = await pageStaff("admin");
  if (!me) return <NoAccess />;
  const [staff, codes, camps, types] = await Promise.all([
    listStaff(),
    listLeaderCodes(),
    listCamps(),
    query<{ id: string; camp_id: string; name: string }>("app", "SELECT id, camp_id, name FROM camp_room_types ORDER BY capacity, name"),
  ]);
  // Key distributors: the room types of camps that aren't archived, camp by camp.
  const live = camps.filter((c) => c.status !== "archived");
  const roomTypes = live.flatMap((c) => types.filter((t) => t.camp_id === c.id).map((t) => ({ id: t.id, label: live.length > 1 ? `${c.name} · ${t.name}` : t.name })));
  const bootstrap = parseAdminEmails(process.env.CAMP_ADMIN_EMAILS ?? "");

  return (
    <AdminPage
      email={me.email}
      tab="staff"
      title={
        <>
          Camp <span className="text-cyan-edge">staff</span>
        </>
      }
      lead="Coordinators run camps. Leaders look after one fellowship, PFCC or group."
    >
      <StaffList staff={staff} me={me.email} bootstrap={bootstrap} />
      <section className="flex flex-col gap-3 pt-4">
        <h2 className={titleClass}>Leader codes</h2>
        <p className="text-sm text-warm-gray">Leaders sign in at commune.theairportcitychurch.com/leaders with their code. They see their own people only.</p>
        <ToastProvider>
          <LeaderCodes scopes={leaderScopes()} codes={codes} />
        </ToastProvider>
      </section>
      <section className="flex flex-col gap-3 pt-4">
        <h2 className={titleClass}>Group Leaders</h2>
        <p className="text-sm text-warm-gray">
          Groups sit between PFCC and fellowship. Each Group Leader gets their own code and signs in at the same address. They see and pay for everyone in
          their group&apos;s fellowships, with the group&apos;s ranking and money.
        </p>
        <ToastProvider>
          <GroupLeaderCodes groups={leaderGroups()} codes={codes} />
        </ToastProvider>
      </section>
      <section className="flex flex-col gap-3 pt-4">
        <h2 className={titleClass}>Medical team</h2>
        <p className="text-sm text-warm-gray">
          One code for the whole medical team, at the same address. It opens a search of everyone: their health notes, emergency contact, room and roommates
          with phones. Nothing else. Each person they open (with what they searched for) and each call is noted in the History.
        </p>
        <ToastProvider>
          <MedicalCode codes={codes} />
        </ToastProvider>
      </section>
      <section id="food-team" className="flex scroll-mt-20 flex-col gap-3 pt-4">
        <h2 className={titleClass}>Food team</h2>
        <p className="text-sm text-warm-gray">
          Eight codes, at the same address. Whoever types one gives their name, and it shows on every food scan they make. They scan passes for food (once a
          person a day) and nothing else. Someone not checked in yet still gets food, and they&apos;re told which key distributors to send them to.
        </p>
        <ToastProvider>
          <FoodCodes slots={FOOD_SLOTS} codes={codes} />
        </ToastProvider>
      </section>
      <section id="key-distributors" className="flex scroll-mt-20 flex-col gap-3 pt-4">
        <h2 className={titleClass}>Key distributors</h2>
        <p className="text-sm text-warm-gray">
          Each key distributor gets their own code for one room type, at the same address. They scan in people of that room type (only those who&apos;ve paid in
          full) and hand out its room keys. Each handover tells the distributor who handed it over and texts the room rep.
        </p>
        <ToastProvider>
          <KeyDistributorCodes roomTypes={roomTypes} codes={codes} />
        </ToastProvider>
      </section>
    </AdminPage>
  );
}
