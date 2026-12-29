import {
  MSG,
  RAILWAY_DASHBOARD_URL,
  RAILWAY_LOGIN_URL,
  RAILWAY_TAB_URL_PATTERNS,
} from '../lib/constants.js';
import {
  analyzeCookiesHealth,
  captureRailwayCookies,
  clearRailwayCookies,
  computeSessionFingerprint,
  restoreRailwayCookies,
} from '../lib/cookie-manager.js';
import { fetchCurrentRailwayProfile } from '../lib/railway-api.js';
import {
  deleteAccount,
  exportBackup,
  findMatchingAccount,
  importBackup,
  loadState,
  saveSettings,
  setActiveAccountId,
  touchAccountUsed,
  updateAccountMeta,
  upsertAccount,
} from '../lib/storage.js';

function isValidRailwayUrl(url) {
  if (typeof url !== 'string') return false;
  try {
    const parsed = new URL(url);
    return (
      parsed.protocol === 'https:' &&
      (parsed.hostname === 'railway.com' ||
        parsed.hostname.endsWith('.railway.com') ||
        parsed.hostname === 'railway.app' ||
        parsed.hostname.endsWith('.railway.app'))
    );
  } catch {
    return false;
  }
}

function sanitizeAccountForUi(account) {
  if (!account) return null;
  const cookies = Array.isArray(account.cookies) ? account.cookies : [];
  return {
    id: account.id,
    railwayUserId: account.railwayUserId ?? null,
    email: account.email ?? null,
    name: account.name ?? null,
    avatar: account.avatar ?? null,
    alias: account.alias || '',
    note: account.note || '',
    color: account.color || '#8B5CF6',
    cookieCount: cookies.length,
    health: analyzeCookiesHealth(cookies),
    createdAt: account.createdAt,
    updatedAt: account.updatedAt,
    lastUsedAt: account.lastUsedAt,
  };
}

async function resolveCookieStoreId(tabsApi) {
  if (!tabsApi?.query) return undefined;
  try {
    const [activeTab] = await tabsApi.query({ active: true, currentWindow: true });
    return activeTab?.cookieStoreId;
  } catch {
    return undefined;
  }
}

async function getOpenRailwayTabs(tabsApi) {
  if (!tabsApi?.query) return [];
  try {
    const tabs = await tabsApi.query({ url: RAILWAY_TAB_URL_PATTERNS });
    return Array.isArray(tabs) ? tabs.filter((t) => typeof t.id === 'number') : [];
  } catch {
    return [];
  }
}

async function captureTabLocalStorage(tabsApi, scriptingApi) {
  if (!scriptingApi?.executeScript) return null;
  const tabs = await getOpenRailwayTabs(tabsApi);
  const target =
    tabs.find((t) => t.active && isValidRailwayUrl(t.url)) ||
    tabs.find((t) => /^https:\/\/railway\.com\//.test(t.url || '')) ||
    tabs.find((t) => isValidRailwayUrl(t.url));
  if (!target) return null;

  try {
    const results = await scriptingApi.executeScript({
      target: { tabId: target.id },
      func: () => {
        try {
          const data = {};
          for (let i = 0; i < window.localStorage.length; i++) {
            const key = window.localStorage.key(i);
            if (key !== null) {
              data[key] = window.localStorage.getItem(key);
            }
          }
          return data;
        } catch {
          return null;
        }
      },
    });
    const result = results?.[0]?.result;
    return result && typeof result === 'object' ? result : null;
  } catch {
    return null;
  }
}

async function applyTabStorageAndNavigate(
  tabsApi,
  scriptingApi,
  { localStorageData = null, syncLocalStorage = true, targetUrl = null, createIfNone = true } = {}
) {
  const tabs = await getOpenRailwayTabs(tabsApi);

  if (scriptingApi?.executeScript && tabs.length > 0) {
    for (const tab of tabs) {
      if (!isValidRailwayUrl(tab.url)) continue;
      try {
        await scriptingApi.executeScript({
          target: { tabId: tab.id },
          args: [Boolean(syncLocalStorage), localStorageData || null],
          func: (shouldSyncLocal, nextData) => {
            try {
              window.sessionStorage.clear();
            } catch {
              // ignore
            }
            if (!shouldSyncLocal) return;
            try {
              window.localStorage.clear();
              if (nextData && typeof nextData === 'object') {
                for (const [k, v] of Object.entries(nextData)) {
                  if (typeof v === 'string') {
                    window.localStorage.setItem(k, v);
                  }
                }
              }
            } catch {
              // ignore
            }
          },
        });
      } catch {
        // Tab may be discarded or restricted; ignore and proceed to reload/update
      }
    }
  }

  if (tabs.length === 0) {
    if (createIfNone && tabsApi?.create) {
      await tabsApi.create({ url: targetUrl || RAILWAY_DASHBOARD_URL, active: true });
    }
    return;
  }

  const primaryTab = tabs.find((t) => t.active) || tabs[0];

  for (const tab of tabs) {
    if (tab.id === primaryTab.id) {
      if (targetUrl && tabsApi?.update) {
        await tabsApi.update(tab.id, { url: targetUrl, active: true });
      } else if (tabsApi?.reload) {
        await tabsApi.reload(tab.id);
      }
    } else if (tabsApi?.reload) {
      try {
        await tabsApi.reload(tab.id);
      } catch {
        // ignore background tab reload errors
      }
    }
  }
}

export function createController({
  cookiesApi,
  storageArea,
  tabsApi,
  scriptingApi,
  fetchImpl = fetch,
} = {}) {
  async function syncCurrentSavedAccountIfNeeded({ storeId, settings }) {
    if (!settings.autoSyncBeforeSwitch) return null;

    const { accounts, activeAccountId } = await loadState(storageArea);
    if (accounts.length === 0) return null;

    const currentCookies = await captureRailwayCookies(cookiesApi, storeId);
    if (currentCookies.length === 0) return null;

    const health = analyzeCookiesHealth(currentCookies);
    const fingerprint = computeSessionFingerprint(currentCookies);
    const { profile } = await fetchCurrentRailwayProfile({
      fetchImpl,
      tabsApi,
      scriptingApi,
    });

    const matched = findMatchingAccount(accounts, {
      profile,
      fingerprint,
      activeAccountId,
      hasLikelyAuth: health.hasLikelyAuth,
    });

    if (!matched) return null;

    const localStorageData = settings.syncLocalStorage
      ? await captureTabLocalStorage(tabsApi, scriptingApi)
      : null;

    const { account } = await upsertAccount(storageArea, {
      profile: profile || {
        id: matched.railwayUserId,
        email: matched.email,
        name: matched.name,
        avatar: matched.avatar,
      },
      cookies: currentCookies,
      localStorageData,
      fingerprint,
    });

    return account;
  }

  async function buildFullState() {
    const storeId = await resolveCookieStoreId(tabsApi);
    const [stored, currentCookies, profileResult] = await Promise.all([
      loadState(storageArea),
      captureRailwayCookies(cookiesApi, storeId),
      fetchCurrentRailwayProfile({ fetchImpl, tabsApi, scriptingApi }),
    ]);

    const currentHealth = analyzeCookiesHealth(currentCookies);
    const currentFingerprint = computeSessionFingerprint(currentCookies);
    const matchedAccount = findMatchingAccount(stored.accounts, {
      profile: profileResult.profile,
      fingerprint: currentFingerprint,
      activeAccountId: stored.activeAccountId,
      hasLikelyAuth: currentHealth.hasLikelyAuth,
    });

    const isLoggedIn = Boolean(profileResult.profile) || currentHealth.hasLikelyAuth;

    const accounts = stored.accounts
      .map(sanitizeAccountForUi)
      .sort((a, b) => {
        if (matchedAccount) {
          if (a.id === matchedAccount.id) return -1;
          if (b.id === matchedAccount.id) return 1;
        }
        return String(b.lastUsedAt || '').localeCompare(String(a.lastUsedAt || ''));
      });

    return {
      currentSession: {
        isLoggedIn,
        profile: profileResult.profile,
        profileSource: profileResult.source,
        cookieCount: currentCookies.length,
        health: currentHealth,
        fingerprint: currentFingerprint,
        matchedAccountId: matchedAccount?.id ?? null,
      },
      accounts,
      activeAccountId: matchedAccount?.id ?? stored.activeAccountId,
      settings: stored.settings,
    };
  }

  async function handleMessage(message) {
    if (!message || typeof message !== 'object' || !message.type) {
      throw new Error('无效的消息格式');
    }

    const storeId = await resolveCookieStoreId(tabsApi);

    switch (message.type) {
      case MSG.GET_STATE: {
        return { ok: true, state: await buildFullState() };
      }

      case MSG.SAVE_CURRENT_ACCOUNT: {
        const currentCookies = await captureRailwayCookies(cookiesApi, storeId);
        if (currentCookies.length === 0) {
          throw new Error('未检测到 Railway 登录凭证，请先在 railway.com 登录账号');
        }

        const { settings } = await loadState(storageArea);
        const { profile } = await fetchCurrentRailwayProfile({
          fetchImpl,
          tabsApi,
          scriptingApi,
        });
        const localStorageData = settings.syncLocalStorage
          ? await captureTabLocalStorage(tabsApi, scriptingApi)
          : null;
        const fingerprint = computeSessionFingerprint(currentCookies);

        const { account, isNew } = await upsertAccount(storageArea, {
          profile,
          cookies: currentCookies,
          localStorageData,
          fingerprint,
          alias: message.payload?.alias,
          note: message.payload?.note,
          color: message.payload?.color,
        });

        return {
          ok: true,
          isNew,
          account: sanitizeAccountForUi(account),
          state: await buildFullState(),
        };
      }

      case MSG.SWITCH_ACCOUNT: {
        const targetId = message.payload?.accountId;
        if (!targetId) {
          throw new Error('缺少目标账号 ID');
        }

        const { accounts, settings } = await loadState(storageArea);
        const targetAccount = accounts.find((a) => a.id === targetId);
        if (!targetAccount) {
          throw new Error('目标账号不存在或已被删除');
        }
        if (!Array.isArray(targetAccount.cookies) || targetAccount.cookies.length === 0) {
          throw new Error('目标账号没有保存有效的 Cookie 凭证');
        }

        // Preserve rotated cookies of the currently logged-in saved account before overwriting
        if (settings.autoSyncBeforeSwitch) {
          const currentCookies = await captureRailwayCookies(cookiesApi, storeId);
          if (currentCookies.length > 0) {
            const currentHealth = analyzeCookiesHealth(currentCookies);
            const currentFp = computeSessionFingerprint(currentCookies);
            const { profile } = await fetchCurrentRailwayProfile({
              fetchImpl,
              tabsApi,
              scriptingApi,
            });
            const { activeAccountId } = await loadState(storageArea);
            const currentMatched = findMatchingAccount(accounts, {
              profile,
              fingerprint: currentFp,
              activeAccountId,
              hasLikelyAuth: currentHealth.hasLikelyAuth,
            });

            if (currentMatched && currentMatched.id !== targetAccount.id) {
              const currentLocalStorage = settings.syncLocalStorage
                ? await captureTabLocalStorage(tabsApi, scriptingApi)
                : null;
              await upsertAccount(storageArea, {
                profile: profile || {
                  id: currentMatched.railwayUserId,
                  email: currentMatched.email,
                  name: currentMatched.name,
                  avatar: currentMatched.avatar,
                },
                cookies: currentCookies,
                localStorageData: currentLocalStorage,
                fingerprint: currentFp,
              });
            }
          }
        }

        const cookieResult = await restoreRailwayCookies(
          cookiesApi,
          targetAccount.cookies,
          storeId
        );

        await touchAccountUsed(storageArea, targetAccount.id);

        await applyTabStorageAndNavigate(tabsApi, scriptingApi, {
          localStorageData: targetAccount.localStorageData || null,
          syncLocalStorage: settings.syncLocalStorage,
          targetUrl: settings.redirectToDashboardOnSwitch ? RAILWAY_DASHBOARD_URL : null,
          createIfNone: true,
        });

        return {
          ok: true,
          switchedTo: sanitizeAccountForUi(targetAccount),
          cookieResult,
          state: await buildFullState(),
        };
      }

      case MSG.PREPARE_NEW_ACCOUNT: {
        const { settings } = await loadState(storageArea);
        await syncCurrentSavedAccountIfNeeded({ storeId, settings });

        await clearRailwayCookies(cookiesApi, storeId);
        await setActiveAccountId(storageArea, null);

        await applyTabStorageAndNavigate(tabsApi, scriptingApi, {
          localStorageData: null,
          syncLocalStorage: true,
          targetUrl: RAILWAY_LOGIN_URL,
          createIfNone: true,
        });

        return { ok: true, state: await buildFullState() };
      }

      case MSG.CLEAR_CURRENT_SESSION: {
        const { settings } = await loadState(storageArea);
        await syncCurrentSavedAccountIfNeeded({ storeId, settings });

        await clearRailwayCookies(cookiesApi, storeId);
        await setActiveAccountId(storageArea, null);

        await applyTabStorageAndNavigate(tabsApi, scriptingApi, {
          localStorageData: null,
          syncLocalStorage: true,
          targetUrl: null,
          createIfNone: false,
        });

        return { ok: true, state: await buildFullState() };
      }

      case MSG.UPDATE_ACCOUNT_META: {
        const { accountId, alias, note, color } = message.payload || {};
        if (!accountId) throw new Error('缺少账号 ID');
        const updated = await updateAccountMeta(storageArea, accountId, {
          alias,
          note,
          color,
        });
        return {
          ok: true,
          account: sanitizeAccountForUi(updated),
          state: await buildFullState(),
        };
      }

      case MSG.DELETE_ACCOUNT: {
        const accountId = message.payload?.accountId;
        if (!accountId) throw new Error('缺少账号 ID');
        await deleteAccount(storageArea, accountId);
        return { ok: true, state: await buildFullState() };
      }

      case MSG.UPDATE_SETTINGS: {
        const settings = await saveSettings(storageArea, message.payload || {});
        return { ok: true, settings, state: await buildFullState() };
      }

      case MSG.EXPORT_DATA: {
        const backup = await exportBackup(storageArea);
        return { ok: true, backup };
      }

      case MSG.IMPORT_DATA: {
        const result = await importBackup(storageArea, message.payload);
        return { ok: true, result, state: await buildFullState() };
      }

      case MSG.OPEN_RAILWAY: {
        const requestedUrl = message.payload?.url;
        const targetUrl = isValidRailwayUrl(requestedUrl)
          ? requestedUrl
          : RAILWAY_DASHBOARD_URL;
        const tabs = await getOpenRailwayTabs(tabsApi);
        if (tabs.length > 0 && tabsApi?.update && !requestedUrl) {
          await tabsApi.update(tabs[0].id, { active: true });
        } else if (tabsApi?.create) {
          await tabsApi.create({ url: targetUrl, active: true });
        }
        return { ok: true };
      }

      default:
        throw new Error(`未知操作类型: ${message.type}`);
    }
  }

  return {
    handleMessage,
    buildFullState,
  };
}

if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
  const controller = createController({
    cookiesApi: chrome.cookies,
    storageArea: chrome.storage?.local,
    tabsApi: chrome.tabs,
    scriptingApi: chrome.scripting,
    fetchImpl: (...args) => fetch(...args),
  });

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    controller
      .handleMessage(message)
      .then((result) => sendResponse(result))
      .catch((error) => {
        sendResponse({
          ok: false,
          error: error instanceof Error ? error.message : String(error),
        });
      });
    return true;
  });
}
