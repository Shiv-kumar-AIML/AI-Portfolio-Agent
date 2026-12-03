import type { MessageSource } from '@prisma/client';
import prisma from '../lib/prisma';
import { getProfile } from './ContentService';

interface NewMessage {
  name: string;
  email: string;
  message: string;
  source: MessageSource;
  sessionId?: string | null;
}

const RESEND_URL = 'https://api.resend.com/emails';
// Resend's shared sender works without verifying a domain, but only delivers to the Resend
// account's own address. Set NOTIFY_EMAIL_FROM once a domain is verified there.
const DEFAULT_FROM = 'Portfolio <onboarding@resend.dev>';

const notificationText = (msg: NewMessage) =>
  `📬 New portfolio message (${msg.source.toLowerCase()})\n` +
  `From: ${msg.name} <${msg.email}>\n\n${msg.message}`;

const post = async (label: string, url: string, body: unknown, headers: Record<string, string> = {}) => {
  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) {
      console.error(`${label} notification failed (message was saved): HTTP ${res.status}`, await res.text());
    }
  } catch (error) {
    console.error(`${label} notification failed (message was saved):`, (error as Error).message);
  }
};

/**
 * NOTIFY_WEBHOOK_URL may be a Discord or Slack incoming webhook — the payload carries both
 * `content` (Discord) and `text` (Slack).
 */
const notifyWebhook = (msg: NewMessage) => {
  const url = process.env.NOTIFY_WEBHOOK_URL;
  if (!url) return;
  const text = notificationText(msg);
  // allowed_mentions: visitor text must never ping @everyone in a Discord channel
  return post('Webhook', url, { content: text.slice(0, 1900), text, allowed_mentions: { parse: [] } });
};

/**
 * Emails the owner through Resend when RESEND_API_KEY is set. It goes to NOTIFY_EMAIL_TO, or the
 * profile's email, with Reply-To set to the visitor so a reply from the inbox reaches them.
 */
const notifyEmail = (msg: NewMessage) => {
  const key = process.env.RESEND_API_KEY;
  if (!key) return;
  const to = process.env.NOTIFY_EMAIL_TO || getProfile().email;
  if (!to) return;
  // One line, short: the subject is built from visitor input.
  const name = msg.name.replace(/[\r\n]+/g, ' ').slice(0, 80);
  return post(
    'Email',
    RESEND_URL,
    {
      from: process.env.NOTIFY_EMAIL_FROM || DEFAULT_FROM,
      to: [to],
      reply_to: msg.email,
      subject: `Portfolio message from ${name}`,
      text: notificationText(msg),
    },
    { Authorization: `Bearer ${key}` }
  );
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
