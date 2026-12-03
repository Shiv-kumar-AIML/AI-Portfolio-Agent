import dns from 'dns';
import fs from 'fs';
import path from 'path';
import { config, contentDir } from './config';

/**
 * Where the remote browser may go. It runs on our server, so it must not become an open proxy:
 * top-level pages are limited to GitHub, YouTube, the hosts of the owner's own links in profile.json,
 * and BROWSER_EXTRA_HOSTS. (Images, scripts and other subresources load from anywhere.)
 *
 * LinkedIn is NEVER opened, whatever profile.json or BROWSER_EXTRA_HOSTS say: signed out it is a
 * sign-in wall, and a signed-in session here would be anyone's to use. The mini-OS shows the owner's
 * profile as its own page instead (frontend/src/lib/browserUrl.ts, NEVER_LIVE).
 */

const ALWAYS = ['github.com', 'youtube.com'];
const NEVER = ['linkedin.com', 'lnkd.in'];

const matches = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`);

type Profile = {
  socials?: Record<string, string>;
  resumeUrl?: string;
  projects?: Array<{ links?: Record<string, string> }>;
};

const hostOf = (url: string | undefined) => {
  try {
    return url ? new URL(url).hostname.toLowerCase().replace(/^www\./, '') : '';
  } catch {
    return '';
  }
};

export function hostsFromProfile(profile: Profile, extra: string[] = []): string[] {
  const links = [
    ...Object.values(profile.socials || {}),
    ...(profile.projects || []).flatMap((p) => Object.values(p.links || {})),
  ];
  return [...new Set([...ALWAYS, ...links.map(hostOf), ...extra].filter(Boolean))].filter(
    (host) => !NEVER.some((d) => matches(host, d))
  );
}

export function isAllowed(url: string, hosts: string[]): boolean {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return false;
  }
  if (parsed.href === 'about:blank') return true;
  if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
  const host = parsed.hostname.toLowerCase();
  if (NEVER.some((d) => matches(host, d))) return false;
  return hosts.some((h) => matches(host, h));
}

/**
 * Hosts on our own network: localhost, private/link-local IPs and single-label names (Docker service
 * names like `api`). No request — not even an image — may reach them from the remote browser.
 */
export function isPrivateHost(hostname: string): boolean {
  // "api." is the same host as "api" to DNS: trailing dots must not hide a Docker service name.
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  if (!host) return true;
  if (host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local') || host.endsWith('.internal')) return true;
  if (host.includes(':')) {
    return host === '::' || host === '::1' || /^(fc|fd|fe[89ab])/.test(host) || host.startsWith('::ffff:') || host.startsWith('64:ff9b:');
  }
  const ip = host.split('.').map(Number);
  if (ip.length === 4 && ip.every((n) => Number.isInteger(n) && n >= 0 && n <= 255)) {
    const [a, b] = ip;
    return (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 || // multicast and reserved
      (a === 169 && b === 254) || // link-local, including the cloud metadata service
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 192 && b === 0) ||
      (a === 198 && (b === 18 || b === 19)) ||
      (a === 100 && b >= 64 && b <= 127)
    );
  }
  return !host.includes('.');
}

const resolved = new Map<string, { at: number; private: boolean }>();
const RESOLVE_TTL_MS = 60_000;

/**
 * True when a public-looking name points at our own network (e.g. "127.0.0.1.nip.io" or a name the
 * attacker's DNS answers with 169.254.169.254). Every address the name resolves to is checked.
 * Cached for a minute; an unresolvable name is not private (the request will just fail).
 */
export async function resolvesToPrivate(hostname: string): Promise<boolean> {
  if (isPrivateHost(hostname)) return true;
  const host = hostname.toLowerCase().replace(/^\[|\]$/g, '').replace(/\.+$/, '');
  const now = Date.now();
  const hit = resolved.get(host);
  if (hit && now - hit.at < RESOLVE_TTL_MS) return hit.private;
  let isPrivate = false;
  try {
    const addresses = await dns.promises.lookup(host, { all: true, verbatim: true });
    isPrivate = addresses.some((a) => isPrivateHost(a.address));
  } catch {
    isPrivate = false;
  }
  if (resolved.size > 2000) resolved.clear();
  resolved.set(host, { at: now, private: isPrivate });
  return isPrivate;
}

let cached: { hosts: string[]; mtimeMs: number } | null = null;

/** The allowed hosts, re-read whenever profile.json changes. */
export function allowedHosts(): string[] {
  const file = path.join(contentDir(), 'profile.json');
  try {
    const { mtimeMs } = fs.statSync(file);
    if (!cached || cached.mtimeMs !== mtimeMs) {
      cached = { hosts: hostsFromProfile(JSON.parse(fs.readFileSync(file, 'utf8')), config.extraHosts), mtimeMs };
    }
    return cached.hosts;
  } catch {
    return cached?.hosts ?? [...ALWAYS, ...config.extraHosts];
  }
}
