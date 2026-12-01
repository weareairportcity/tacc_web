/**
 * From the night before camp the headline is the room number, big and on one
 * line (it never breaks at the hyphen), with "You're in" above it and the
 * countdown below, both small.
 */
export function RoomHeadline({ room, block, days }: { room: string; block?: string | null; days: number }) {
  return (
    <>
      <span className="block font-sans text-[15px] leading-normal tracking-normal text-warm-gray">You&apos;re in</span>
      <span className="block whitespace-nowrap text-cyan-edge">{room}</span>
      {block ? <span className="block font-sans text-[15px] leading-normal tracking-normal text-ink-black">{block}</span> : null}
      <span className="mt-1 block font-sans text-[15px] leading-normal tracking-normal text-warm-gray">
        {days > 0 ? `${days} ${days === 1 ? "day" : "days"} to camp` : "Camp is here"}
      </span>
    </>
  );
}
