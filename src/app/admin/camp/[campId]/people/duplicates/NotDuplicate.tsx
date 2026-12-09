"use client";

import { useRouter } from "next/navigation";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { useToast } from "@/components/camp/toast";
import { dismissDuplicatesAction } from "../../../actions";

/** "Not a duplicate": these are different people, so the group stops showing. */
export function NotDuplicate({ campId, ids }: { campId: string; ids: string[] }) {
  const toast = useToast();
  const router = useRouter();
  const [pending, start] = useOneAtATime();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        start(async () => {
          const r = await dismissDuplicatesAction(campId, ids);
          if (!r.ok) return toast(r.error, { tone: "error" });
          toast("Marked as different people");
          router.refresh();
        })
      }
      className="cm-press mt-2 h-10 self-start rounded-full border border-stone-border px-4 text-sm font-medium disabled:opacity-60"
    >
      Not a duplicate
    </button>
  );
}
