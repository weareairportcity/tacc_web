/** Moolre mobile money: the number and network a payment prompt goes to. Shared by server actions and the pay sheet. */
export type Channel = "MTN" | "TELECEL" | "AT";
export type Payer = { phone: string; channel: Channel };
export const CHANNELS: { value: Channel; label: string }[] = [
  { value: "MTN", label: "MTN" },
  { value: "TELECEL", label: "Telecel" },
  { value: "AT", label: "AirtelTigo" },
];

/** What a bulk payment answers when it needs the payer's MoMo number first (Moolre). */
export const MOMO_NEEDED = "MOMO_NUMBER_NEEDED";

/** What starting a payment gives back: where to wait for the answer, and whether Moolre wants an SMS code first. */
export type Started = { url: string; needsOtp: boolean; reference: string };

/** A best guess at the network from the number's first digits, so most people needn't pick. */
export function guessChannel(phone: string): Channel | null {
  const d = phone.replace(/\D/g, "").replace(/^233/, "0");
  const p = d.slice(0, 3);
  if (["024", "054", "055", "059", "025", "053"].includes(p)) return "MTN";
  if (["020", "050"].includes(p)) return "TELECEL";
  if (["026", "056", "027", "057"].includes(p)) return "AT";
  return null;
}
