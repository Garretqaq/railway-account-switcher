import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { createController } from '../src/background/service-worker.js';
import { MSG, RAILWAY_DASHBOARD_URL, RAILWAY_LOGIN_URL } from '../src/lib/constants.js';

function createMockEnv({ initialCookies = [], initialTabs = [], profilesByToken = {} } = {}) {
  const storageMap = new Map();
  const cookieStore = new Map();
  const tabs = initialTabs.map((t) => ({ ...t }));
  const executedScripts = [];
  const updatedTabs = [];
  const createdTabs = [];
  const reloadedTabs = [];
  const fetchUrls = [];

  const cookieKey = (c) => `${c.domain || ''}|${c.path || '/'}|${c.name}`;
  for (const c of initialCookies) {
    cookieStore.set(cookieKey(c), { ...c });
  }

  const storageArea = {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (storageMap.has(k)) out[k] = structuredClone(storageMap.get(k));
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        storageMap.set(k, structuredClone(v));
      }
    },
  };

  const cookiesApi = {
    async getAll(query) {
      return Array.from(cookieStore.values()).filter((c) => {
        if (!query.domain) return true;
        const clean = String(c.domain || '').replace(/^\.+/, '');
        return clean === query.domain || clean.endsWith(`.${query.domain}`);
      });
    },
    async remove(details) {
      const hostname = new URL(details.url).hostname;
      for (const [k, c] of cookieStore.entries()) {
        const clean = String(c.domain || '').replace(/^\.+/, '');
        if (c.name === details.name && clean === hostname) {
          cookieStore.delete(k);
        }
      }
      return details;
    },
    async set(details) {
      const hostname = new URL(details.url).hostname;
      const saved = {
        name: details.name,
        value: details.value,
        domain: details.domain || hostname,
        path: details.path || '/',
        secure: Boolean(details.secure),
        httpOnly: Boolean(details.httpOnly),
        sameSite: details.sameSite || 'unspecified',
        hostOnly: !details.domain,
        session: details.expirationDate == null,
      };
      cookieStore.set(cookieKey(saved), saved);
      return saved;
    },
  };

  const tabsApi = {
    async query(query) {
      if (query.active) {
        return tabs.filter((t) => t.active);
      }
      if (Array.isArray(query.url)) {
        return tabs.filter((t) => /^https:\/\/([^/]+\.)?railway\.(com|app)\//.test(t.url || ''));
      }
      return [...tabs];
    },
    async update(tabId, props) {
      updatedTabs.push({ tabId, props });
      const target = tabs.find((t) => t.id === tabId);
      if (target) Object.assign(target, props);
      return target;
    },
    async create(props) {
      createdTabs.push(props);
      const next = { id: 100 + createdTabs.length, ...props };
      tabs.push(next);
      return next;
    },
    async reload(tabId) {
      reloadedTabs.push(tabId);
    },
  };

  const scriptingApi = {
    async executeScript(injection) {
      executedScripts.push(injection);
      return [{ result: { rw_theme: 'dark' } }];
    },
  };

  const currentToken = () => {
    const sess = Array.from(cookieStore.values()).find((c) => c.name === 'rw_session');
    return sess ? sess.value : null;
  };

  const fetchImpl = async (url) => {
    fetchUrls.push(url);
    const token = currentToken();
    const profile = token ? profilesByToken[token] : null;
    if (!profile) {
      return { ok: false, status: 401, async json() { return {}; } };
    }
    if (url.includes('/graphql/internal')) {
      return { ok: false, status: 404, async json() { return {}; } };
    }
    return {
      ok: true,
      status: 200,
      async json() {
        return { data: { me: profile } };
      },
    };
  };

  const controller = createController({
    cookiesApi,
    storageArea,
    tabsApi,
    scriptingApi,
    fetchImpl,
  });

  return {
    controller,
    storageMap,
    cookieStore,
    tabs,
    executedScripts,
    updatedTabs,
    createdTabs,
    reloadedTabs,
    fetchUrls,
    setCookieValue(name, value) {
      for (const [k, c] of cookieStore.entries()) {
        if (c.name === name) {
          cookieStore.set(k, { ...c, value });
        }
      }
    },
  };
}

describe('service-worker controller', () => {
  it('GET_STATE detects profile via /v2 fallback and omits raw cookies from accounts', async () => {
    const env = createMockEnv({
      initialCookies: [
        { name: 'rw_session', value: 'tok_a', domain: '.railway.com', path: '/', secure: true, httpOnly: true, hostOnly: false, session: true },
      ],
      initialTabs: [{ id: 1, url: 'https://railway.com/project/123', active: true }],
      profilesByToken: {
        tok_a: { id: 'u-a', name: 'Alice', email: 'alice@rw.dev', avatar: 'https://img.test/a.png' },
      },
    });

    const saveRes = await env.controller.handleMessage({
      type: MSG.SAVE_CURRENT_ACCOUNT,
      payload: { alias: '主号' },
    });
    assert.equal(saveRes.ok, true);
    assert.equal(saveRes.isNew, true);
    assert.equal(saveRes.account.alias, '主号');
    assert.equal('cookies' in saveRes.account, false);
    assert.equal(saveRes.account.cookieCount, 1);

    const stateRes = await env.controller.handleMessage({ type: MSG.GET_STATE });
    assert.equal(stateRes.ok, true);
    assert.equal(stateRes.state.currentSession.isLoggedIn, true);
    assert.equal(stateRes.state.currentSession.profile.email, 'alice@rw.dev');
    assert.equal(stateRes.state.currentSession.matchedAccountId, saveRes.account.id);
    assert.equal('cookies' in stateRes.state.accounts[0], false);
    assert.ok(env.fetchUrls.some((u) => u.includes('/graphql/internal')));
    assert.ok(env.fetchUrls.some((u) => u.includes('/graphql/v2')));
  });

  it('PREPARE_NEW_ACCOUNT clears local cookies and navigates to login; SWITCH_ACCOUNT pre-syncs rotated cookies and restores target', async () => {
    const env = createMockEnv({
      initialCookies: [
        { name: 'rw_session', value: 'tok_a', domain: '.railway.com', path: '/', secure: true, httpOnly: true, hostOnly: false, session: true },
      ],
      initialTabs: [{ id: 7, url: 'https://railway.com/project/alpha', active: true }],
      profilesByToken: {
        tok_a: { id: 'u-a', name: 'Alice', email: 'alice@rw.dev', avatar: null },
        tok_a_rotated: { id: 'u-a', name: 'Alice', email: 'alice@rw.dev', avatar: null },
        tok_b: { id: 'u-b', name: 'Bob', email: 'bob@rw.dev', avatar: null },
      },
    });

    // Save Account A
    const accA = (await env.controller.handleMessage({ type: MSG.SAVE_CURRENT_ACCOUNT })).account;

    // Simulate token rotation for Account A before preparing new account
    env.setCookieValue('rw_session', 'tok_a_rotated');

    const prepRes = await env.controller.handleMessage({ type: MSG.PREPARE_NEW_ACCOUNT });
    assert.equal(prepRes.ok, true);
    assert.equal(env.cookieStore.size, 0);
    assert.equal(env.updatedTabs.at(-1).props.url, RAILWAY_LOGIN_URL);

    // Log in as Account B and save it
    env.cookieStore.set('.railway.com|/|rw_session', {
      name: 'rw_session',
      value: 'tok_b',
      domain: '.railway.com',
      path: '/',
      secure: true,
      httpOnly: true,
      hostOnly: false,
      session: true,
    });
    const accB = (await env.controller.handleMessage({ type: MSG.SAVE_CURRENT_ACCOUNT })).account;
    assert.notEqual(accA.id, accB.id);

    // Switch back to Account A -> should restore the ROTATED token (tok_a_rotated) and redirect to dashboard
    const switchRes = await env.controller.handleMessage({
      type: MSG.SWITCH_ACCOUNT,
      payload: { accountId: accA.id },
    });
    assert.equal(switchRes.ok, true);
    assert.equal(env.cookieStore.get('.railway.com|/|rw_session').value, 'tok_a_rotated');
    assert.equal(env.updatedTabs.at(-1).props.url, RAILWAY_DASHBOARD_URL);
    assert.equal(switchRes.state.currentSession.matchedAccountId, accA.id);
    assert.ok(env.executedScripts.length > 0);
  });

  it('SWITCH_ACCOUNT opens a new dashboard tab when no Railway tab is open', async () => {
    const env = createMockEnv({
      initialCookies: [
        { name: 'rw_session', value: 'tok_a', domain: '.railway.com', path: '/', secure: true, httpOnly: true, hostOnly: false, session: true },
      ],
      initialTabs: [],
      profilesByToken: {
        tok_a: { id: 'u-a', name: 'Alice', email: 'alice@rw.dev', avatar: null },
      },
    });

    const accA = (await env.controller.handleMessage({ type: MSG.SAVE_CURRENT_ACCOUNT })).account;
    env.cookieStore.clear();

    const switchRes = await env.controller.handleMessage({
      type: MSG.SWITCH_ACCOUNT,
      payload: { accountId: accA.id },
    });
    assert.equal(switchRes.ok, true);
    assert.equal(env.createdTabs.length, 1);
    assert.equal(env.createdTabs[0].url, RAILWAY_DASHBOARD_URL);
  });
});
