import type { Metadata, Viewport } from "next";
import { ServiceWorker } from "@/components/camp/ServiceWorker";
import { Collector } from "@/components/camp/Collector";
import { CookieNotice } from "@/components/camp/CookieNotice";
import { Seen } from "@/components/camp/Seen";
import { onLeadersSide } from "@/lib/camp/auth";
import { AppKindMarker } from "@/components/camp/notifications/AppKindMarker";
import "@/components/camp/commune.css";

/** Commune Team: its own name and cyan icon, so it isn't mixed up with the attendee app on a Home Screen. */
export async function generateMetadata(): Promise<Metadata> {
  const leader = await onLeadersSide();
  return {
    title: {
      default: leader ? "Commune Team · Leaders" : "Commune Team · Coordinators",
      template: "%s · Commune Team",
    },
    robots: { index: false, follow: false },
    manifest: `/admin/camp/manifest.webmanifest${leader ? "?side=leader" : ""}`,
    icons: {
      icon: [
        { url: "/favicon.ico", sizes: "any" },
        { url: "/commune/team-icon-192.png", type: "image/png", sizes: "192x192" },
      ],
      apple: "/commune/team-apple-touch-icon.png",
    },
    appleWebApp: { capable: true, title: "Commune Team", statusBarStyle: "default" },
  };
}

export const viewport: Viewport = { themeColor: "#fafaf9" };

/** The coordinator side of Commune. Each camp adds its own sidebar ([campId]/layout.tsx). */
export default async function CampAdminLayout({ children }: { children: React.ReactNode }) {
  // Only a header the proxy sets: no sign-in check here.
  const leader = await onLeadersSide();
  return (
    <div className="min-h-screen bg-stone-canvas font-sans text-ink-black selection:bg-sky-wash">
      <AppKindMarker />
      {children}
      <ServiceWorker />
      <Collector area={leader ? "leader" : "coordinator"} />
      <Seen staff />
      <CookieNotice raised />
    </div>
  );
}
