"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";
import { staffSeenAction } from "@/app/admin/camp/session";

/**
 * "Who's online": coordinators and leaders say so every 10 minutes while the tab is showing,
 * so the admin's Online page is never more than a few minutes old.
 */

const EVERY_MS = 10 * 60_000;
const campIn = (pathname: string) => pathname.match(/^\/(?:admin\/camp|leaders)\/([0-9a-f-]{36})/i)?.[1] ?? null;

export function Seen() {
  const pathname = usePathname();
  const camp = campIn(pathname);

  useEffect(() => {
    if (pathname.endsWith("/sign-in") || pathname === "/leaders") return;
    let last = 0;
    const ping = () => {
      if (document.visibilityState !== "visible" || Date.now() - last < EVERY_MS - 5000) return;
      last = Date.now();
      void staffSeenAction(camp).catch(() => {});
    };
    ping();
    const timer = setInterval(ping, EVERY_MS);
    document.addEventListener("visibilitychange", ping);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", ping);
    };
    // A new camp is worth one ping; a new screen in the same camp isn't.
  }, [camp, pathname.endsWith("/sign-in")]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}
