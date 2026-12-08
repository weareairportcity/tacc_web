"use client";

// A short sound for each answer (iPhones don't vibrate from a web page), plus a buzz where the phone can.
export type Tone = "go" | "seen" | "pay" | "stop" | "kept";

let audio: AudioContext | null = null;

/** Sound needs a tap first: call this from one. */
export function unlockSound() {
  try {
    audio ??= new AudioContext();
    if (audio.state === "suspended") void audio.resume();
  } catch {}
}

const NOTES: Record<Tone, [frequency: number, seconds: number][]> = {
  go: [[880, 0.07], [1320, 0.1]],
  kept: [[880, 0.07], [1100, 0.1]],
  seen: [[660, 0.09], [660, 0.09]],
  pay: [[520, 0.12], [390, 0.18]],
  stop: [[220, 0.16], [180, 0.26]],
};

export function signal(tone: Tone) {
  navigator.vibrate?.(tone === "go" || tone === "kept" ? 60 : tone === "seen" ? [40, 60, 40] : [80, 60, 80]);
  if (!audio || audio.state !== "running") return;
  let at = audio.currentTime;
  for (const [frequency, seconds] of NOTES[tone]) {
    const osc = audio.createOscillator();
    const gain = audio.createGain();
    osc.type = tone === "stop" ? "square" : "sine";
    osc.frequency.value = frequency;
    gain.gain.setValueAtTime(tone === "stop" ? 0.08 : 0.18, at);
    gain.gain.exponentialRampToValueAtTime(0.001, at + seconds);
    osc.connect(gain).connect(audio.destination);
    osc.start(at);
    osc.stop(at + seconds);
    at += seconds + 0.04;
  }
}
