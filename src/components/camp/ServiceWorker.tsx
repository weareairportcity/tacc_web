"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { OfflineHint } from "./OfflineHint";

/**
 * Registers Commune's service worker (src/app/camps/sw.js). Whole-site scope
 * only on Commune's own host; on the main church site it stays inside /camps.
 * The moment the phone is back online, or the app is brought back to the
 * front with signal after a minute or more away, it checks for a new version
 * and refreshes the page's data in place (nothing typed is lost), so updates
 * show straight away. Quick app switches don't reload, to spare the database.
 */
export function ServiceWorker() {
  const router = useRouter();
  useEffect(() => {
    if (!("serviceWorker" in navigator) || process.env.NODE_ENV !== "production") return;
    const ownHost = location.hostname.startsWith("commune.");
    const ready = navigator.serviceWorker.register("/camps/sw.js", { scope: ownHost ? "/" : "/camps/" }).catch(() => null);
    const catchUp = () => {
      if (!navigator.onLine) return;
      void ready.then((reg) => reg?.update().catch(() => null));
      router.refresh();
    };
    let hiddenAt = 0;
    const onShow = () => {
      if (document.visibilityState === "hidden") hiddenAt = Date.now();
      else if (hiddenAt && Date.now() - hiddenAt >= 60_000) catchUp();
    };
    window.addEventListener("online", catchUp);
    document.addEventListener("visibilitychange", onShow);
    return () => {
      window.removeEventListener("online", catchUp);
      document.removeEventListener("visibilitychange", onShow);
    };
  }, [router]);
  return <OfflineHint />;
}