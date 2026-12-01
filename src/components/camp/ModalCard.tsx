"use client";

import { useEffect, useRef } from "react";
import { createPortal } from "react-dom";

/**
 * A pop-up that always sits on top. It is a native modal <dialog>, which the browser puts in its top
 * layer, so it shows above a side panel (also a <dialog>) it was opened from. A plain fixed div with a
 * z-index ended up underneath that panel, which covered part of it. Escape cancels it.
 */
export function ModalCard({ label, onCancel, children }: { label: string; onCancel: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);
  return createPortal(
    <dialog
      ref={ref}
      aria-label={label}
      className="fixed inset-0 m-0 h-full max-h-none w-full max-w-none bg-transparent p-0 backdrop:bg-black/40"
      onCancel={(e) => {
        e.preventDefault();
        onCancel();
      }}
    >
      <div className="flex h-full items-end justify-center sm:items-center sm:p-4">{children}</div>
    </dialog>,
    document.body,
  );
}
