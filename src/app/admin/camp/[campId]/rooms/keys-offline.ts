"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { KeyRoom, KeyOp } from "@/lib/camp/room-keys";
import { syncKeyOpsAction } from "../../actions";

/**
 * Key hand-outs made with no signal. Only for rooms given to this distributor, so another
 * distributor can't be handing out the same key. They wait on this phone, and go to the server
 * (one call for all of them) as soon as there's signal. The server hands a key out only if
 * nobody else has it; if someone does, the hand-out is refused and shown here as a conflict.
 */

export type QueuedKey = KeyOp & { room_label: string; person_name?: string; tries: number };
export type KeyConflict = { id: string; room_label: string; message: string };

const qKey = (campId: string) => `commune-key-queue:${campId}`;
const cKey = (campId: string) => `commune-key-conflicts:${campId}`;

function read<T>(key: string): T[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? "[]");
    return Array.isArray(v) ? v : [];
  } catch {
    return [];
  }
}
const write = (key: string, v: unknown[]) => {
  try {
    localStorage.setItem(key, JSON.stringify(v));
  } catch {}
};

const MAX_TRIES = 40;
const EVERY_MS = 20_000;

export function useKeyQueue(campId: string, active: boolean) {
  const router = useRouter();
  const [queue, setQueue] = useState<QueuedKey[]>([]);
  const [conflicts, setConflicts] = useState<KeyConflict[]>([]);
  const [online, setOnline] = useState(true);
  const busy = useRef(false);

  useEffect(() => {
    // Read once on the phone after load: the saved hand-outs are not known on the server.
    /* eslint-disable react-hooks/set-state-in-effect */
    setQueue(read<QueuedKey>(qKey(campId)));
    setConflicts(read<KeyConflict>(cKey(campId)));
    const sync = () => setOnline(navigator.onLine);
    sync();
    /* eslint-enable react-hooks/set-state-in-effect */
    window.addEventListener("online", sync);
    window.addEventListener("offline", sync);
    return () => {
      window.removeEventListener("online", sync);
      window.removeEventListener("offline", sync);
    };
  }, [campId]);

  const save = useCallback(
    (next: QueuedKey[]) => {
      setQueue(next);
      write(qKey(campId), next);
    },
    [campId],
  );

  /** Saves a hand-out; a newer one for the same room replaces the older. */
  const add = useCallback(
    (op: Omit<QueuedKey, "id" | "tries">) => {
      const current = read<QueuedKey>(qKey(campId)).filter((o) => o.room_id !== op.room_id);
      save([...current, { ...op, id: crypto.randomUUID(), tries: 0 }]);
    },
    [campId, save],
  );

  const dismiss = useCallback(
    (id: string) => {
      const next = read<KeyConflict>(cKey(campId)).filter((c) => c.id !== id);
      setConflicts(next);
      write(cKey(campId), next);
    },
    [campId],
  );

  // Only runs while something is waiting and there's signal: nothing is sent otherwise.
  useEffect(() => {
    if (!active || !queue.length || !online) return;
    const send = async () => {
      if (busy.current || !navigator.onLine) return;
      const waiting = read<QueuedKey>(qKey(campId));
      if (!waiting.length) return;
      busy.current = true;
      try {
        const r = await syncKeyOpsAction(
          campId,
          waiting.map(({ id, kind, room_id, registration_id, expected }) => ({ id, kind, room_id, registration_id, expected })),
        );
        if (!r.ok) return;
        const answers = new Map(r.data.map((x) => [x.id, x]));
        const keep: QueuedKey[] = [];
        const bad: KeyConflict[] = [];
        for (const op of waiting) {
          const a = answers.get(op.id);
          if (!a) keep.push(op);
          else if (a.ok) continue;
          else if (a.retry && op.tries + 1 < MAX_TRIES) keep.push({ ...op, tries: op.tries + 1 });
          else bad.push({ id: op.id, room_label: op.room_label, message: a.message });
        }
        save(keep);
        if (bad.length) {
          const all = [...read<KeyConflict>(cKey(campId)), ...bad];
          setConflicts(all);
          write(cKey(campId), all);
        }
        router.refresh();
      } finally {
        busy.current = false;
      }
    };
    void send();
    const t = setInterval(send, EVERY_MS);
    return () => clearInterval(t);
  }, [active, queue.length, online, campId, save, router]);

  return { queue, conflicts, online, add, dismiss };
}

/** The server's rooms with this phone's waiting hand-outs applied, so the screen shows what the phone did. */
export function overlayKeys(rows: KeyRoom[], queue: QueuedKey[]): KeyRoom[] {
  if (!queue.length) return rows;
  const by = new Map(queue.map((o) => [o.room_id, o]));
  return rows.map((r) => {
    const o = by.get(r.id);
    if (!o) return r;
    if (o.kind === "give" && o.registration_id) {
      return { ...r, holder: { registration_id: o.registration_id, full_name: o.person_name ?? "Room rep" }, given_by: "you (waiting to send)", given_at: null };
    }
    return { ...r, holder: null, given_by: null, given_at: null };
  });
}

export const usePendingRooms = (queue: QueuedKey[]) => useMemo(() => new Set(queue.map((o) => o.room_id)), [queue]);
