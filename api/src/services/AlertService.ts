import { sendEmail } from '../lib/email';
import { getProfile } from './ContentService';

/**
 * Error alerts: every error the owner needs to fix is emailed to them, with when, where and why.
 *
 * - On when ERROR_ALERTS=on, or by default when NODE_ENV=production (so local development and
 *   tests send nothing). Needs RESEND_API_KEY.
 * - Goes to ALERT_EMAIL_TO, else NOTIFY_EMAIL_TO, else the profile's email.
 * - The same error (source + title) is emailed once per ALERT_REPEAT_MINUTES (30); the next email
 *   says how many repeats were skipped. At most ALERT_MAX_PER_HOUR (4) emails an hour in total,
 *   so an outage can't flood the inbox or use up the email quota.
 * - Never throws, and never reports its own failures (they are only logged).
 */

export interface ErrorReport {
  /** The service it happened in: 'api', 'ai-service'… */
  source: string;
  /** What happened, short and stable: repeats are grouped by source + title. */
  title: string;
  /** The cause: an Error (message + stack) or any value. */
  error?: unknown;
  /** Extra diagnostic text, e.g. a Python traceback or an upstream response body. */
  details?: string;
  context?: Record<string, unknown>;
}

const minutes = (name: string, fallback: number) => Number(process.env[name]) || fallback;

const recent = new Map<string, { at: number; skipped: number }>();
let hour = { start: 0, sent: 0 };

export const resetAlerts = () => {
  recent.clear();
  hour = { start: 0, sent: 0 };
};

export const alertsEnabled = () => {
  const flag = process.env.ERROR_ALERTS;
  if (flag) return flag === 'on';
  return process.env.NODE_ENV === 'production';
};

// Connection strings and bearer tokens must never be mailed, even inside an error message.
const redact = (text: string) =>
  text
    .replace(/(\w+:\/\/)[^\s:@/]+:[^\s@/]+@/g, '$1***:***@')
    .replace(/(Bearer\s+)[\w.-]+/gi, '$1***')
    .replace(/\b(re|gsk|sk|ghp|github_pat)_[\w-]{8,}/g, '$1_***');

const describe = (error: unknown): { why: string; stack?: string } => {
  if (error instanceof Error) {
    const cause = error.cause instanceof Error ? `\nCaused by: ${error.cause.message}` : '';
    return { why: `${error.name}: ${error.message}${cause}`, stack: error.stack };
  }
  if (error === undefined) return { why: '(no error object)' };
  return { why: typeof error === 'string' ? error : JSON.stringify(error) };
};

const recipient = () => {
  if (process.env.ALERT_EMAIL_TO) return process.env.ALERT_EMAIL_TO;
  if (process.env.NOTIFY_EMAIL_TO) return process.env.NOTIFY_EMAIL_TO;
  try {
    return getProfile().email as string | undefined;
  } catch {
    return undefined;
  }
};

const formatTime = (date: Date) => {
  let timeZone = 'UTC';
  try {
    timeZone = getProfile().timezone || 'UTC';
  } catch {
    // content unreadable: UTC is still exact
  }
  try {
    const local = new Intl.DateTimeFormat('en-GB', {
      timeZone,
      dateStyle: 'medium',
      timeStyle: 'long',
    }).format(date);
    return `${local} (${date.toISOString()})`;
  } catch {
    return date.toISOString();
  }
};

const compose = (report: ErrorReport, at: Date, skipped: number) => {
  const { why, stack } = describe(report.error);
  const context = Object.entries(report.context ?? {})
    .filter(([, value]) => value !== undefined && value !== null && value !== '')
    .map(([key, value]) => `  ${key}: ${typeof value === 'string' ? value : JSON.stringify(value)}`);
  const lines = [
    `What:  ${report.title}`,
    `Where: ${report.source}`,
    `When:  ${formatTime(at)}`,
    `Why:   ${why}`,
  ];
  if (skipped > 0) {
    lines.push('', `It also happened ${skipped} more time(s) since the last email about it.`);
  }
  if (context.length) lines.push('', 'Context:', ...context);
  if (report.details) lines.push('', 'Details:', report.details.slice(0, 8000));
  if (stack) lines.push('', 'Stack trace:', stack.slice(0, 8000));
  lines.push(
    '',
    'Logs around that time, on the server:',
    `  docker compose -f docker-compose.production.yml logs --since 1h ${report.source}`
  );
  return redact(lines.join('\n'));
};

export const reportError = async (report: ErrorReport): Promise<void> => {
  try {
    if (!alertsEnabled()) return;
    const to = recipient();
    if (!to) return;

    const now = Date.now();
    const key = `${report.source}|${report.title}`;
    const previous = recent.get(key);
    if (previous && now - previous.at < minutes('ALERT_REPEAT_MINUTES', 30) * 60_000) {
      previous.skipped += 1;
      return;
    }
    if (now - hour.start >= 3_600_000) hour = { start: now, sent: 0 };
    if (hour.sent >= minutes('ALERT_MAX_PER_HOUR', 4)) {
      console.error(`Error alert not emailed (hourly limit reached): ${report.source} | ${report.title}`);
      return;
    }
    hour.sent += 1;
    recent.set(key, { at: now, skipped: 0 });
    if (recent.size > 500) {
      for (const [k, v] of recent) if (now - v.at > 3_600_000) recent.delete(k);
    }

    await sendEmail(
      'Error alert email',
      {
        to,
        subject: `[Portfolio error] ${report.source}: ${redact(report.title)}`,
        text: compose(report, new Date(now), previous?.skipped ?? 0),
      },
      'alert'
    );
  } catch (error) {
    console.error('Error alert could not be prepared:', (error as Error).message);
  }
};
