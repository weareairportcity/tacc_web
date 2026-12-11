"use client";

import { useEffect, useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import { Camera, Check, ChevronDown, CircleCheck, Clock, FileDown, X } from "lucide-react";
import { Busy } from "@/components/camp/brand";
import { Sheet } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { ErrorText, Field, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { actorName } from "@/lib/camp/history-words";
import type { Complaint } from "@/lib/camp/complaints";
import { cn } from "@/lib/utils";
import { readComplaintAction, resolveComplaintAction, resolveComplaintsAction } from "../../actions";
import { CATEGORY_WORDS, type ComplaintCategory } from "@/lib/camp/complaints-shared";

/** Ghana time is UTC. */
const when = (iso: string) => new Date(iso).toLocaleString("en-GB", { weekday: "short", day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit", second: "2-digit", timeZone: "UTC" });
const short = (iso: string) => new Date(iso).toLocaleString("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "UTC" });
const localPhone = (p: string) => (/^233\d{9}$/.test(p) ? `0${p.slice(3, 5)} ${p.slice(5, 8)} ${p.slice(8)}` : p);

type Filter = "all" | ComplaintCategory;

/** Where they sleep, most useful first: room, block, then what they booked. */
const place = (c: Pick<Complaint, "room_label" | "block_name" | "room_type_name">) =>
  [c.room_label ? `Room ${c.room_label}` : "No room yet", c.block_name, c.room_type_name].filter(Boolean).join(" · ");

export function ComplaintsList({ campId, rows, start, leader }: { campId: string; rows: Complaint[]; start: string | null; leader: boolean }) {
  const router = useRouter();
  const toast = useToast();
  const [filter, setFilter] = useState<Filter>("all");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [openId, setOpenId] = useState<string | null>(start && rows.some((r) => r.id === start) ? start : null);
  const [note, setNote] = useState("");
  const [error, setError] = useState("");
  const [pending, begin] = useOneAtATime();

  // Opened from a notification: it counts as read.
  useEffect(() => {
    const c = rows.find((r) => r.id === start);
    if (c?.unread) void readComplaintAction(campId, c.id).then(() => router.refresh());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const counts = useMemo(() => ({ all: rows.length, room: rows.filter((r) => r.category === "room").length, other: rows.filter((r) => r.category === "other").length }), [rows]);
  // Open first, newest first within each; resolved ones carry a check in their own column.
  const shown = rows
    .filter((r) => filter === "all" || r.category === filter)
    .sort((a, b) => (a.status === b.status ? b.created_at.localeCompare(a.created_at) : a.status === "open" ? -1 : 1));
  const openShown = shown.filter((r) => r.status === "open").length;
  const picked = shown.filter((r) => selected.has(r.id));
  const allPicked = shown.length > 0 && picked.length === shown.length;
  const toggle = (id: string) =>
    setSelected((s) => {
      const next = new Set(s);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const exportHref = (ids: string[] | null, audience: "inhouse" | "facility") =>
    `/admin/camp/${campId}/complaints/export?${new URLSearchParams({ ...(filter !== "all" ? { category: filter } : {}), ...(ids ? { ids: ids.join(",") } : {}), for: audience })}`;
  const resolvePicked = () =>
    begin(async () => {
      const ids = picked.filter((c) => c.status === "open").map((c) => c.id);
      if (!ids.length) return void toast("Those are already resolved.");
      const r = await resolveComplaintsAction(campId, ids);
      if (!r.ok) return void toast(r.error, { tone: "error" });
      toast(`${r.data.resolved} resolved. Each person has been thanked in the app.`);
      setSelected(new Set());
      router.refresh();
    });
  const current = rows.find((r) => r.id === openId) ?? null;

  const open = (c: Complaint) => {
    setOpenId(c.id);
    if (c.unread) void readComplaintAction(campId, c.id).then(() => router.refresh());
  };
  const close = () => {
    setOpenId(null);
    setNote("");
    setError("");
  };
  const resolve = (c: Complaint) =>
    begin(async () => {
      setError("");
      const r = await resolveComplaintAction(campId, c.id, note);
      if (!r.ok) return setError(r.error);
      toast(`Resolved. ${c.full_name.split(" ")[0]} has been thanked in the app.`);
      close();
      router.refresh();
    });

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <nav aria-label="What it's about" className="grid w-full max-w-[420px] grid-cols-3 gap-1 rounded-full border border-stone-border bg-white p-[3px]">
          {(["all", "room", "other"] as const).map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => {
                setFilter(f);
                setSelected(new Set());
              }}
              className={cn("cm-press flex h-9 items-center justify-center gap-1.5 rounded-full text-sm font-medium", filter === f ? "bg-soot text-white" : "text-[#57534e]")}
            >
              {f === "all" ? "All" : CATEGORY_WORDS[f]}
              <span className={cn("text-xs tabular-nums", filter === f ? "text-white/70" : "text-warm-gray")}>{counts[f]}</span>
            </button>
          ))}
        </nav>
        {shown.length > 0 && (
          <ExportMenu
            label={filter === "all" ? "Export all as PDF" : `Export ${CATEGORY_WORDS[filter].toLowerCase()} as PDF`}
            href={(a) => exportHref(null, a)}
            className="h-10 border border-stone-border bg-white px-4 text-[13px] text-ink-black hover:border-stone-muted"
          />
        )}
      </div>

      {picked.length > 0 && (
        <div role="toolbar" aria-label="Selected complaints" className="cm-rise sticky top-2 z-10 flex flex-wrap items-center gap-2 rounded-full bg-soot py-1.5 pr-1.5 pl-4 text-sm text-white shadow-seline-card">
          <span className="mr-auto font-medium tabular-nums">{picked.length} selected</span>
          {picked.some((c) => c.status === "open") && (
            <button type="button" disabled={pending} onClick={resolvePicked} className="cm-press inline-flex h-9 items-center gap-1.5 rounded-full bg-cyan-signal px-4 font-medium text-ink-black">
              <Busy pending={pending} text="Resolving…">
                <span className="inline-flex items-center gap-1.5">
                  <Check className="h-4 w-4" strokeWidth={2} aria-hidden="true" /> Mark resolved
                </span>
              </Busy>
            </button>
          )}
          <ExportMenu label="Export selected" href={(a) => exportHref(picked.map((c) => c.id), a)} className="h-9 bg-white/10 px-4 hover:bg-white/15" />
          <button type="button" onClick={() => setSelected(new Set())} aria-label="Clear the selection" className="cm-press inline-flex h-9 w-9 items-center justify-center rounded-full hover:bg-white/10">
            <X className="h-4 w-4" strokeWidth={1.8} aria-hidden="true" />
          </button>
        </div>
      )}

      {shown.length === 0 ? (
        <p className="rounded-[10px] border border-stone-border bg-white px-4 py-3.5 text-[15px] text-warm-gray">Nothing here yet.</p>
      ) : (
        <div className="overflow-hidden rounded-[10px] border border-stone-border bg-white shadow-seline-card">
          <div className="flex items-center gap-3 border-b border-stone-border bg-stone-canvas px-4 py-2 text-[12px] text-warm-gray">
            <input
              type="checkbox"
              checked={allPicked}
              ref={(el) => {
                if (el) el.indeterminate = picked.length > 0 && !allPicked;
              }}
              onChange={() => setSelected(allPicked ? new Set() : new Set(shown.map((c) => c.id)))}
              aria-label={allPicked ? "Select none" : "Select all shown"}
              className="h-[18px] w-[18px] flex-none accent-[#1c1917]"
            />
            <span className="flex-1">
              {shown.length} {shown.length === 1 ? "complaint" : "complaints"} · {openShown} open
            </span>
            <span className="w-16 text-center">Resolved</span>
          </div>
          <ul>
            {shown.map((c) => (
              <li key={c.id} className={cn("flex items-stretch border-t border-stone-border first:border-t-0", selected.has(c.id) && "bg-cyan-tint")}>
                <label className="flex flex-none cursor-pointer items-start py-3.5 pl-4">
                  <input type="checkbox" checked={selected.has(c.id)} onChange={() => toggle(c.id)} aria-label={`Select ${c.full_name}'s complaint`} className="mt-0.5 h-[18px] w-[18px] accent-[#1c1917]" />
                </label>
                <button type="button" onClick={() => open(c)} className="cm-row flex min-w-0 flex-1 items-start gap-3 py-3.5 pr-2 pl-3 text-left text-sm">
                  <span className="flex min-w-0 flex-1 flex-col gap-0.5">
                    <span className="flex items-baseline justify-between gap-3">
                      <span className={cn("truncate", c.unread ? "font-semibold" : "font-medium", c.status === "resolved" && "text-warm-gray")}>
                        {c.full_name}
                        {c.unread && <span className="ml-2 rounded-full bg-cyan-signal px-1.5 py-0.5 align-middle text-[10px] font-semibold text-ink-black">New</span>}
                      </span>
                      <span className="flex-none text-[13px] tabular-nums text-warm-gray">{short(c.created_at)}</span>
                    </span>
                    <span className={cn("line-clamp-2 leading-snug", c.status === "resolved" ? "text-warm-gray" : "text-[#57534e]")}>{c.body}</span>
                    <span className="truncate text-[13px] text-ink-black/80">{place(c)}</span>
                    <span className="flex items-center gap-2 text-[13px] text-warm-gray">
                      <span>{CATEGORY_WORDS[c.category]}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{c.fellowship}</span>
                      {c.photo_url && (
                        <span className="inline-flex flex-none items-center gap-1">
                          <Camera className="h-3 w-3" strokeWidth={1.8} aria-hidden="true" /> Photo
                        </span>
                      )}
                    </span>
                  </span>
                </button>
                <span className="flex w-16 flex-none flex-col items-center gap-0.5 pt-3.5 pr-4 text-center" title={c.resolved_at ? `Resolved ${short(c.resolved_at)}` : "Open"}>
                  {c.status === "resolved" ? (
                    <>
                      <CircleCheck className="h-5 w-5 text-st-paid" strokeWidth={2} aria-label="Resolved" />
                      {c.resolved_at && <span className="text-[11px] leading-tight tabular-nums text-warm-gray">{short(c.resolved_at)}</span>}
                    </>
                  ) : (
                    <span className="mt-0.5 h-[18px] w-[18px] rounded-full border-[1.5px] border-dashed border-stone-muted" aria-label="Open" />
                  )}
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}

      <Sheet
        open={!!current}
        onClose={close}
        title={current?.full_name ?? ""}
        subtitle={current ? `${current.room_label ? `Room ${current.room_label} · ` : ""}${current.status === "open" ? "Open" : "Resolved"}` : null}
        footer={
          current && current.status === "open" ? (
            <button type="button" disabled={pending} aria-busy={pending} onClick={() => resolve(current)} className={`${primaryButtonClass} h-12 flex-1`}>
              <Busy pending={pending} text="Resolving…">
                <span className="inline-flex items-center gap-2">
                  <Check className="h-4 w-4" strokeWidth={2} aria-hidden="true" /> Mark resolved
                </span>
              </Busy>
            </button>
          ) : (
            <button type="button" onClick={close} className="cm-press ml-auto h-11 rounded-full bg-soot px-5 text-sm font-medium text-white">
              Done
            </button>
          )
        }
      >
        {current && (
          <>
            <p className="whitespace-pre-wrap text-[16px] leading-relaxed">{current.body}</p>
            {current.photo_url && (
              <a href={current.photo_url} target="_blank" rel="noreferrer" className="self-start">
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img src={current.photo_url} alt="The photo they sent" loading="lazy" className="max-h-[360px] w-auto max-w-full rounded-[12px] border border-stone-border" />
              </a>
            )}
            <dl className="flex flex-col gap-2.5 rounded-[12px] bg-stone-canvas p-4 text-sm">
              <div className="flex items-start justify-between gap-3">
                <dt className="flex items-center gap-1.5 text-warm-gray">
                  <Clock className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" /> Reported
                </dt>
                <dd className="text-right tabular-nums">{when(current.created_at)}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-warm-gray">From</dt>
                <dd className="text-right">
                  {current.full_name}
                  {!leader && <span className="block tabular-nums text-warm-gray">{localPhone(current.phone)}</span>}
                </dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-warm-gray">Room</dt>
                <dd className="text-right">{current.room_label ?? "No room yet"}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-warm-gray">Block</dt>
                <dd className="text-right">{current.block_name ?? (current.room_label ? "No block" : "No room yet")}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-warm-gray">Room type</dt>
                <dd className="text-right">{current.room_type_name ?? ""}</dd>
              </div>
              <div className="flex items-start justify-between gap-3">
                <dt className="text-warm-gray">Fellowship</dt>
                <dd className="text-right">
                  {current.fellowship} · {current.pfcc}
                </dd>
              </div>
              {current.status === "resolved" && (
                <>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-warm-gray">Resolved</dt>
                    <dd className="text-right tabular-nums">{current.resolved_at ? when(current.resolved_at) : ""}</dd>
                  </div>
                  <div className="flex items-start justify-between gap-3">
                    <dt className="text-warm-gray">Resolved by</dt>
                    <dd className="text-right">{current.resolved_by ? actorName(current.resolved_by, null) : ""}</dd>
                  </div>
                  {current.resolution_note && (
                    <div className="flex items-start justify-between gap-3">
                      <dt className="text-warm-gray">Note</dt>
                      <dd className="text-right">{current.resolution_note}</dd>
                    </div>
                  )}
                </>
              )}
            </dl>
            {current.status === "open" && (
              <Field label="Note for the record (optional)" hint="They're thanked in the app either way. The note shows on their page and in your log.">
                <input className={inputClass} value={note} onChange={(e) => setNote(e.target.value)} maxLength={500} />
              </Field>
            )}
            <ErrorText>{error}</ErrorText>
          </>
        )}
      </Sheet>
    </>
  );
}

/**
 * Export, for one of two readers. In-house: everything. Facility managers:
 * what's wrong and where, without who reported it.
 */
function ExportMenu({ label, href, className }: { label: string; href: (audience: "inhouse" | "facility") => string; className: string }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const shut = (e: KeyboardEvent) => e.key === "Escape" && setOpen(false);
    window.addEventListener("keydown", shut);
    return () => window.removeEventListener("keydown", shut);
  }, [open]);
  const item = "flex flex-col gap-0.5 rounded-[8px] px-3 py-2.5 text-left hover:bg-stone-rail focus-visible:bg-stone-rail";
  return (
    <div className="relative">
      <button type="button" aria-expanded={open} aria-haspopup="menu" onClick={() => setOpen(!open)} className={cn("cm-press inline-flex items-center gap-2 rounded-full font-medium transition-colors", className)}>
        <FileDown className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" /> {label}
        <ChevronDown className="h-3.5 w-3.5" strokeWidth={1.8} aria-hidden="true" />
      </button>
      {open && (
        <>
          <button type="button" aria-hidden="true" tabIndex={-1} className="fixed inset-0 z-20 cursor-default" onClick={() => setOpen(false)} />
          <div role="menu" className="cm-pop absolute right-0 z-30 mt-2 flex w-72 flex-col gap-0.5 rounded-[12px] border border-stone-border bg-white p-1.5 text-ink-black shadow-[0_12px_45px_rgba(17,12,46,.12)]">
            <a role="menuitem" href={href("inhouse")} download onClick={() => setOpen(false)} className={item}>
              <span className="text-[14px] font-medium">For in-house</span>
              <span className="text-[12px] text-warm-gray">Everything, with names and phone numbers</span>
            </a>
            <a role="menuitem" href={href("facility")} download onClick={() => setOpen(false)} className={item}>
              <span className="text-[14px] font-medium">For facility managers</span>
              <span className="text-[12px] text-warm-gray">What and where only, no personal details</span>
            </a>
          </div>
        </>
      )}
    </div>
  );
}
