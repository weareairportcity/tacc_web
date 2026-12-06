"use client";

import { useState } from "react";
import { FolderDown } from "lucide-react";
import type { ZipNote } from "./zip";

/** Zips every photo with a CSV of names and letters, in the browser. */
export function ExportZipButton({ notes }: { notes: ZipNote[] }) {
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  async function exportZip() {
    setError(null);
    setProgress(0);
    try {
      const { buildPhotoZip } = await import("./zip");
      const blob = await buildPhotoZip(notes, setProgress);
      const url = URL.createObjectURL(blob);
      const a = document.createElement("a");
      a.href = url;
      a.download = "Grace in Continuity - Photos.zip";
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
    } catch (err) {
      console.error(err);
      setError("We could not make the zip. Please check your internet and try again.");
    } finally {
      setProgress(null);
    }
  }

  return (
    <span className="flex flex-col items-end gap-1">
      <button
        type="button"
        onClick={exportZip}
        disabled={progress !== null}
        className="inline-flex items-center gap-1.5 rounded-full bg-[#2b2724] px-4 py-2 text-sm font-medium text-white transition-opacity disabled:opacity-60"
      >
        <FolderDown className="h-4 w-4" />
        {progress === null ? "Export photos" : `Zipping… ${Math.round(progress * 100)}%`}
      </button>
      {error && <span className="max-w-60 text-right text-xs text-[#b4562e]">{error}</span>}
    </span>
  );
}
