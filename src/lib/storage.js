import { ACCOUNT_COLORS, DEFAULT_SETTINGS, STORAGE_KEYS } from './constants.js';
import { computeSessionFingerprint } from './cookie-manager.js';

function getStorageArea(storageArea) {
  if (storageArea) return storageArea;
  if (typeof chrome !== 'undefined' && chrome.storage?.local) {
    return chrome.storage.local;
  }
  throw new Error('chrome.storage.local 不可用');
}

function generateId() {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `acc_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;
}

function pickNextColor(accounts) {
  const used = new Set(accounts.map((a) => a.color).filter(Boolean));
  const available = ACCOUNT_COLORS.find((c) => !used.has(c));
  return available || ACCOUNT_COLORS[accounts.length % ACCOUNT_COLORS.length];
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function hasProfileConflict(account, profile) {
  if (!profile) return false;
  if (profile.id && account.railwayUserId && profile.id !== account.railwayUserId) {
    return true;
  }
  const profileEmail = normalizeEmail(profile.email);
  const accountEmail = normalizeEmail(account.email);
  if (profileEmail && accountEmail && profileEmail !== accountEmail) {
    return true;
  }
  return false;
}

export async function loadState(storageArea) {
  const area = getStorageArea(storageArea);
  const data = await area.get([
    STORAGE_KEYS.ACCOUNTS,
    STORAGE_KEYS.ACTIVE_ACCOUNT_ID,
    STORAGE_KEYS.SETTINGS,
  ]);

  const accounts = Array.isArray(data[STORAGE_KEYS.ACCOUNTS])
    ? data[STORAGE_KEYS.ACCOUNTS]
    : [];
  const activeAccountId =
    typeof data[STORAGE_KEYS.ACTIVE_ACCOUNT_ID] === 'string'
      ? data[STORAGE_KEYS.ACTIVE_ACCOUNT_ID]
      : null;
  const settings = {
    ...DEFAULT_SETTINGS,
    ...(data[STORAGE_KEYS.SETTINGS] && typeof data[STORAGE_KEYS.SETTINGS] === 'object'
      ? data[STORAGE_KEYS.SETTINGS]
      : {}),
  };

  return { accounts, activeAccountId, settings };
}

export async function saveSettings(storageArea, partialSettings) {
  const area = getStorageArea(storageArea);
  const { settings } = await loadState(area);
  const nextSettings = {
    redirectToDashboardOnSwitch:
      typeof partialSettings?.redirectToDashboardOnSwitch === 'boolean'
        ? partialSettings.redirectToDashboardOnSwitch
        : settings.redirectToDashboardOnSwitch,
    autoSyncBeforeSwitch:
      typeof partialSettings?.autoSyncBeforeSwitch === 'boolean'
        ? partialSettings.autoSyncBeforeSwitch
        : settings.autoSyncBeforeSwitch,
    syncLocalStorage:
      typeof partialSettings?.syncLocalStorage === 'boolean'
        ? partialSettings.syncLocalStorage
        : settings.syncLocalStorage,
  };
  await area.set({ [STORAGE_KEYS.SETTINGS]: nextSettings });
  return nextSettings;
}

export async function setActiveAccountId(storageArea, accountId) {
  const area = getStorageArea(storageArea);
  await area.set({ [STORAGE_KEYS.ACTIVE_ACCOUNT_ID]: accountId || null });
}

export function findMatchingAccount(
  accounts,
  { profile = null, fingerprint = '', activeAccountId = null, hasLikelyAuth = false } = {}
) {
  const list = Array.isArray(accounts) ? accounts : [];
  if (list.length === 0) return null;

  // 1) Exact Railway user ID match
  if (profile?.id) {
    const byId = list.find((a) => a.railwayUserId && a.railwayUserId === profile.id);
    if (byId) return byId;
  }

  // 2) Case-insensitive email match
  const profileEmail = normalizeEmail(profile?.email);
  if (profileEmail) {
    const byEmail = list.find((a) => normalizeEmail(a.email) === profileEmail);
    if (byEmail) return byEmail;
  }

  // 3) Exact cookie fingerprint match (only when profile does not conflict)
  if (fingerprint) {
    const byFp = list.find(
      (a) => a.fingerprint === fingerprint && !hasProfileConflict(a, profile)
    );
    if (byFp) return byFp;
  }

  // 4) Fallback to activeAccountId ONLY when profile is unavailable and likely auth cookies exist
  if (!profile && hasLikelyAuth && activeAccountId) {
    const byActive = list.find((a) => a.id === activeAccountId);
    if (byActive) return byActive;
  }

  return null;
}

export async function upsertAccount(
  storageArea,
  {
    profile = null,
    cookies = [],
    localStorageData = null,
    fingerprint = '',
    alias,
    note,
    color,
  } = {}
) {
  const area = getStorageArea(storageArea);
  const { accounts } = await loadState(area);
  const now = new Date().toISOString();
  const effectiveFp = fingerprint || computeSessionFingerprint(cookies);

  const existing = findMatchingAccount(accounts, {
    profile,
    fingerprint: effectiveFp,
  });

  let account;
  let isNew = false;
  let nextAccounts;

  if (existing) {
    account = {
      ...existing,
      railwayUserId: profile?.id ?? existing.railwayUserId ?? null,
      email: profile?.email ?? existing.email ?? null,
      name: profile?.name ?? existing.name ?? null,
      avatar: profile?.avatar ?? existing.avatar ?? null,
      alias: typeof alias === 'string' ? alias.trim() : existing.alias || '',
      note: typeof note === 'string' ? note.trim() : existing.note || '',
      color: typeof color === 'string' && color.trim() ? color.trim() : existing.color,
      cookies: Array.isArray(cookies) ? cookies : existing.cookies,
      localStorageData:
        localStorageData && typeof localStorageData === 'object'
          ? localStorageData
          : existing.localStorageData || null,
      fingerprint: effectiveFp,
      updatedAt: now,
      lastUsedAt: now,
    };
    nextAccounts = accounts.map((a) => (a.id === existing.id ? account : a));
  } else {
    isNew = true;
    account = {
      id: generateId(),
      railwayUserId: profile?.id ?? null,
      email: profile?.email ?? null,
      name: profile?.name ?? null,
      avatar: profile?.avatar ?? null,
      alias: typeof alias === 'string' ? alias.trim() : '',
      note: typeof note === 'string' ? note.trim() : '',
      color:
        typeof color === 'string' && color.trim() ? color.trim() : pickNextColor(accounts),
      cookies: Array.isArray(cookies) ? cookies : [],
      localStorageData:
        localStorageData && typeof localStorageData === 'object' ? localStorageData : null,
      fingerprint: effectiveFp,
      createdAt: now,
      updatedAt: now,
      lastUsedAt: now,
    };
    nextAccounts = [...accounts, account];
  }

  await area.set({
    [STORAGE_KEYS.ACCOUNTS]: nextAccounts,
    [STORAGE_KEYS.ACTIVE_ACCOUNT_ID]: account.id,
  });

  return { account, isNew, accounts: nextAccounts };
}

export async function touchAccountUsed(storageArea, accountId) {
  const area = getStorageArea(storageArea);
  const { accounts } = await loadState(area);
  const now = new Date().toISOString();
  const nextAccounts = accounts.map((a) =>
    a.id === accountId ? { ...a, lastUsedAt: now } : a
  );
  await area.set({
    [STORAGE_KEYS.ACCOUNTS]: nextAccounts,
    [STORAGE_KEYS.ACTIVE_ACCOUNT_ID]: accountId,
  });
}

export async function updateAccountMeta(storageArea, accountId, { alias, note, color } = {}) {
  const area = getStorageArea(storageArea);
  const { accounts } = await loadState(area);
  const target = accounts.find((a) => a.id === accountId);
  if (!target) {
    throw new Error('未找到目标账号');
  }

  const updated = {
    ...target,
    alias: typeof alias === 'string' ? alias.trim() : target.alias || '',
    note: typeof note === 'string' ? note.trim() : target.note || '',
    color: typeof color === 'string' && color.trim() ? color.trim() : target.color,
    updatedAt: new Date().toISOString(),
  };

  const nextAccounts = accounts.map((a) => (a.id === accountId ? updated : a));
  await area.set({ [STORAGE_KEYS.ACCOUNTS]: nextAccounts });
  return updated;
}

export async function deleteAccount(storageArea, accountId) {
  const area = getStorageArea(storageArea);
  const { accounts, activeAccountId } = await loadState(area);
  const exists = accounts.some((a) => a.id === accountId);
  if (!exists) {
    throw new Error('未找到要删除的账号');
  }

  const nextAccounts = accounts.filter((a) => a.id !== accountId);
  const updates = { [STORAGE_KEYS.ACCOUNTS]: nextAccounts };
  if (activeAccountId === accountId) {
    updates[STORAGE_KEYS.ACTIVE_ACCOUNT_ID] = null;
  }
  await area.set(updates);
  return nextAccounts;
}

export async function exportBackup(storageArea) {
  const area = getStorageArea(storageArea);
  const { accounts, settings } = await loadState(area);
  return {
    version: 1,
    exportedAt: new Date().toISOString(),
    accounts,
    settings,
  };
}

function sanitizeImportedAccount(raw, fallbackColor) {
  if (!raw || typeof raw !== 'object' || !Array.isArray(raw.cookies)) return null;
  const cookies = raw.cookies.filter((c) => c && typeof c.name === 'string' && c.domain);
  if (cookies.length === 0) return null;

  const now = new Date().toISOString();
  return {
    id: typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId(),
    railwayUserId:
      typeof raw.railwayUserId === 'string' && raw.railwayUserId.trim()
        ? raw.railwayUserId.trim()
        : null,
    email: typeof raw.email === 'string' && raw.email.trim() ? raw.email.trim() : null,
    name: typeof raw.name === 'string' && raw.name.trim() ? raw.name.trim() : null,
    avatar:
      typeof raw.avatar === 'string' && /^https?:\/\//i.test(raw.avatar.trim())
        ? raw.avatar.trim()
        : null,
    alias: typeof raw.alias === 'string' ? raw.alias.trim() : '',
    note: typeof raw.note === 'string' ? raw.note.trim() : '',
    color:
      typeof raw.color === 'string' && raw.color.trim() ? raw.color.trim() : fallbackColor,
    cookies,
    localStorageData:
      raw.localStorageData && typeof raw.localStorageData === 'object'
        ? raw.localStorageData
        : null,
    fingerprint:
      typeof raw.fingerprint === 'string' && raw.fingerprint
        ? raw.fingerprint
        : computeSessionFingerprint(cookies),
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : now,
    updatedAt: typeof raw.updatedAt === 'string' ? raw.updatedAt : now,
    lastUsedAt: typeof raw.lastUsedAt === 'string' ? raw.lastUsedAt : now,
  };
}

export async function importBackup(storageArea, payload) {
  if (
    !payload ||
    typeof payload !== 'object' ||
    payload.version !== 1 ||
    !Array.isArray(payload.accounts)
  ) {
    throw new Error('备份文件格式无效（需要 version: 1 且包含 accounts 数组）');
  }

  const area = getStorageArea(storageArea);
  const { accounts } = await loadState(area);
  const merged = [...accounts];

  let importedCount = 0;
  let updatedCount = 0;
  let skippedCount = 0;

  for (const raw of payload.accounts) {
    const candidate = sanitizeImportedAccount(raw, pickNextColor(merged));
    if (!candidate) {
      skippedCount += 1;
      continue;
    }

    const matchIdx = merged.findIndex((existing) => {
      if (candidate.railwayUserId && existing.railwayUserId === candidate.railwayUserId) {
        return true;
      }
      if (
        normalizeEmail(candidate.email) &&
        normalizeEmail(existing.email) === normalizeEmail(candidate.email)
      ) {
        return true;
      }
      return existing.id === candidate.id;
    });

    if (matchIdx >= 0) {
      const existing = merged[matchIdx];
      merged[matchIdx] = {
        ...existing,
        ...candidate,
        id: existing.id,
        alias: candidate.alias || existing.alias || '',
        note: candidate.note || existing.note || '',
      };
      updatedCount += 1;
    } else {
      merged.push(candidate);
      importedCount += 1;
    }
  }

  await area.set({ [STORAGE_KEYS.ACCOUNTS]: merged });

  if (payload.settings && typeof payload.settings === 'object') {
    await saveSettings(area, payload.settings);
  }

  return {
    importedCount,
    updatedCount,
    skippedCount,
    totalCount: merged.length,
  };
}
