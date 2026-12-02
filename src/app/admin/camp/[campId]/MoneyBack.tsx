"use client";

import { useCallback, useEffect, useState } from "react";
import { Clock, Copy, TriangleAlert } from "lucide-react";
import { InlineConfirm } from "@/components/camp/sheet";
import { useToast } from "@/components/camp/toast";
import { useOneAtATime } from "@/components/camp/useOneAtATime";
import { ErrorText, Field, formatAccraWhen, inputClass, primaryButtonClass } from "@/components/camp/ui";
import { CHANNELS, guessChannel, type Channel } from "@/lib/camp/momo";
import { formatCedis } from "@/lib/camp/money";
import type { Payout, RefundOptions } from "@/lib/camp/payouts";
import { cn } from "@/lib/utils";
import { checkRefundAction, refundNameAction, refundOptionsAction, releaseRefundAction, sendRefundAction } from "../actions";

const spaced = (p: string) => (/^0\d{9}$/.test(p) ? `${p.slice(0, 3)} ${p.slice(3, 6)} ${p.slice(6)}` : p);
const networkWord = (c: Channel | null) => CHANNELS.find((x) => x.value === c)?.label ?? "";
const quietButton = "cm-press h-12 rounded-full border border-stone-border bg-white px-5 text-sm font-medium";
const OTHER = "other";

/**
 * Getting money back to someone, wherever a coordinator does that. Shows the
 * numbers they paid from. With Moolre sending switched on, it sends from the
 * wallet after showing whose number it is; otherwise (or on "I sent it
 * myself") it shows `children`, the form that records money sent by hand.
 */
export function MoneyBack({
  campId,
  registrationId,
  first,
  amount,
  note,
  requestId,
  fields,
  secondary,
  onSent,
  children,
}: {
  campId: string;
  registrationId: string;
  first: string;
  /** In cedis, as typed. */
  amount: string;
  note: string;
  requestId?: string;
  /** The amount and note boxes. Hidden while a transfer is on the way. */
  fields: React.ReactNode;
  /** The button beside Send: Cancel or Decline. */
  secondary?: React.ReactNode;
  /** `moved` is true when a downgrade went through with it. */
  onSent: (message: string, moved: boolean) => void;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [options, setOptions] = useState<RefundOptions | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState("");
  const [other, setOther] = useState("");
  const [channel, setChannel] = useState<Channel | "">("");
  const [byHand, setByHand] = useState(false);
  const [confirm, setConfirm] = useState<{ name: string; phone: string; channel: Channel } | null>(null);
  const [pending, start] = useOneAtATime();

  const load = useCallback(
    () =>
      refundOptionsAction(campId, registrationId).then((r) => {
        if (!r.ok) {
          setError(r.error);
          // Sending by hand still works without the numbers.
          return setOptions({ ready: false, paidFrom: [], latest: null });
        }
        setOptions(r.data);
        const top = r.data.paidFrom[0];
        setPicked((was) => was || (top ? top.phone : OTHER));
        setChannel((was) => was || (top?.channel ?? ""));
      }),
    [campId, registrationId],
  );
  useEffect(() => {
    load();
  }, [load]);

  if (!options) return <p className="text-sm text-warm-gray">Finding the number that paid…</p>;
  if (options.latest?.status === "pending") return <OnTheWay campId={campId} payout={options.latest} onChanged={load} />;

  const phone = picked === OTHER ? other.trim() : picked;
  const copy = (value: string) => navigator.clipboard?.writeText(value).then(() => toast("Number copied"));
  const choose = (value: string, c: Channel | null) => {
    setPicked(value);
    setChannel(c ?? "");
    setConfirm(null);
    setError("");
  };
  const sending = options.ready && !byHand;
  const last = options.latest;

  return (
    <>
      {fields}
      {last && (last.status === "failed" || last.status === "reversed") && (
        <p className="flex items-start gap-2 text-sm leading-snug">
          <TriangleAlert className="mt-0.5 h-4 w-4 flex-none" strokeWidth={1.7} aria-hidden="true" />
          <span>
            The last transfer of {formatCedis(last.amount_pesewas)} didn&apos;t reach them. {last.problem}
          </span>
        </p>
      )}

      {options.paidFrom.length > 0 ? (
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-sm font-medium">{options.paidFrom.length === 1 ? "Paid from" : "Paid from these numbers"}</legend>
          <div className="overflow-hidden rounded-[10px] border border-stone-border bg-white">
            {options.paidFrom.map((n) => (
              <div key={n.phone} className="flex items-center gap-1 border-t border-stone-border pr-1.5 first:border-t-0">
                <label className="flex min-h-14 min-w-0 flex-1 cursor-pointer items-center gap-3 py-2 pl-3.5">
                  {sending && <input type="radio" name="refund-number" className="h-4 w-4 flex-none accent-[#1c1917]" checked={picked === n.phone} onChange={() => choose(n.phone, n.channel)} />}
                  <span className="flex min-w-0 flex-col">
                    <span className="text-[15px] font-medium tabular-nums">
                      {spaced(n.phone)}
                      {n.channel && <span className="font-normal text-warm-gray"> · {networkWord(n.channel)}</span>}
                    </span>
                    <span className="truncate text-[13px] text-warm-gray" suppressHydrationWarning>
                      {formatCedis(n.amount_pesewas)} · {formatAccraWhen(n.last_paid_at)}
                      {n.paid_by && ` · by ${n.paid_by.split("@")[0]}`}
                    </span>
                  </span>
                </label>
                <button type="button" onClick={() => copy(n.phone)} aria-label={`Copy ${spaced(n.phone)}`} className="cm-press grid h-11 w-11 flex-none place-items-center rounded-full">
                  <Copy className="h-4 w-4" strokeWidth={1.6} aria-hidden="true" />
                </button>
              </div>
            ))}
            {sending && (
              <label className="flex min-h-12 cursor-pointer items-center gap-3 border-t border-stone-border pl-3.5 text-[15px]">
                <input type="radio" name="refund-number" className="h-4 w-4 flex-none accent-[#1c1917]" checked={picked === OTHER} onChange={() => choose(OTHER, guessChannel(other))} />
                Another number
              </label>
            )}
          </div>
        </fieldset>
      ) : (
        <p className="text-sm text-warm-gray">No paying number is saved for {first}. Check with them which number to use.</p>
      )}

      {sending ? (
        <>
          {picked === OTHER && (
            <Field label="Mobile money number">
              <input
                inputMode="tel"
                autoComplete="off"
                className={`${inputClass} text-base tabular-nums`}
                value={other}
                onChange={(e) => {
                  setOther(e.target.value);
                  setConfirm(null);
                  const guess = guessChannel(e.target.value);
                  if (guess) setChannel(guess);
                }}
              />
            </Field>
          )}
          <div role="group" aria-label="Network" className="flex gap-1.5">
            {CHANNELS.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={channel === c.value}
                onClick={() => {
                  setChannel(c.value);
                  setConfirm(null);
                }}
                className={cn("cm-press h-11 flex-1 rounded-full border text-sm font-medium", channel === c.value ? "border-soot bg-soot text-white" : "border-stone-border bg-white")}
              >
                {c.label}
              </button>
            ))}
          </div>
          <ErrorText>{error}</ErrorText>
          {confirm ? (
            <InlineConfirm
              question={`Send GHS ${amount} to ${confirm.name}?`}
              detail={`${spaced(confirm.phone)} · ${networkWord(confirm.channel)}. It leaves the Moolre wallet now and can't be taken back.`}
              confirmLabel="Yes, send it"
              primary
              pending={pending}
              onCancel={() => setConfirm(null)}
              onConfirm={() =>
                start(async () => {
                  setError("");
                  const r = await sendRefundAction(campId, registrationId, { amountCedis: amount, phone: confirm.phone, channel: confirm.channel, receiverName: confirm.name, note, requestId });
                  setConfirm(null);
                  if (!r.ok) return setError(r.error);
                  if (r.data.status === "failed") {
                    await load();
                    return;
                  }
                  if (r.data.status === "pending") {
                    await load();
                    return toast("Sent to Moolre. Waiting for them to confirm.");
                  }
                  await load();
                  onSent(r.data.warning ?? `Sent GHS ${amount} to ${first}`, r.data.moved);
                })
              }
            />
          ) : (
            <div className="flex gap-2">
              {secondary}
              <button
                type="button"
                disabled={pending || !phone || !channel || !amount.trim()}
                aria-busy={pending}
                onClick={() =>
                  start(async () => {
                    setError("");
                    const r = await refundNameAction(phone, channel as Channel);
                    if (!r.ok) return setError(r.error);
                    setConfirm(r.data);
                  })
                }
                className={`${primaryButtonClass} h-12 flex-1`}
              >
                {pending ? "Checking the name…" : "Send with Moolre"}
              </button>
            </div>
          )}
          <button type="button" onClick={() => setByHand(true)} className="min-h-11 self-start text-sm underline underline-offset-[3px]">
            I sent it myself
          </button>
        </>
      ) : (
        <>
          <ErrorText>{error}</ErrorText>
          {children}
          {options.ready && (
            <button type="button" onClick={() => setByHand(false)} className="min-h-11 self-start text-sm underline underline-offset-[3px]">
              Send with Moolre instead
            </button>
          )}
        </>
      )}
    </>
  );
}

/** A transfer Moolre hasn't confirmed. Nothing else can be sent until it has. */
function OnTheWay({ campId, payout, onChanged }: { campId: string; payout: Payout; onChanged: () => Promise<unknown> }) {
  const toast = useToast();
  const [error, setError] = useState("");
  const [missing, setMissing] = useState(false);
  const [releasing, setReleasing] = useState(false);
  const [pending, start] = useOneAtATime();
  return (
    <div className="flex flex-col gap-3 rounded-[10px] bg-stone-canvas p-4">
      <p className="flex items-start gap-2.5 text-sm leading-relaxed">
        <Clock className="mt-0.5 h-4 w-4 flex-none" strokeWidth={1.7} aria-hidden="true" />
        <span>
          {formatCedis(payout.amount_pesewas)} is on its way to <span className="tabular-nums">{spaced(payout.phone)}</span>
          {payout.receiver_name && ` (${payout.receiver_name})`}. Don&apos;t send it again. Commune checks every 10 minutes.
        </span>
      </p>
      {missing && <p className="text-sm leading-relaxed">Moolre has no record of this transfer. Look in the Moolre app before you release it.</p>}
      <ErrorText>{error}</ErrorText>
      {releasing ? (
        <InlineConfirm
          question="Release this transfer?"
          detail="Only if the Moolre app shows no money left. You'll be able to send it again."
          confirmLabel="Yes, release it"
          pending={pending}
          onCancel={() => setReleasing(false)}
          onConfirm={() =>
            start(async () => {
              const r = await releaseRefundAction(campId, payout.id);
              setReleasing(false);
              if (!r.ok) return setError(r.error);
              await onChanged();
            })
          }
        />
      ) : (
        <div className="flex gap-2">
          {missing && (
            <button type="button" onClick={() => setReleasing(true)} className={quietButton}>
              Release
            </button>
          )}
          <button
            type="button"
            disabled={pending}
            aria-busy={pending}
            onClick={() =>
              start(async () => {
                setError("");
                const r = await checkRefundAction(campId, payout.id);
                if (!r.ok) return setError(r.error);
                setMissing(r.data.missing);
                if (r.data.status === "pending") return void toast("Still waiting for Moolre");
                toast(r.data.status === "success" ? "Moolre confirmed it" : "It didn't go through");
                await onChanged();
              })
            }
            className={`${quietButton} flex-1`}
          >
            {pending ? "Checking…" : "Check now"}
          </button>
        </div>
      )}
    </div>
  );
}
