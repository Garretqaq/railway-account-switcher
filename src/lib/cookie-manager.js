import { RAILWAY_COOKIE_DOMAINS } from './constants.js';

const AUTH_COOKIE_NAME_RE = /(auth|session|token|jwt|railway|sid|refresh|login)/i;

function normalizePath(path) {
  if (!path || typeof path !== 'string') return '/';
  return path.startsWith('/') ? path : `/${path}`;
}

export function serializeCookie(cookie) {
  const serialized = {
    name: String(cookie.name),
    value: String(cookie.value ?? ''),
    domain: String(cookie.domain || ''),
    path: normalizePath(cookie.path),
    secure: Boolean(cookie.secure),
    httpOnly: Boolean(cookie.httpOnly),
    sameSite: cookie.sameSite || 'unspecified',
    hostOnly: Boolean(cookie.hostOnly),
    session: Boolean(cookie.session || cookie.expirationDate == null),
  };

  if (!serialized.session && typeof cookie.expirationDate === 'number') {
    serialized.expirationDate = cookie.expirationDate;
  }

  if (cookie.partitionKey && typeof cookie.partitionKey === 'object') {
    serialized.partitionKey = { ...cookie.partitionKey };
  }

  return serialized;
}

export function dedupeCookies(cookies) {
  const map = new Map();
  for (const cookie of cookies) {
    if (!cookie || !cookie.name) continue;
    const key = [
      cookie.domain || '',
      normalizePath(cookie.path),
      cookie.name,
      JSON.stringify(cookie.partitionKey || null),
    ].join('|');
    map.set(key, cookie);
  }
  return Array.from(map.values());
}

export function buildCookieUrl(cookie) {
  const name = String(cookie.name || '');
  const isHostPrefix = name.startsWith('__Host-');
  const isSecurePrefix = name.startsWith('__Secure-');
  const rawDomain = String(cookie.domain || '').replace(/^\.+/, '');
  const useHttps = Boolean(cookie.secure || isHostPrefix || isSecurePrefix);
  const protocol = useHttps ? 'https://' : 'http://';
  const path = isHostPrefix ? '/' : normalizePath(cookie.path);
  return `${protocol}${rawDomain}${path}`;
}

export function buildCookieSetDetails(cookie, storeId) {
  const name = String(cookie.name);
  const isHostPrefix = name.startsWith('__Host-');
  const isSecurePrefix = name.startsWith('__Secure-');
  const requiresSecure =
    Boolean(cookie.secure) ||
    isHostPrefix ||
    isSecurePrefix ||
    cookie.sameSite === 'no_restriction';

  const details = {
    url: buildCookieUrl({
      ...cookie,
      secure: requiresSecure,
      path: isHostPrefix ? '/' : cookie.path,
    }),
    name,
    value: String(cookie.value ?? ''),
    path: isHostPrefix ? '/' : normalizePath(cookie.path),
    secure: requiresSecure,
    httpOnly: Boolean(cookie.httpOnly),
  };

  // __Host- cookies and hostOnly cookies MUST omit domain so Chrome keeps them host-only
  if (!isHostPrefix && !cookie.hostOnly && cookie.domain) {
    details.domain = cookie.domain;
  }

  if (cookie.sameSite && cookie.sameSite !== 'unspecified') {
    details.sameSite = cookie.sameSite;
  }

  const isSession = Boolean(cookie.session || cookie.expirationDate == null);
  if (!isSession && typeof cookie.expirationDate === 'number') {
    details.expirationDate = cookie.expirationDate;
  }

  if (cookie.partitionKey && typeof cookie.partitionKey === 'object') {
    details.partitionKey = { ...cookie.partitionKey };
  }

  if (storeId) {
    details.storeId = storeId;
  }

  return details;
}

export function buildCookieRemoveDetails(cookie, storeId) {
  const details = {
    url: buildCookieUrl(cookie),
    name: String(cookie.name),
  };

  if (cookie.partitionKey && typeof cookie.partitionKey === 'object') {
    details.partitionKey = { ...cookie.partitionKey };
  }

  if (storeId) {
    details.storeId = storeId;
  }

  return details;
}

export function isLikelyAuthCookie(cookie) {
  if (!cookie) return false;
  return Boolean(cookie.httpOnly) || AUTH_COOKIE_NAME_RE.test(String(cookie.name || ''));
}

function fnv1a32(str, seed) {
  let hash = seed >>> 0;
  for (let i = 0; i < str.length; i++) {
    hash ^= str.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

export function computeSessionFingerprint(cookies) {
  if (!Array.isArray(cookies) || cookies.length === 0) return '';
  const authCookies = cookies.filter(isLikelyAuthCookie);
  const source = authCookies.length > 0 ? authCookies : cookies;

  const canonical = source
    .map((c) => `${c.domain || ''}|${normalizePath(c.path)}|${c.name}=${c.value ?? ''}`)
    .sort()
    .join('\n');

  const h1 = fnv1a32(canonical, 0x811c9dc5);
  const h2 = fnv1a32(`v1:${canonical}`, 0x9e3779b1);
  return `${h1}${h2}`;
}

export function analyzeCookiesHealth(cookies, nowSec = Date.now() / 1000) {
  const list = Array.isArray(cookies) ? cookies : [];
  let authCount = 0;
  let expiredAuthCount = 0;
  let earliestAuthExpiry = null;

  for (const cookie of list) {
    if (!isLikelyAuthCookie(cookie)) continue;
    authCount += 1;
    if (!cookie.session && typeof cookie.expirationDate === 'number') {
      if (cookie.expirationDate <= nowSec) {
        expiredAuthCount += 1;
      }
      if (earliestAuthExpiry === null || cookie.expirationDate < earliestAuthExpiry) {
        earliestAuthExpiry = cookie.expirationDate;
      }
    }
  }

  return {
    totalCount: list.length,
    hasLikelyAuth: authCount > 0,
    authCount,
    expiredAuthCount,
    earliestAuthExpiry,
  };
}

export async function captureRailwayCookies(cookiesApi, storeId) {
  const collected = [];
  for (const domain of RAILWAY_COOKIE_DOMAINS) {
    const query = storeId ? { domain, storeId } : { domain };
    const found = await cookiesApi.getAll(query);
    if (Array.isArray(found)) {
      collected.push(...found.map(serializeCookie));
    }
  }
  return dedupeCookies(collected);
}

export async function clearRailwayCookies(cookiesApi, storeId) {
  const existing = await captureRailwayCookies(cookiesApi, storeId);
  const failed = [];
  let removedCount = 0;

  for (const cookie of existing) {
    try {
      await cookiesApi.remove(buildCookieRemoveDetails(cookie, storeId));
      removedCount += 1;
    } catch (err) {
      failed.push({
        name: cookie.name,
        domain: cookie.domain,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return { removedCount, failed };
}

export async function restoreRailwayCookies(cookiesApi, cookies, storeId) {
  const clearResult = await clearRailwayCookies(cookiesApi, storeId);
  const list = dedupeCookies(Array.isArray(cookies) ? cookies : []);
  const failed = [];
  let restoredCount = 0;

  for (const cookie of list) {
    const details = buildCookieSetDetails(cookie, storeId);
    try {
      await cookiesApi.set(details);
      restoredCount += 1;
    } catch (err) {
      failed.push({
        name: cookie.name,
        domain: cookie.domain,
        error: err instanceof Error ? err.message : String(err),
      });
    }
  }

  return {
    clearedCount: clearResult.removedCount,
    restoredCount,
    failed,
  };
}
