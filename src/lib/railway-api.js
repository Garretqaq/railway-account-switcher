import { RAILWAY_GRAPHQL_ENDPOINTS, RAILWAY_TAB_URL_PATTERNS } from './constants.js';

export const ME_GRAPHQL_QUERY = 'query Me { me { id name email avatar } }';

const REQUEST_TIMEOUT_MS = 6000;

export function normalizeProfile(rawMe) {
  if (!rawMe || typeof rawMe !== 'object') return null;
  const id = typeof rawMe.id === 'string' && rawMe.id.trim() ? rawMe.id.trim() : null;
  const email = typeof rawMe.email === 'string' && rawMe.email.trim() ? rawMe.email.trim() : null;
  if (!id && !email) return null;

  const name = typeof rawMe.name === 'string' && rawMe.name.trim() ? rawMe.name.trim() : null;
  const avatar =
    typeof rawMe.avatar === 'string' && /^https?:\/\//i.test(rawMe.avatar.trim())
      ? rawMe.avatar.trim()
      : null;

  return { id, name, email, avatar };
}

export async function fetchProfileFromEndpoint(endpoint, fetchImpl = fetch) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const response = await fetchImpl(endpoint, {
      method: 'POST',
      credentials: 'include',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ query: ME_GRAPHQL_QUERY }),
      signal: controller.signal,
    });

    if (!response || !response.ok) return null;
    const json = await response.json();
    const rawMe = json?.data?.me;
    return normalizeProfile(rawMe);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function fetchProfileViaRailwayTab(tabsApi, scriptingApi) {
  if (!tabsApi?.query || !scriptingApi?.executeScript) return null;

  let tabs = [];
  try {
    tabs = await tabsApi.query({ url: RAILWAY_TAB_URL_PATTERNS });
  } catch {
    return null;
  }

  const targetTab = tabs.find(
    (t) =>
      typeof t.id === 'number' &&
      /^https:\/\/([^/]+\.)?railway\.(com|app)\//.test(t.url || '')
  );
  if (!targetTab) return null;

  try {
    const results = await scriptingApi.executeScript({
      target: { tabId: targetTab.id },
      args: [ME_GRAPHQL_QUERY],
      func: async (query) => {
        const endpoints = [
          'https://backboard.railway.com/graphql/internal',
          'https://backboard.railway.com/graphql/v2',
        ];
        for (const endpoint of endpoints) {
          try {
            const res = await fetch(endpoint, {
              method: 'POST',
              credentials: 'include',
              headers: {
                'Content-Type': 'application/json',
                Accept: 'application/json',
              },
              body: JSON.stringify({ query }),
            });
            if (!res.ok) continue;
            const data = await res.json();
            if (data?.data?.me) {
              return data.data.me;
            }
          } catch {
            // Try next endpoint
          }
        }
        return null;
      },
    });

    const rawMe = results?.[0]?.result;
    return normalizeProfile(rawMe);
  } catch {
    return null;
  }
}

export async function fetchCurrentRailwayProfile({
  fetchImpl = fetch,
  tabsApi,
  scriptingApi,
} = {}) {
  for (const endpoint of RAILWAY_GRAPHQL_ENDPOINTS) {
    const profile = await fetchProfileFromEndpoint(endpoint, fetchImpl);
    if (profile) {
      return { profile, source: endpoint };
    }
  }

  const tabProfile = await fetchProfileViaRailwayTab(tabsApi, scriptingApi);
  if (tabProfile) {
    return { profile: tabProfile, source: 'tab-script' };
  }

  return { profile: null, source: null };
}
