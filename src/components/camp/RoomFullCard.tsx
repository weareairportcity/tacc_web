import Link from "next/link";
import { formatCedis } from "@/lib/camp/money";
import { placesState } from "@/components/camp/places";
import type { Gender, RoomType } from "@/lib/camp/types";
import { primaryButtonClass } from "@/components/camp/ui";

/** Shown instead of the pay button when the person's room type is full. */
export function RoomFullCard({
  slug,
  typeName,
  price,
  gender,
  options,
  forSomeone,
}: {
  slug: string;
  typeName: string;
  price: number;
  gender: Gender;
  options: RoomType[];
  /** The pay link opened by someone else: they can't change the room, so they only read it. */
  forSomeone?: string;
}) {
  const who = gender === "male" ? "men" : "women";
  return (
    <div role="status" className="flex flex-col gap-3 rounded-[12px] border border-stone-border bg-stone-muted/40 p-4">
      <p className="text-[17px] font-semibold">{typeName} is full for {who}</p>
      <p className="text-[15px] leading-relaxed text-warm-gray">
        {forSomeone
          ? `Payments for this room are closed. ${forSomeone} needs to open Commune and choose another room first.`
          : "Payments for this room are closed. To keep your place at camp, choose another room that still has places."}
      </p>
      {options.length > 0 && (
        <ul className="flex flex-col divide-y divide-stone-border rounded-[10px] border border-stone-border bg-white">
          {options.map((t) => {
            const n = placesState(t, gender);
            const diff = t.price_pesewas - price;
            return (
              <li key={t.id} className="flex items-baseline justify-between gap-3 px-3 py-2.5">
                <span className="flex flex-col">
                  <span className="text-[15px] font-medium">{t.name}</span>
                  <span className="text-[13px] text-warm-gray">{typeof n === "number" ? `${n} ${n === 1 ? "place" : "places"} left` : "Places available"}</span>
                </span>
                <span className="flex-none text-right text-[14px] tabular-nums">
                  {formatCedis(t.price_pesewas)}
                  <span className="block text-[12px] text-warm-gray">{diff === 0 ? "same price" : diff > 0 ? `${formatCedis(diff)} more` : `${formatCedis(-diff)} less`}</span>
                </span>
              </li>
            );
          })}
        </ul>
      )}
      {!forSomeone && (
        <Link prefetch={false} href={`/camps/${slug}/me/room`} className={`${primaryButtonClass} h-12`}>
          Choose another room
        </Link>
      )}
    </div>
  );
}
