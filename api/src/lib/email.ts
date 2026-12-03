const RESEND_URL = 'https://api.resend.com/emails';
// Resend's shared sender works without verifying a domain, but only delivers to the Resend
// account's own address. Set NOTIFY_EMAIL_FROM once a domain is verified there.
const DEFAULT_FROM = 'Portfolio <onboarding@resend.dev>';

export interface Email {
  to: string;
  subject: string;
  text: string;
  replyTo?: string;
}

export const emailConfigured = () => Boolean(process.env.RESEND_API_KEY);

// Resend's free tier sends 100 emails a day. One shared daily budget keeps abuse (a flood of
// contact messages) from using it up, and part of it is kept back for error alerts, so the owner
// still hears that something is wrong. EMAIL_MAX_PER_DAY / EMAIL_ALERT_RESERVE tune it.
const budgetNum = (name: string, fallback: number) => {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value >= 0 && process.env[name] !== '' ? value : fallback;
};
let budget = { day: '', sent: 0, warned: false };

export const resetEmailBudget = () => {
  budget = { day: '', sent: 0, warned: false };
};

const withinBudget = (kind: EmailKind) => {
  const today = new Date().toISOString().slice(0, 10);
  if (budget.day !== today) budget = { day: today, sent: 0, warned: false };
  const max = budgetNum('EMAIL_MAX_PER_DAY', 90);
  const limit = kind === 'alert' ? max : max - budgetNum('EMAIL_ALERT_RESERVE', 15);
  if (budget.sent >= limit) {
    if (!budget.warned) console.error(`Daily email budget reached (${budget.sent} sent today): not sending.`);
    budget.warned = true;
    return false;
  }
  budget.sent += 1;
  return true;
};

export type EmailKind = 'message' | 'alert';

/**
 * Sends a plain-text email through Resend. Never throws: returns false and logs the reason, so a
 * mail problem can't fail the request that triggered it. `label` names the sender in that log line.
 */
export const sendEmail = async (
  label: string,
  email: Email,
  kind: EmailKind = 'message'
): Promise<boolean> => {
  const key = process.env.RESEND_API_KEY;
  if (!key) return false;
  if (!withinBudget(kind)) return false;
  try {
    const res = await fetch(RESEND_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({
        from: process.env.NOTIFY_EMAIL_FROM || DEFAULT_FROM,
        to: [email.to],
        reply_to: email.replyTo,
        // One line, bounded: subjects are often built from untrusted text.
        subject: email.subject.replace(/[\r\n]+/g, ' ').slice(0, 200),
        text: email.text,
      }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.ok) return true;
    console.error(`${label} failed: HTTP ${res.status}`, await res.text());
  } catch (error) {
    console.error(`${label} failed:`, (error as Error).message);
  }
  return false;
};
