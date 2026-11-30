import { NextResponse } from "next/server";
import { getCampBySlug } from "@/lib/camp/camps";
import { signInWithAppPass } from "@/lib/camp/session";

/**
 * Where the Home Screen app starts. With a valid pass (see appPass) the app
 * signs in as the person who added it and carries on at their page; without
 * one, their page asks for the code as usual.
 *
 * It answers with the animated logo (a page of its own, no scripts to load) that moves on to their
 * page at once, instead of a bare redirect: the phone keeps showing the logo while the page loads,
 * where a redirect left it blank. The pass works once, so this signs in exactly once per launch.
 */
export async function GET(request: Request, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const camp = await getCampBySlug(slug);
  const url = new URL(request.url);
  if (!camp) return NextResponse.redirect(new URL("/camps", url));
  const pass = url.searchParams.get("t");
  if (pass) await signInWithAppPass(camp, pass).catch(() => false);
  const next = `/camps/${camp.slug}/me?app=attendee`;
  return new Response(splash(next), {
    headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}

/** The loader from src/components/camp/brand.tsx (CommuneLoader) and commune.css, as one self-contained page. */
const splash = (next: string) => `<!doctype html>
<html lang="en"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="color-scheme" content="light"><meta name="theme-color" content="#fafaf9">
<meta http-equiv="refresh" content="0;url=${next}">
<title>Commune</title>
<style>
html,body{margin:0;height:100%;background:#fafaf9}
body{display:grid;place-items:center}
svg{width:24vmin;height:24vmin;overflow:visible}
.h{transform-box:fill-box;transform-origin:center;animation:head 2400ms cubic-bezier(.23,1,.32,1) infinite}
.n{transform-box:fill-box;transform-origin:center;animation:nod 2400ms cubic-bezier(.23,1,.32,1) 240ms infinite}
.a{stroke-dasharray:1;stroke-dashoffset:1;animation:arm 2400ms cubic-bezier(.77,0,.175,1) infinite}
@keyframes head{0%{opacity:0;transform:translateY(5px) scale(.6)}14%{opacity:1;transform:none}72%{opacity:1;transform:none}86%,100%{opacity:0;transform:scale(.85)}}
@keyframes nod{0%,14%{transform:none}24%{transform:translateY(-2px)}34%,100%{transform:none}}
@keyframes arm{0%,18%{stroke-dashoffset:1;opacity:1}44%,72%{stroke-dashoffset:0;opacity:1}86%,100%{stroke-dashoffset:0;opacity:0}}
@media (prefers-reduced-motion:reduce){.h,.n{animation:none;opacity:1}.a{animation:none;stroke-dashoffset:0}}
</style></head>
<body>
<svg viewBox="0 0 48 48" role="img" aria-label="Loading Commune">
<rect width="48" height="48" rx="12" fill="#0c0a09"/>
<circle class="h" cx="11.5" cy="20" r="3.2" fill="#fff" style="animation-delay:0ms"/>
<circle class="h" cx="19.8" cy="16.5" r="3.2" fill="#fff" style="animation-delay:120ms"/>
<g class="n"><circle class="h" cx="28.2" cy="16.5" r="3.2" fill="#3ba6f1" style="animation-delay:240ms"/></g>
<circle class="h" cx="36.5" cy="20" r="3.2" fill="#fff" style="animation-delay:360ms"/>
<path class="a" pathLength="1" d="M9 27.5Q24 40.5 39 27.5" fill="none" stroke="#fff" stroke-width="3.8" stroke-linecap="round"/>
</svg>
<script>location.replace(${JSON.stringify(next)})</script>
</body></html>`;
