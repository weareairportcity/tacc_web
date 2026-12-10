"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ChevronDown, ImageIcon } from "lucide-react";
import type { InboxItem } from "@/lib/camp/inbox";
import { cn } from "@/lib/utils";

/**
 * One notification. Tap to read all of it, with any photos; tap again to close.
 * `start`: opened from the phone's notification, so it starts open and in view.
 */
export function InboxRow({ item, icon, when, unread, start }: { item: InboxItem; icon: ReactNode; when: string; unread: boolean; start: boolean }) {
  const [open, setOpen] = useState(start);
  const ref = useRef<HTMLLIElement>(null);
  useEffect(() => {
    if (start) ref.current?.scrollIntoView({ block: "start" });
  }, [start]);
  const photos = item.post?.photos ?? [];
  // A message that lives here has nowhere else to go.
  const elsewhere = !/\/notifications(\?|$)/.test(item.url);

  return (
    <li ref={ref} className="scroll-mt-20 border-t border-stone-border first:border-t-0">
      <button type="button" onClick={() => setOpen(!open)} aria-expanded={open} className="cm-row flex min-h-[64px] w-full items-start gap-3.5 px-4 py-3 text-left">
        <span className={cn("mt-0.5 flex h-9 w-9 flex-none items-center justify-center rounded-full", unread ? "bg-sky-wash text-ink-black" : "bg-stone-canvas text-[#57534e]")}>{icon}</span>
        <span className="flex min-w-0 flex-1 flex-col gap-0.5">
          <span className="flex items-baseline gap-2">
            <span className={cn("min-w-0 flex-1 text-[15px]", !open && "truncate", unread ? "font-semibold" : "font-medium")}>{item.title}</span>
            <time dateTime={item.created_at} className="flex-none text-[12px] tabular-nums text-warm-gray">
              {when}
            </time>
            {unread && (
              <span className="h-2 w-2 flex-none self-center rounded-full bg-cyan-signal">
                <span className="sr-only">New</span>
              </span>
            )}
          </span>
          {!open && <span className="line-clamp-2 text-[14px] leading-snug text-[#57534e]">{item.post?.body ?? item.body}</span>}
          {!open && photos.length > 0 && (
            <span className="mt-0.5 flex items-center gap-1.5 text-[13px] text-warm-gray">
              <ImageIcon className="h-3.5 w-3.5" strokeWidth={1.7} aria-hidden="true" /> {photos.length} {photos.length === 1 ? "photo" : "photos"}
            </span>
          )}
        </span>
        <ChevronDown className={cn("mt-1 h-4 w-4 flex-none text-ash-gray transition-transform duration-200", open && "rotate-180")} strokeWidth={1.8} aria-hidden="true" />
      </button>
      {open && (
        <div className="cm-pop flex flex-col gap-3 px-4 pb-4">
          <p className="text-[15px] leading-relaxed break-words whitespace-pre-line">{item.post?.body ?? item.body}</p>
          {photos.map((url, i) => (
            <a key={url} href={url} target="_blank" rel="noreferrer" aria-label={`Open photo ${i + 1} full size`}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={url} alt={`Photo ${i + 1}`} loading="lazy" className="h-auto w-full rounded-[10px] border border-stone-border" />
            </a>
          ))}
          {elsewhere && (
            <Link prefetch={false} href={item.url} className="cm-press self-start rounded-full border border-stone-border bg-white px-4 py-2.5 text-[13px] font-medium">
              Go to page
            </Link>
          )}
        </div>
      )}
    </li>
  );
}
