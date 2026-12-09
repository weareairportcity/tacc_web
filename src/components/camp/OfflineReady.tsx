"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const DAY = 20 * 60 * 60 * 1000;
const AWAY = 30 * 60 * 1000;
const NO_RELOAD = /\/(check-in|pay|paid)(\/|$)/;

/**
 * Keeps the app current and ready for no signal, without extra server calls:
 * - Saves the listed pages on this phone (once a day at most, 3 to 5 pages), so they open with no signal.
 * - When the app comes back after 30 minutes away, or the phone gets signal again after being offline,
 *   it loads the newest version: one page load, the same as opening the app. Never on the scanner
 *   or a payment page, and never while someone is typing.
 */
export function OfflineReady({ pages, id }: { pages: string[]; id: string }) {
  const pathname = usePathname();

  useEffect(() => {
    if (!("serviceWorker" in navigator) || !navigator.onLine) return;
    const key = `commune-warm:${id}`;
    const last = Number(localStorage.getItem(key) ?? 0);
    if (Date.now() - last < DAY) return;
    const t = setTimeout(() => {
      navigator.serviceWorker.ready
        .then((reg) => {
          reg.active?.postMessage({ type: "warm", urls: pages });
          localStorage.setItem(key, String(Date.now()));
        })
        .catch(() => {});
    }, 4000);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, pages.join("|")]);

  useEffect(() => {
    let hiddenAt = 0;
    let offlineAt = 0;
    const typing = () => {
      const el = document.activeElement as HTMLElement | null;
      return !!el && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.tagName === "SELECT" || el.isContentEditable);
    };
    const refresh = () => {
      if (!navigator.onLine || NO_RELOAD.test(pathname) || typing()) return;
      location.reload();
    };
    const onVisible = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt > AWAY) {
        hiddenAt = 0;
        refresh();
      }
    };
    const onOffline = () => {
      offlineAt = Date.now();
    };
    const onOnline = () => {
      if (offlineAt && Date.now() - offlineAt > 2 * 60 * 1000) refresh();
      offlineAt = 0;
    };
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("offline", onOffline);
    window.addEventListener("online", onOnline);
    return () => {
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
    };
  }, [pathname]);

  return null;
}
