import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  analyzeCookiesHealth,
  buildCookieSetDetails,
  buildCookieUrl,
  captureRailwayCookies,
  clearRailwayCookies,
  computeSessionFingerprint,
  dedupeCookies,
  restoreRailwayCookies,
} from '../src/lib/cookie-manager.js';

function createMockCookiesApi(initial = []) {
  const store = new Map();
  const keyOf = (c) =>
    `${c.domain || ''}|${c.path || '/'}|${c.name}|${JSON.stringify(c.partitionKey || null)}`;

  for (const c of initial) {
    store.set(keyOf(c), { ...c });
  }

  return {
    calls: { getAll: [], remove: [], set: [] },
    async getAll(query) {
      this.calls.getAll.push(query);
      const target = query.domain;
      return Array.from(store.values()).filter((c) => {
        if (!target) return true;
        const clean = String(c.domain || '').replace(/^\.+/, '');
        return clean === target || clean.endsWith(`.${target}`);
      });
    },
    async remove(details) {
      this.calls.remove.push(details);
      const url = new URL(details.url);
      for (const [k, c] of store.entries()) {
        const clean = String(c.domain || '').replace(/^\.+/, '');
        if (c.name === details.name && clean === url.hostname) {
          store.delete(k);
        }
      }
      return details;
    },
    async set(details) {
      this.calls.set.push(details);
      const url = new URL(details.url);
      const domain = details.domain || url.hostname;
      const hostOnly = !details.domain;
      const saved = {
        name: details.name,
        value: details.value,
        domain,
        path: details.path || '/',
        secure: Boolean(details.secure),
        httpOnly: Boolean(details.httpOnly),
        sameSite: details.sameSite || 'unspecified',
        hostOnly,
        session: details.expirationDate == null,
        ...(details.expirationDate != null ? { expirationDate: details.expirationDate } : {}),
        ...(details.partitionKey ? { partitionKey: details.partitionKey } : {}),
      };
      store.set(keyOf(saved), saved);
      return saved;
    },
    snapshot() {
      return Array.from(store.values());
    },
  };
}

describe('cookie-manager', () => {
  it('buildCookieUrl handles leading dots, __Host-, __Secure-, and non-secure cookies', () => {
    assert.equal(
      buildCookieUrl({ name: 'rw', domain: '.railway.com', path: '/api', secure: true }),
      'https://railway.com/api'
    );
    assert.equal(
      buildCookieUrl({ name: '__Host-session', domain: 'railway.com', path: '/sub', secure: false }),
      'https://railway.com/'
    );
    assert.equal(
      buildCookieUrl({ name: '__Secure-tok', domain: 'backboard.railway.com', path: '/', secure: false }),
      'https://backboard.railway.com/'
    );
    assert.equal(
      buildCookieUrl({ name: 'prefs', domain: 'railway.app', path: 'ui', secure: false }),
      'http://railway.app/ui'
    );
  });

  it('buildCookieSetDetails enforces hostOnly, __Host-, sameSite, session, and partitionKey rules', () => {
    const hostOnlySet = buildCookieSetDetails({
      name: 'rw_token',
      value: 'abc',
      domain: 'railway.com',
      path: '/',
      secure: true,
      httpOnly: true,
      sameSite: 'unspecified',
      hostOnly: true,
      session: true,
      expirationDate: 1999999999,
    });
    assert.equal('domain' in hostOnlySet, false);
    assert.equal('sameSite' in hostOnlySet, false);
    assert.equal('expirationDate' in hostOnlySet, false);
    assert.equal(hostOnlySet.url, 'https://railway.com/');

    const hostPrefixSet = buildCookieSetDetails(
      {
        name: '__Host-auth',
        value: 'xyz',
        domain: '.railway.com',
        path: '/nested',
        secure: false,
        httpOnly: true,
        sameSite: 'no_restriction',
        hostOnly: false,
        session: false,
        expirationDate: 1899999999,
        partitionKey: { topLevelSite: 'https://railway.com' },
      },
      'store-1'
    );
    assert.equal('domain' in hostPrefixSet, false);
    assert.equal(hostPrefixSet.path, '/');
    assert.equal(hostPrefixSet.secure, true);
    assert.equal(hostPrefixSet.sameSite, 'no_restriction');
    assert.equal(hostPrefixSet.expirationDate, 1899999999);
    assert.deepEqual(hostPrefixSet.partitionKey, { topLevelSite: 'https://railway.com' });
    assert.equal(hostPrefixSet.storeId, 'store-1');

    const wildcardSet = buildCookieSetDetails({
      name: 'shared_sid',
      value: '123',
      domain: '.railway.com',
      path: '/',
      secure: false,
      httpOnly: false,
      sameSite: 'no_restriction',
      hostOnly: false,
      session: false,
      expirationDate: 1899999999,
    });
    assert.equal(wildcardSet.domain, '.railway.com');
    assert.equal(wildcardSet.secure, true);
    assert.equal(wildcardSet.url, 'https://railway.com/');
  });

  it('dedupeCookies collapses duplicate domain+path+name+partitionKey entries', () => {
    const res = dedupeCookies([
      { domain: '.railway.com', path: '/', name: 'a', value: '1' },
      { domain: '.railway.com', path: '/', name: 'a', value: '2' },
      { domain: '.railway.com', path: '/', name: 'b', value: '3' },
    ]);
    assert.equal(res.length, 2);
    assert.equal(res.find((c) => c.name === 'a').value, '2');
  });

  it('computeSessionFingerprint is order-invariant and returns empty for empty input', () => {
    assert.equal(computeSessionFingerprint([]), '');
    const c1 = { domain: '.railway.com', path: '/', name: 'session', value: 's1', httpOnly: true };
    const c2 = { domain: 'railway.com', path: '/', name: 'auth_token', value: 't1', httpOnly: false };
    assert.equal(computeSessionFingerprint([c1, c2]), computeSessionFingerprint([c2, c1]));
    assert.notEqual(
      computeSessionFingerprint([c1, c2]),
      computeSessionFingerprint([{ ...c1, value: 's2' }, c2])
    );
  });

  it('analyzeCookiesHealth detects auth cookies and expired counts', () => {
    const now = 1000;
    const health = analyzeCookiesHealth(
      [
        { name: 'rw_session', httpOnly: true, session: false, expirationDate: 900 },
        { name: 'auth_jwt', httpOnly: true, session: false, expirationDate: 2000 },
        { name: 'theme', httpOnly: false, session: false, expirationDate: 100 },
      ],
      now
    );
    assert.equal(health.totalCount, 3);
    assert.equal(health.hasLikelyAuth, true);
    assert.equal(health.authCount, 2);
    assert.equal(health.expiredAuthCount, 1);
    assert.equal(health.earliestAuthExpiry, 900);
  });

  it('capture, clear, and restore Railway cookies across both domains', async () => {
    const api = createMockCookiesApi([
      { name: 'rw_sess', value: 'old', domain: '.railway.com', path: '/', secure: true, httpOnly: true, hostOnly: false, session: true },
      { name: 'app_sess', value: 'old_app', domain: 'railway.app', path: '/', secure: true, httpOnly: true, hostOnly: true, session: true },
    ]);

    const captured = await captureRailwayCookies(api);
    assert.equal(captured.length, 2);

    const cleared = await clearRailwayCookies(api);
    assert.equal(cleared.removedCount, 2);
    assert.equal(api.snapshot().length, 0);

    const targetCookies = [
      { name: 'rw_sess', value: 'new', domain: '.railway.com', path: '/', secure: true, httpOnly: true, sameSite: 'lax', hostOnly: false, session: false, expirationDate: 1999999999 },
      { name: '__Host-rw', value: 'host_val', domain: 'railway.com', path: '/', secure: true, httpOnly: true, hostOnly: true, session: true },
    ];
    const restored = await restoreRailwayCookies(api, targetCookies);
    assert.equal(restored.restoredCount, 2);
    assert.equal(restored.failed.length, 0);
    assert.equal(api.snapshot().length, 2);
    assert.equal(api.snapshot().find((c) => c.name === '__Host-rw').hostOnly, true);
    assert.equal(api.snapshot().find((c) => c.name === 'rw_sess').value, 'new');
  });
});
