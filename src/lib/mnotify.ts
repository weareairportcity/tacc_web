import axios from 'axios';
import { plainSms } from './sms-plain';

// Ensure you have MNOTIFY_API_KEY in your .env file
const MNOTIFY_API_KEY = process.env.MNOTIFY_API_KEY || '';
const MNOTIFY_SENDER_ID = process.env.MNOTIFY_SENDER_ID || 'TACCBooking';
const ADMIN_PHONE = process.env.ADMIN_PHONE || '0200000000'; // Set default/fallback for admin

/**
 * Converts a Ghana phone number to the international format required by mNotify.
 * e.g. 0550076503 -> 233550076503
 *      +233550076503 -> 233550076503
 */
function formatGhanaPhone(phone: string): string {
  const digits = phone.replace(/\D/g, ''); // strip non-digits
  if (digits.startsWith('233')) return digits;
  if (digits.startsWith('0')) return '233' + digits.slice(1);
  return '233' + digits; // assume missing leading 0
}

/** Made-up numbers for test people: never texted. */
export const isTestPhone = (phone: string) => /^(?:\+?233|0)00/.test(String(phone).replace(/\s/g, ''));

/** Commune's (camp) texts come from their own approved sender ID. */
export const COMMUNE_SENDER = 'Commune';

/** One message to one number, or the same message to several (one mNotify request). */
export async function sendSMS(recipient: string | string[], message: string, sender: string = MNOTIFY_SENDER_ID) {
  if (!MNOTIFY_API_KEY) {
    console.warn('mNotify API key is not set. Skipping SMS sending.');
    return false;
  }

  // 233000…: made-up numbers for test people (Commune's key test camp). No real number starts 000, and none is ever texted.
  const recipients = (Array.isArray(recipient) ? recipient : [recipient]).map(formatGhanaPhone).filter((p) => !isTestPhone(p));
  if (!recipients.length) return false;
  // Logged without the full number: Vercel logs aren't the place for phone numbers.
  const formattedPhone = recipients.length === 1 ? `…${recipients[0].slice(-3)}` : `${recipients.length} recipients`;
  const url = `https://api.mnotify.com/api/sms/quick?key=${MNOTIFY_API_KEY}`;

  const payload = {
    recipient: recipients, // mNotify expects an array
    sender,
    message: plainSms(message), // GSM-7 only, so a stray curly quote doesn't double the cost
    is_schedule: 'false',
    schedule_date: ''
  };

  try {
    const response = await axios.post(url, payload, {
      headers: { 'Content-Type': 'application/json' }
    });
    console.log(`SMS sent to ${formattedPhone}:`, response.data);
    return true;
  } catch (error) {
    const detail = axios.isAxiosError(error) ? (error.response?.data ?? error.message) : String(error);
    console.error(`Error sending SMS to ${formattedPhone}:`, detail);
    return false;
  }
}

/** Credits left on the mNotify account, or null if it can't be read right now. */
export async function smsBalance(): Promise<number | null> {
  if (!MNOTIFY_API_KEY) return null;
  try {
    const r = await fetch(`https://api.mnotify.com/api/balance/sms?key=${encodeURIComponent(MNOTIFY_API_KEY)}`, { cache: "no-store", signal: AbortSignal.timeout(5000) });
    const data = (await r.json()) as { balance?: unknown };
    return typeof data.balance === "number" ? data.balance : null;
  } catch {
    return null;
  }
}

export async function sendBookingNotifications(userPhone: string, userName: string, date: string, time: string, attendees: number = 1) {
  const guestText = attendees > 1 ? ` for ${attendees} people` : '';
  const userMessage = `Hello ${userName}, your meeting with the Pastor${guestText} on ${date} at ${time} has been scheduled successfully. - The Airport City Church`;
  const adminMessage = `New Meeting Alert: ${userName} has booked a session${guestText} on ${date} at ${time}. Phone: ${userPhone}`;

  // Send to User
  await sendSMS(userPhone, userMessage);

  // Send to Admin
  await sendSMS(ADMIN_PHONE, adminMessage);
}
export async function sendThankYouSMS(phone: string, name: string) {
  const message = `Hello ${name}, thank you for meeting with Pastor today. We hope the session was a blessing to you. - The Airport City Church`;
  return await sendSMS(phone, message);
}

export async function sendCancellationSMS(phone: string, name: string, date: string, time: string, cancellationReason?: string) {
  const reasonText = cancellationReason && cancellationReason.trim() ? ` Reason: ${cancellationReason.trim()}.` : '';
  const message = `Hello ${name}, your meeting with Pastor on ${date} at ${time} has been cancelled.${reasonText} Please check your email or visit our site to reschedule. - The Airport City Church`;
  return await sendSMS(phone, message);
}
