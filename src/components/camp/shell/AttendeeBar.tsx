"use client";

import { usePathname } from "next/navigation";
import { Bell, House, Megaphone, UserRound, Users } from "lucide-react";
import { BarItem, FloatingBar } from "./FloatingBar";

/**
 * The attendee app's bottom bar: Home, Roommates (once fully paid), Inbox,
 * Report and Details. A spacer keeps the last lines of a page clear of it.
 */
export function AttendeeBar({ slug, roommates, unread, closed = false }: { slug: string; roommates: boolean; unread: number; closed?: boolean }) {
  const pathname = usePathname();
  const base = `/camps/${slug}`;
  const items = [
    { href: `${base}/me`, label: "Home", icon: House, on: pathname === `${base}/me` },
    ...(roommates ? [{ href: `${base}/roommates`, label: "Roommates", icon: Users, on: pathname.startsWith(`${base}/roommates`) }] : []),
    { href: `${base}/me/notifications`, label: "Inbox", icon: Bell, on: pathname.startsWith(`${base}/me/notifications`), dot: unread > 0, dotLabel: `${unread} unread` },
    ...(closed ? [] : [{ href: `${base}/me/report`, label: "Report", icon: Megaphone, on: pathname.startsWith(`${base}/me/report`) }]),
    { href: `${base}/me/details`, label: "Details", icon: UserRound, on: pathname.startsWith(`${base}/me/details`) },
  ];
  return (
    <>
      <div aria-hidden="true" className="h-24" />
      <FloatingBar label="Your camp">
        {items.map((i) => (
          <BarItem key={i.href} {...i} />
        ))}
      </FloatingBar>
    </>
  );
}
