import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  deleteAccount,
  exportBackup,
  findMatchingAccount,
  importBackup,
  loadState,
  saveSettings,
  updateAccountMeta,
  upsertAccount,
} from '../src/lib/storage.js';

function createMemoryStorage() {
  const map = new Map();
  return {
    async get(keys) {
      const list = Array.isArray(keys) ? keys : [keys];
      const out = {};
      for (const k of list) {
        if (map.has(k)) out[k] = structuredClone(map.get(k));
      }
      return out;
    },
    async set(obj) {
      for (const [k, v] of Object.entries(obj)) {
        map.set(k, structuredClone(v));
      }
    },
  };
}

const sampleCookieA = [
  { name: 'rw_session', value: 'tok_a', domain: '.railway.com', path: '/', secure: true, httpOnly: true, hostOnly: false, session: true },
];
const sampleCookieB = [
  { name: 'rw_session', value: 'tok_b', domain: '.railway.com', path: '/', secure: true, httpOnly: true, hostOnly: false, session: true },
];

describe('storage', () => {
  it('upserts new accounts and updates existing ones by railwayUserId or email while preserving alias/note', async () => {
    const area = createMemoryStorage();

    const first = await upsertAccount(area, {
      profile: { id: 'u1', email: 'Alice@Example.com', name: 'Alice', avatar: null },
      cookies: sampleCookieA,
      alias: '生产主号',
      note: 'Pro',
    });
    assert.equal(first.isNew, true);
    assert.equal(first.account.alias, '生产主号');

    // Update by email (case-insensitive) without overwriting alias/note
    const updatedByEmail = await upsertAccount(area, {
      profile: { id: 'u1', email: 'alice@example.com', name: 'Alice New', avatar: 'https://example.com/a.png' },
      cookies: sampleCookieB,
    });
    assert.equal(updatedByEmail.isNew, false);
    assert.equal(updatedByEmail.account.id, first.account.id);
    assert.equal(updatedByEmail.account.alias, '生产主号');
    assert.equal(updatedByEmail.account.note, 'Pro');
    assert.equal(updatedByEmail.account.name, 'Alice New');
    assert.deepEqual(updatedByEmail.account.cookies, sampleCookieB);

    const state = await loadState(area);
    assert.equal(state.accounts.length, 1);
    assert.equal(state.activeAccountId, first.account.id);
  });

  it('findMatchingAccount honors priority and avoids matching conflicting profiles by fingerprint', () => {
    const accounts = [
      { id: 'a1', railwayUserId: 'u1', email: 'one@test.com', fingerprint: 'fp_same' },
      { id: 'a2', railwayUserId: 'u2', email: 'two@test.com', fingerprint: 'fp_2' },
    ];

    // Exact ID wins
    assert.equal(
      findMatchingAccount(accounts, { profile: { id: 'u2', email: 'one@test.com' } })?.id,
      'a2'
    );
    // Case-insensitive email
    assert.equal(
      findMatchingAccount(accounts, { profile: { id: null, email: 'ONE@TEST.COM' } })?.id,
      'a1'
    );
    // Conflicting profile must NOT match by fingerprint
    assert.equal(
      findMatchingAccount(accounts, {
        profile: { id: 'u99', email: 'other@test.com' },
        fingerprint: 'fp_same',
      }),
      null
    );
    // Offline fallback to activeAccountId when profile is null and auth cookies exist
    assert.equal(
      findMatchingAccount(accounts, {
        profile: null,
        fingerprint: 'fp_rotated',
        activeAccountId: 'a2',
        hasLikelyAuth: true,
      })?.id,
      'a2'
    );
    // No fallback when hasLikelyAuth is false
    assert.equal(
      findMatchingAccount(accounts, {
        profile: null,
        fingerprint: '',
        activeAccountId: 'a2',
        hasLikelyAuth: false,
      }),
      null
    );
  });

  it('updateAccountMeta and deleteAccount update storage and clear activeAccountId when deleting active', async () => {
    const area = createMemoryStorage();
    const { account } = await upsertAccount(area, {
      profile: { id: 'u1', email: 'a@b.com', name: 'A' },
      cookies: sampleCookieA,
    });

    const edited = await updateAccountMeta(area, account.id, {
      alias: '测试环境',
      note: 'Hobby',
      color: '#10B981',
    });
    assert.equal(edited.alias, '测试环境');
    assert.equal(edited.note, 'Hobby');
    assert.equal(edited.color, '#10B981');

    await deleteAccount(area, account.id);
    const state = await loadState(area);
    assert.equal(state.accounts.length, 0);
    assert.equal(state.activeAccountId, null);
  });

  it('exportBackup and importBackup merge duplicates and reject malformed payloads', async () => {
    const area = createMemoryStorage();
    await upsertAccount(area, {
      profile: { id: 'u1', email: 'one@rw.dev', name: 'One' },
      cookies: sampleCookieA,
      alias: '主号',
    });
    await saveSettings(area, { redirectToDashboardOnSwitch: false });

    const backup = await exportBackup(area);
    assert.equal(backup.version, 1);
    assert.equal(backup.accounts.length, 1);
    assert.equal(backup.settings.redirectToDashboardOnSwitch, false);

    const importArea = createMemoryStorage();
    await upsertAccount(importArea, {
      profile: { id: 'u1', email: 'one@rw.dev', name: 'Old Name' },
      cookies: sampleCookieB,
      alias: '旧别名',
    });

    const res = await importBackup(importArea, {
      version: 1,
      accounts: [
        ...backup.accounts,
        {
          id: 'u2-local',
          railwayUserId: 'u2',
          email: 'two@rw.dev',
          name: 'Two',
          cookies: sampleCookieB,
        },
        { bad: true },
      ],
      settings: { autoSyncBeforeSwitch: false },
    });
    assert.equal(res.importedCount, 1);
    assert.equal(res.updatedCount, 1);
    assert.equal(res.skippedCount, 1);
    assert.equal(res.totalCount, 2);

    const mergedState = await loadState(importArea);
    assert.equal(mergedState.accounts.find((a) => a.railwayUserId === 'u1').alias, '主号');
    assert.equal(mergedState.settings.autoSyncBeforeSwitch, false);

    await assert.rejects(() => importBackup(importArea, { version: 99, accounts: [] }));
  });
});
