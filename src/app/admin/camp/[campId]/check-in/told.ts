"use client";

import { useCallback, useEffect, useRef } from "react";
import type { ScanMode } from "@/lib/camp/checkin";
import { tellScanAction } from "../../actions";

type Owed = { id: string; mode: ScanMode };

/**
 * Who is still to be told their scan went through. They're told when the phone
 * moves on from their card, so Undo can stop it. Kept on the phone, so closing
 * the app (or losing signal) only delays it; the server tells each person once.
 */
export function useTellOnNext(campId: string) {
  const key = `commune.scanTell.${campId}`;
  const showing = useRef<string | null>(null);
  const list = useCallback((): Owed[] => {
    try {
      return JSON.parse(localStorage.getItem(key) ?? "[]");
    } catch {
      return [];
    }
  }, [key]);
  const save = useCallback(
    (next: Owed[]) => {
      try {
        localStorage.setItem(key, JSON.stringify(next.slice(-100)));
      } catch {}
    },
    [key],
  );
  const sending = useRef(new Set<string>());
  const flush = useCallback(() => {
    for (const o of list()) {
      const k = `${o.mode}:${o.id}`;
      if (k === showing.current || sending.current.has(k)) continue;
      sending.current.add(k);
      tellScanAction(campId, o.id, o.mode)
        .then(() => save(list().filter((x) => `${x.mode}:${x.id}` !== k)))
        .catch(() => null)
        .finally(() => sending.current.delete(k));
    }
  }, [campId, list, save]);

  /** Their card is up: remember them, but don't send yet. */
  const owe = useCallback(
    (id: string, mode: ScanMode) => {
      showing.current = `${mode}:${id}`;
      save([...list().filter((x) => !(x.id === id && x.mode === mode)), { id, mode }]);
    },
    [list, save],
  );
  /** The phone moved on: send. */
  const moveOn = useCallback(() => {
    showing.current = null;
    flush();
  }, [flush]);
  /** Undone: never send. */
  const forget = useCallback(
    (id: string, mode: ScanMode) => {
      if (showing.current === `${mode}:${id}`) showing.current = null;
      save(list().filter((x) => !(x.id === id && x.mode === mode)));
    },
    [list, save],
  );

  // Anything left from last time, and anything waiting when the signal returns or the page is put away.
  useEffect(() => {
    flush();
    const away = () => document.visibilityState === "hidden" && moveOn();
    window.addEventListener("online", flush);
    document.addEventListener("visibilitychange", away);
    return () => {
      window.removeEventListener("online", flush);
      document.removeEventListener("visibilitychange", away);
      moveOn();
    };
  }, [flush, moveOn]);

  return { owe, moveOn, forget };
}
