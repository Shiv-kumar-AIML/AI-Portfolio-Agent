import type { MessageSource } from '@prisma/client';
import prisma from '../lib/prisma';
import { emailConfigured, sendEmail } from '../lib/email';
import { reportError } from './AlertService';
import { getProfile } from './ContentService';

interface NewMessage {
  name: string;
  email: string;
  message: string;
  source: MessageSource;
  sessionId?: string | null;
}

// The name is one line, so visitor text can't add fake header lines ("From: ...") to the email.
const notificationText = (msg: NewMessage) =>
  `📬 New portfolio message (${msg.source.toLowerCase()})\n` +
  `From: ${msg.name.replace(/[\r\n]+/g, ' ')} <${msg.email}>\n\n${msg.message}`;

/**
 * NOTIFY_WEBHOOK_URL may be a Discord or Slack incoming webhook — the payload carries both
 * `content` (Discord) and `text` (Slack).
 */
const notifyWebhook = async (msg: NewMessage) => {
  const url = process.env.NOTIFY_WEBHOOK_URL;
  if (!url) return;
  const text = notificationText(msg);
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      // allowed_mentions: visitor text must never ping @everyone in a Discord channel
      body: JSON.stringify({ content: text.slice(0, 1900), text, allowed_mentions: { parse: [] } }),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  } catch (error) {
    console.error('Webhook notification failed (message was saved):', (error as Error).message);
    void reportError({ source: 'api', title: 'New-message webhook failed', error });
  }
};

/**
 * Emails the owner through Resend when RESEND_API_KEY is set. It goes to NOTIFY_EMAIL_TO, or the
 * profile's email, with Reply-To set to the visitor so a reply from the inbox reaches them.
 */
const notifyEmail = async (msg: NewMessage) => {
  if (!emailConfigured()) return;
  const to = process.env.NOTIFY_EMAIL_TO || getProfile().email;
  if (!to) return;
  const sent = await sendEmail('Email notification', {
    to,
    replyTo: msg.email,
    subject: `Portfolio message from ${msg.name.slice(0, 80)}`,
    text: notificationText(msg),
  });
  if (!sent) {
    void reportError({
      source: 'api',
      title: 'New-message email failed',
      error:
        "The email wasn't sent: Resend refused it, or today's email budget is used up (the api logs say which). The message is saved in the database.",
      context: { to },
    });
  }
};

/**
 * Instant notifications for a new message. They run after the message is saved and never throw: a
 * notification failure must not lose or fail the message.
 */
const notify = async (msg: NewMessage) => {
  await Promise.all([notifyWebhook(msg), notifyEmail(msg)]);
};

export const createMessage = async (msg: NewMessage) => {
  const saved = await prisma.contactMessage.create({
    data: {
      name: msg.name,
      email: msg.email,
      message: msg.message,
      source: msg.source,
      sessionId: msg.sessionId ?? null,
    },
    select: { id: true, createdAt: true },
  });
  void notify(msg);
  return saved;
};
