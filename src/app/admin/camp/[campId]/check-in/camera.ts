"use client";

import { useCallback, useEffect, useRef, useState } from "react";

/**
 * One camera for the whole visit. iPhones can ask "Allow camera?" again each
 * time a page asks for it, so it's asked for once and kept while moving around
 * the app, and let go only after a while with nobody scanning.
 */
const KEEP = 90_000;
let stream: MediaStream | null = null;
let opening: Promise<MediaStream> | null = null;
let idle: ReturnType<typeof setTimeout> | undefined;

const live = () => !!stream?.getVideoTracks().some((t) => t.readyState === "live");

function acquire(): Promise<MediaStream> {
  clearTimeout(idle);
  if (live()) return Promise.resolve(stream!);
  opening ??= navigator.mediaDevices
    .getUserMedia({ audio: false, video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } })
    .then((s) => (stream = s))
    .finally(() => (opening = null));
  return opening;
}

function release() {
  clearTimeout(idle);
  idle = setTimeout(() => {
    stream?.getTracks().forEach((t) => t.stop());
    stream = null;
  }, KEEP);
}

/** Whether the camera can start without asking anything. */
async function allowedAlready() {
  if (live()) return true;
  try {
    return (await navigator.permissions.query({ name: "camera" as PermissionName })).state === "granted";
  } catch {
    return false;
  }
}

// Reading a QR from the camera, in the page, on every phone: the browser's own
// BarcodeDetector where there is one (Chrome on Android), jsQR otherwise (iPhone,
// Samsung Internet, Firefox), loaded only when the camera opens.
type Detector = { detect: (source: CanvasImageSource) => Promise<{ rawValue: string }[]> };

async function qrReader(): Promise<(video: HTMLVideoElement) => Promise<string | null>> {
  const D = (globalThis as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector;
  if (D) {
    const native = new D({ formats: ["qr_code"] });
    return async (video) => (await native.detect(video).catch(() => []))[0]?.rawValue ?? null;
  }
  const { default: jsQR } = await import("jsqr");
  const canvas = document.createElement("canvas");
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  return async (video) => {
    const { videoWidth: w, videoHeight: h } = video;
    if (!w) return null;
    // Only the middle square (where the frame is), made smaller: quick enough for old phones.
    const side = Math.min(w, h);
    const size = Math.min(side, 480);
    canvas.width = canvas.height = size;
    ctx.drawImage(video, (w - side) / 2, (h - side) / 2, side, side, 0, 0, size, size);
    const frame = ctx.getImageData(0, 0, size, size);
    return jsQR(frame.data, size, size, { inversionAttempts: "dontInvert" })?.data ?? null;
  };
}

/** How often a frame is read. */
const EVERY = 100;

export type Torch = { on: boolean; toggle: () => void };

/**
 * Runs the camera into `video` while `want`, and hands each QR read to
 * `onRead`. `state`: "ask" until they've tapped (or already allowed it),
 * "on", or "blocked" when the phone wouldn't open it.
 */
export function useScanner(want: boolean, paused: () => boolean, onRead: (text: string) => void) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<"checking" | "ask" | "on" | "blocked">("checking");
  const [torch, setTorch] = useState<Torch | null>(null);
  // Bumped when the page comes back to the front, to wake the picture.
  const [wake, setWake] = useState(0);
  const latest = useRef({ paused, onRead });
  useEffect(() => {
    latest.current = { paused, onRead };
  });

  useEffect(() => {
    let stop = false;
    allowedAlready().then((yes) => !stop && setState((s) => (s === "checking" ? (yes ? "on" : "ask") : s)));
    const onVis = () => {
      if (document.visibilityState === "visible") setWake((n) => n + 1);
      else release();
    };
    document.addEventListener("visibilitychange", onVis);
    return () => {
      stop = true;
      document.removeEventListener("visibilitychange", onVis);
    };
  }, []);

  useEffect(() => {
    if (!want || state !== "on") return;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let stopped = false;
    (async () => {
      try {
        const [media, read] = await Promise.all([acquire(), qrReader()]);
        const el = video.current;
        if (stopped || !el) return;
        if (el.srcObject !== media) el.srcObject = media;
        await el.play().catch(() => null);
        const track = media.getVideoTracks()[0];
        if ((track?.getCapabilities?.() as { torch?: boolean } | undefined)?.torch) {
          const make = (on: boolean): Torch => ({
            on,
            toggle: () => {
              track.applyConstraints({ advanced: [{ torch: !on } as MediaTrackConstraintSet] }).catch(() => null);
              setTorch(make(!on));
            },
          });
          setTorch(make(!!(track.getSettings() as { torch?: boolean }).torch));
        }
        const tick = async () => {
          if (stopped) return;
          if (video.current && document.visibilityState === "visible" && !latest.current.paused()) {
            const text = await read(video.current).catch(() => null);
            if (text && !stopped && !latest.current.paused()) latest.current.onRead(text);
          }
          timer = setTimeout(tick, EVERY);
        };
        tick();
      } catch {
        if (!stopped) setState("blocked");
      }
    })();
    return () => {
      stopped = true;
      clearTimeout(timer);
      setTorch(null);
      release();
    };
  }, [want, state, wake]);

  const turnOn = useCallback(() => setState("on"), []);
  return { video, state, torch, turnOn };
}
