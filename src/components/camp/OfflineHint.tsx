"use client";

import { useEffect, useState } from "react";

/** Slim bar when the phone has no signal but Commune still shows a saved page. */
export function OfflineHint() {
  const [offline, setOffline] = useState(false);

  useEffect(() => {
    const sync = () => setOffline(!navigator.onLine);
    sync();
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, []);

  if (!offline) return null;

  return (
    <div
      role="status"
      className="fixed inset-x-0 top-0 z-[55] border-b border-stone-border bg-stone-canvas pt-[env(safe-area-inset-top)] text-center text-[13px] leading-snug text-warm-gray"
    >
      <p className="px-4 py-2">
        No signal · showing the last saved copy
      </p>
    </div>
  );
}