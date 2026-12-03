import { describe, expect, it } from 'vitest';
import { hostsFromProfile, isAllowed, isPrivateHost, resolvesToPrivate } from '../src/allowlist';

const profile = {
  socials: { github: 'https://github.com/octo', linkedin: 'https://www.linkedin.com/in/octo', x: '' },
  projects: [{ links: { github: 'https://github.com/octo/rag', demo: 'https://rag-demo.vercel.app/' } }],
};

describe('allowlist', () => {
  const hosts = hostsFromProfile(profile, ['docs.example.com']);

  it('allows GitHub, the profile link hosts and extra hosts (with subdomains)', () => {
    expect(isAllowed('https://github.com/octo/rag', hosts)).toBe(true);
    expect(isAllowed('https://gist.github.com/octo', hosts)).toBe(true);
    expect(isAllowed('https://rag-demo.vercel.app/chat', hosts)).toBe(true);
    expect(isAllowed('https://docs.example.com/', hosts)).toBe(true);
  });

  it('never opens LinkedIn, even when the profile or the extra hosts list it', () => {
    const withLinkedin = hostsFromProfile(profile, ['linkedin.com', 'www.linkedin.com']);
    expect(withLinkedin.some((h) => h.includes('linkedin'))).toBe(false);
    for (const list of [hosts, withLinkedin, ['linkedin.com']]) {
      expect(isAllowed('https://www.linkedin.com/in/octo', list)).toBe(false);
      expect(isAllowed('https://linkedin.com/feed', list)).toBe(false);
      expect(isAllowed('https://in.linkedin.com/in/someone', list)).toBe(false);
      expect(isAllowed('https://lnkd.in/abc', list)).toBe(false);
    }
  });

  it('refuses every other host, look-alikes and non-web schemes', () => {
    expect(isAllowed('https://example.com/', hosts)).toBe(false);
    expect(isAllowed('https://other.vercel.app/', hosts)).toBe(false);
    expect(isAllowed('https://evilgithub.com/', hosts)).toBe(false);
    expect(isAllowed('https://github.com.evil.io/', hosts)).toBe(false);
    expect(isAllowed('file:///etc/passwd', hosts)).toBe(false);
    expect(isAllowed('http://localhost:5010/internal/github', hosts)).toBe(false);
    expect(isAllowed('not a url', hosts)).toBe(false);
  });
});

describe('isPrivateHost', () => {
  it('flags our own network', () => {
    for (const host of ['localhost', 'api', 'postgres', '127.0.0.1', '10.1.2.3', '172.20.0.5', '192.168.1.1', '169.254.169.254', '[::1]', 'fd00::1', 'printer.local']) {
      expect(isPrivateHost(host), host).toBe(true);
    }
  });

  it('lets public hosts through', () => {
    for (const host of ['github.com', 'avatars.githubusercontent.com', '140.82.112.3', '172.32.0.1']) {
      expect(isPrivateHost(host), host).toBe(false);
    }
  });
});

describe('private hosts the name check used to miss', () => {
  it.each(['api.', 'ai-service.', 'localhost.', '169.254.169.254.', '198.18.0.1', '240.0.0.1', '64:ff9b::a9fe:a9fe', '[fe90::1]'])(
    '%s is private',
    (host) => expect(isPrivateHost(host)).toBe(true)
  );

  it('a public name that resolves to a private address is private', async () => {
    expect(await resolvesToPrivate('localhost')).toBe(true);
    expect(await resolvesToPrivate('github.com')).toBe(false);
  });
});
