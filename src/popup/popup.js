import { ACCOUNT_COLORS, MSG, RAILWAY_LOGIN_URL } from '../lib/constants.js';

const SVG_NS = 'http://www.w3.org/2000/svg';

const el = {
  accountCountBadge: document.getElementById('account-count-badge'),
  btnRefresh: document.getElementById('btn-refresh'),
  btnOpenRailway: document.getElementById('btn-open-railway'),
  btnOpenSettings: document.getElementById('btn-open-settings'),
  sessionCard: document.getElementById('session-card'),
  switchGuard: document.getElementById('switch-guard'),
  switchGuardDesc: document.getElementById('switch-guard-desc'),
  btnGuardSaveSwitch: document.getElementById('btn-guard-save-switch'),
  btnGuardForceSwitch: document.getElementById('btn-guard-force-switch'),
  btnGuardCancel: document.getElementById('btn-guard-cancel'),
  btnAddAccount: document.getElementById('btn-add-account'),
  searchWrap: document.getElementById('search-wrap'),
  searchInput: document.getElementById('search-input'),
  accountsList: document.getElementById('accounts-list'),
  editModal: document.getElementById('edit-modal'),
  editForm: document.getElementById('edit-form'),
  btnCloseEdit: document.getElementById('btn-close-edit'),
  btnCancelEdit: document.getElementById('btn-cancel-edit'),
  editAvatarPreview: document.getElementById('edit-avatar-preview'),
  editPreviewTitle: document.getElementById('edit-preview-title'),
  editPreviewEmail: document.getElementById('edit-preview-email'),
  editAlias: document.getElementById('edit-alias'),
  editNote: document.getElementById('edit-note'),
  colorSwatches: document.getElementById('color-swatches'),
  settingsPanel: document.getElementById('settings-panel'),
  btnCloseSettings: document.getElementById('btn-close-settings'),
  settingRedirect: document.getElementById('setting-redirect'),
  settingAutosync: document.getElementById('setting-autosync'),
  settingLocalstorage: document.getElementById('setting-localstorage'),
  btnExport: document.getElementById('btn-export'),
  btnImport: document.getElementById('btn-import'),
  importFileInput: document.getElementById('import-file-input'),
  clearSessionArea: document.getElementById('clear-session-area'),
  toast: document.getElementById('toast'),
};

const uiState = {
  data: null,
  loading: true,
  busy: false,
  searchQuery: '',
  pendingDeleteId: null,
  pendingSwitchTargetId: null,
  confirmingClearSession: false,
  editingAccountId: null,
  editingColor: ACCOUNT_COLORS[0],
  toastTimer: null,
};

function createSvg(paths, viewBox = '0 0 24 24', extra = {}) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('viewBox', viewBox);
  svg.setAttribute('fill', extra.fill || 'none');
  svg.setAttribute('stroke', extra.stroke || 'currentColor');
  svg.setAttribute('stroke-width', String(extra.strokeWidth || 1.85));
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  for (const item of paths) {
    const node = document.createElementNS(SVG_NS, item.tag);
    for (const [k, v] of Object.entries(item.attrs)) {
      node.setAttribute(k, String(v));
    }
    svg.appendChild(node);
  }
  return svg;
}

function sendMessage(type, payload) {
  return new Promise((resolve, reject) => {
    chrome.runtime.sendMessage({ type, payload }, (response) => {
      if (chrome.runtime.lastError) {
        reject(new Error(chrome.runtime.lastError.message));
        return;
      }
      if (!response || !response.ok) {
        reject(new Error(response?.error || '操作失败，请重试'));
        return;
      }
      resolve(response);
    });
  });
}

function showToast(message, variant = 'info') {
  if (uiState.toastTimer) {
    clearTimeout(uiState.toastTimer);
  }
  el.toast.textContent = message;
  el.toast.className = `toast ${variant}`;
  uiState.toastTimer = setTimeout(() => {
    el.toast.className = 'toast hidden';
  }, 2600);
}

function getDisplayName(accountOrProfile) {
  if (!accountOrProfile) return '未命名账号';
  return (
    accountOrProfile.alias ||
    accountOrProfile.name ||
    accountOrProfile.email ||
    '未命名账号'
  );
}

function getInitials(label) {
  const text = String(label || '').trim();
  if (!text) return 'R';
  const cleaned = text.replace(/[^a-zA-Z0-9\u4e00-\u9fa5]/g, '');
  if (!cleaned) return text.slice(0, 1).toUpperCase();
  if (/[\u4e00-\u9fa5]/.test(cleaned[0])) return cleaned[0];
  return cleaned.slice(0, 2).toUpperCase();
}

function formatRelativeTime(isoString) {
  if (!isoString) return '';
  const ts = Date.parse(isoString);
  if (Number.isNaN(ts)) return '';
  const diffSec = Math.max(0, Math.floor((Date.now() - ts) / 1000));
  if (diffSec < 60) return '刚刚';
  const diffMin = Math.floor(diffSec / 60);
  if (diffMin < 60) return `${diffMin} 分钟前`;
  const diffHour = Math.floor(diffMin / 60);
  if (diffHour < 24) return `${diffHour} 小时前`;
  const diffDay = Math.floor(diffHour / 24);
  if (diffDay === 1) return '昨天';
  if (diffDay < 30) return `${diffDay} 天前`;
  const d = new Date(ts);
  return `${d.getMonth() + 1}/${d.getDate()}`;
}

function createAvatarElement({ avatar, label, color = '#8B5CF6', sizeClass = '' }) {
  const box = document.createElement('div');
  box.className = `avatar ${sizeClass}`.trim();
  box.style.background = `linear-gradient(135deg, ${color}, #4f46e5)`;

  const fallback = () => {
    box.textContent = getInitials(label);
  };

  if (avatar && /^https?:\/\//i.test(avatar)) {
    const img = document.createElement('img');
    img.src = avatar;
    img.alt = label || '';
    img.referrerPolicy = 'no-referrer';
    img.addEventListener('error', () => {
      img.remove();
      fallback();
    });
    box.appendChild(img);
  } else {
    fallback();
  }

  return box;
}

function createStatusPill(text, variant, withLiveDot = false) {
  const pill = document.createElement('span');
  pill.className = `status-pill ${variant}`;
  if (withLiveDot) {
    const dot = document.createElement('span');
    dot.className = 'live-dot';
    pill.appendChild(dot);
  }
  const span = document.createElement('span');
  span.textContent = text;
  pill.appendChild(span);
  return pill;
}

function renderSessionCard() {
  const container = el.sessionCard;
  container.textContent = '';

  if (uiState.loading || !uiState.data) {
    container.className = 'session-card';
    const row = document.createElement('div');
    row.className = 'skeleton-row';
    const c = document.createElement('div');
    c.className = 'skeleton skeleton-circle';
    const lines = document.createElement('div');
    lines.className = 'skeleton-lines';
    const l1 = document.createElement('div');
    l1.className = 'skeleton skeleton-line-lg';
    const l2 = document.createElement('div');
    l2.className = 'skeleton skeleton-line-sm';
    lines.append(l1, l2);
    row.append(c, lines);
    container.appendChild(row);
    return;
  }

  const { currentSession, accounts } = uiState.data;
  const matched = currentSession.matchedAccountId
    ? accounts.find((a) => a.id === currentSession.matchedAccountId)
    : null;

  if (!currentSession.isLoggedIn) {
    container.className = 'session-card state-guest';
    const top = document.createElement('div');
    top.className = 'session-top';

    const identity = document.createElement('div');
    identity.className = 'session-identity';

    const avatar = document.createElement('div');
    avatar.className = 'avatar avatar-guest';
    avatar.appendChild(
      createSvg([
        { tag: 'path', attrs: { d: 'M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2' } },
        { tag: 'circle', attrs: { cx: '12', cy: '7', r: '4' } },
      ])
    );

    const meta = document.createElement('div');
    meta.className = 'session-meta';
    const labelRow = document.createElement('div');
    labelRow.className = 'session-label-row';
    const name = document.createElement('span');
    name.className = 'session-name';
    name.textContent = '当前未登录 Railway';
    labelRow.append(name, createStatusPill('未登录', 'muted'));
    const sub = document.createElement('div');
    sub.className = 'session-sub plain';
    sub.textContent = '登录账号后即可一键保存到本地列表';
    meta.append(labelRow, sub);

    identity.append(avatar, meta);

    const loginBtn = document.createElement('button');
    loginBtn.type = 'button';
    loginBtn.className = 'btn btn-primary btn-xs';
    loginBtn.textContent = '前往登录';
    loginBtn.disabled = uiState.busy;
    loginBtn.addEventListener('click', () => handleOpenRailway(RAILWAY_LOGIN_URL));

    top.append(identity, loginBtn);
    container.appendChild(top);
    return;
  }

  if (matched) {
    container.className = 'session-card state-saved';
    const top = document.createElement('div');
    top.className = 'session-top';

    const identity = document.createElement('div');
    identity.className = 'session-identity';

    const displayName = getDisplayName(matched);
    const avatar = createAvatarElement({
      avatar: currentSession.profile?.avatar || matched.avatar,
      label: displayName,
      color: matched.color,
    });

    const meta = document.createElement('div');
    meta.className = 'session-meta';
    const labelRow = document.createElement('div');
    labelRow.className = 'session-label-row';
    const name = document.createElement('span');
    name.className = 'session-name';
    name.textContent = displayName;
    labelRow.append(name, createStatusPill('已保存', 'green', true));

    const sub = document.createElement('div');
    sub.className = 'session-sub';
    sub.textContent =
      currentSession.profile?.email ||
      matched.email ||
      `已检测到 ${currentSession.cookieCount} 项 Cookie 凭证`;
    meta.append(labelRow, sub);

    identity.append(avatar, meta);

    const syncBtn = document.createElement('button');
    syncBtn.type = 'button';
    syncBtn.className = 'btn btn-secondary btn-xs';
    syncBtn.textContent = '更新凭证';
    syncBtn.disabled = uiState.busy;
    syncBtn.addEventListener('click', () => handleSaveCurrent());

    top.append(identity, syncBtn);
    container.appendChild(top);
    return;
  }

  // Logged in & UNSAVED
  container.className = 'session-card state-unsaved';
  const profile = currentSession.profile;
  const top = document.createElement('div');
  top.className = 'session-top';

  const identity = document.createElement('div');
  identity.className = 'session-identity';

  const displayName = profile ? getDisplayName(profile) : '已检测到登录态';
  const avatar = createAvatarElement({
    avatar: profile?.avatar,
    label: profile ? displayName : 'RW',
    color: '#f59e0b',
  });

  const meta = document.createElement('div');
  meta.className = 'session-meta';
  const labelRow = document.createElement('div');
  labelRow.className = 'session-label-row';
  const name = document.createElement('span');
  name.className = 'session-name';
  name.textContent = displayName;
  labelRow.append(name, createStatusPill('未保存', 'amber'));

  const sub = document.createElement('div');
  sub.className = 'session-sub';
  if (profile?.email) {
    sub.textContent = profile.email;
  } else {
    sub.classList.add('plain');
    sub.textContent = `已捕获 ${currentSession.cookieCount} 项凭证，可输入别名后保存`;
  }
  meta.append(labelRow, sub);

  identity.append(avatar, meta);

  const saveBtn = document.createElement('button');
  saveBtn.type = 'button';
  saveBtn.className = 'btn btn-primary btn-xs';
  saveBtn.textContent = '保存当前账号';
  saveBtn.disabled = uiState.busy;

  if (profile) {
    saveBtn.addEventListener('click', () => handleSaveCurrent());
    top.append(identity, saveBtn);
    container.appendChild(top);
  } else {
    top.appendChild(identity);
    container.appendChild(top);

    const inlineRow = document.createElement('div');
    inlineRow.className = 'session-inline-save';
    const aliasInput = document.createElement('input');
    aliasInput.type = 'text';
    aliasInput.className = 'input';
    aliasInput.maxLength = 40;
    aliasInput.placeholder = '输入账号别名，如：测试号';
    aliasInput.addEventListener('keydown', (event) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleSaveCurrent(aliasInput.value);
      }
    });
    saveBtn.addEventListener('click', () => handleSaveCurrent(aliasInput.value));
    inlineRow.append(aliasInput, saveBtn);
    container.appendChild(inlineRow);
  }
}

function renderSwitchGuard() {
  if (!uiState.pendingSwitchTargetId || !uiState.data) {
    el.switchGuard.classList.add('hidden');
    return;
  }
  const target = uiState.data.accounts.find((a) => a.id === uiState.pendingSwitchTargetId);
  const label = target ? getDisplayName(target) : '目标账号';
  el.switchGuardDesc.textContent = `切换到「${label}」会覆盖当前会话，是否先保存当前账号？`;
  el.switchGuard.classList.remove('hidden');
}

function renderAccountsList() {
  const listEl = el.accountsList;
  listEl.textContent = '';

  if (uiState.loading || !uiState.data) return;

  const { accounts, currentSession } = uiState.data;
  el.accountCountBadge.textContent = String(accounts.length);
  el.searchWrap.classList.toggle('hidden', accounts.length < 3);

  const q = uiState.searchQuery.trim().toLowerCase();
  const filtered = q
    ? accounts.filter((a) =>
        [a.alias, a.name, a.email, a.note]
          .filter(Boolean)
          .some((field) => String(field).toLowerCase().includes(q))
      )
    : accounts;

  if (accounts.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'empty-state';

    const iconWrap = document.createElement('div');
    iconWrap.className = 'empty-icon';
    iconWrap.appendChild(
      createSvg([
        { tag: 'path', attrs: { d: 'M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2' } },
        { tag: 'circle', attrs: { cx: '9', cy: '7', r: '4' } },
        { tag: 'line', attrs: { x1: '19', y1: '8', x2: '19', y2: '14' } },
        { tag: 'line', attrs: { x1: '22', y1: '11', x2: '16', y2: '11' } },
      ])
    );

    const title = document.createElement('h3');
    title.textContent = '还没有保存任何 Railway 账号';

    const steps = document.createElement('ol');
    steps.className = 'empty-steps';
    const items = [
      '先在 railway.com 登录第一个账号并点击「保存」',
      '点击「添加新账号」安全登录并保存更多账号',
    ];
    items.forEach((text, i) => {
      const li = document.createElement('li');
      const num = document.createElement('span');
      num.className = 'step-num';
      num.textContent = String(i + 1);
      const span = document.createElement('span');
      span.textContent = text;
      li.append(num, span);
      steps.appendChild(li);
    });

    empty.append(iconWrap, title, steps);
    listEl.appendChild(empty);
    return;
  }

  if (filtered.length === 0) {
    const noMatch = document.createElement('div');
    noMatch.className = 'empty-state';
    const msg = document.createElement('h3');
    msg.textContent = `未找到匹配「${uiState.searchQuery.trim()}」的账号`;
    noMatch.appendChild(msg);
    listEl.appendChild(noMatch);
    return;
  }

  for (const account of filtered) {
    const isActive = account.id === currentSession.matchedAccountId;
    const isExpired =
      account.health?.authCount > 0 &&
      account.health?.expiredAuthCount >= account.health?.authCount;

    const card = document.createElement('article');
    card.className = `account-card${isActive ? ' is-active' : ''}`;
    card.style.setProperty('--card-accent', account.color || '#8B5CF6');

    const main = document.createElement('div');
    main.className = 'account-main';

    const displayName = getDisplayName(account);
    const avatar = createAvatarElement({
      avatar: account.avatar,
      label: displayName,
      color: account.color,
    });

    const info = document.createElement('div');
    info.className = 'account-info';

    const titleRow = document.createElement('div');
    titleRow.className = 'account-title-row';
    const title = document.createElement('span');
    title.className = 'account-title';
    title.textContent = displayName;
    titleRow.appendChild(title);

    if (account.note) {
      const noteChip = document.createElement('span');
      noteChip.className = 'note-chip';
      noteChip.textContent = account.note;
      noteChip.title = account.note;
      titleRow.appendChild(noteChip);
    }

    if (isExpired) {
      titleRow.appendChild(createStatusPill('可能过期', 'red'));
    }

    const subRow = document.createElement('div');
    subRow.className = 'account-sub-row';
    const email = document.createElement('span');
    email.className = 'account-email';
    email.textContent = account.email || `凭证 · ${account.cookieCount} 项`;
    subRow.appendChild(email);

    const relTime = formatRelativeTime(account.lastUsedAt);
    if (relTime) {
      const sep = document.createElement('span');
      sep.className = 'account-time';
      sep.textContent = `· ${relTime}`;
      subRow.appendChild(sep);
    }

    info.append(titleRow, subRow);

    const actions = document.createElement('div');
    actions.className = 'account-actions';

    if (isActive) {
      const activeBadge = document.createElement('span');
      activeBadge.className = 'active-badge';
      const dot = document.createElement('span');
      dot.className = 'live-dot';
      const text = document.createElement('span');
      text.textContent = '使用中';
      activeBadge.append(dot, text);
      actions.appendChild(activeBadge);
    } else {
      const switchBtn = document.createElement('button');
      switchBtn.type = 'button';
      switchBtn.className = 'btn-switch';
      switchBtn.disabled = uiState.busy;
      switchBtn.appendChild(
        createSvg(
          [
            { tag: 'polyline', attrs: { points: '17 1 21 5 17 9' } },
            { tag: 'path', attrs: { d: 'M3 11V9a4 4 0 0 1 4-4h14' } },
            { tag: 'polyline', attrs: { points: '7 23 3 19 7 15' } },
            { tag: 'path', attrs: { d: 'M21 13v2a4 4 0 0 1-4 4H3' } },
          ],
          '0 0 24 24',
          { strokeWidth: 2 }
        )
      );
      const label = document.createElement('span');
      label.textContent = '切换';
      switchBtn.appendChild(label);
      switchBtn.addEventListener('click', () => requestSwitchAccount(account.id));
      actions.appendChild(switchBtn);
    }

    const editBtn = document.createElement('button');
    editBtn.type = 'button';
    editBtn.className = 'card-icon-btn';
    editBtn.title = '编辑别名 / 备注';
    editBtn.ariaLabel = '编辑别名 / 备注';
    editBtn.appendChild(
      createSvg([
        { tag: 'path', attrs: { d: 'M12 20h9' } },
        { tag: 'path', attrs: { d: 'M16.5 3.5a2.121 2.121 0 0 1 3 3L7 19l-4 1 1-4L16.5 3.5z' } },
      ])
    );
    editBtn.addEventListener('click', () => openEditModal(account));

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'card-icon-btn danger';
    delBtn.title = '删除账号记录';
    delBtn.ariaLabel = '删除账号记录';
    delBtn.appendChild(
      createSvg([
        { tag: 'polyline', attrs: { points: '3 6 5 6 21 6' } },
        { tag: 'path', attrs: { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' } },
        { tag: 'path', attrs: { d: 'M10 11v6' } },
        { tag: 'path', attrs: { d: 'M14 11v6' } },
        { tag: 'path', attrs: { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' } },
      ])
    );
    delBtn.addEventListener('click', () => {
      uiState.pendingDeleteId =
        uiState.pendingDeleteId === account.id ? null : account.id;
      renderAccountsList();
    });

    actions.append(editBtn, delBtn);
    main.append(avatar, info, actions);
    card.appendChild(main);

    if (uiState.pendingDeleteId === account.id) {
      const confirmBar = document.createElement('div');
      confirmBar.className = 'delete-confirm-bar';
      const tip = document.createElement('span');
      tip.textContent = '仅删除本地记录，确定删除吗？';
      const btns = document.createElement('div');
      btns.className = 'delete-confirm-btns';

      const cancelBtn = document.createElement('button');
      cancelBtn.type = 'button';
      cancelBtn.className = 'btn btn-ghost btn-xs';
      cancelBtn.textContent = '取消';
      cancelBtn.addEventListener('click', () => {
        uiState.pendingDeleteId = null;
        renderAccountsList();
      });

      const confirmBtn = document.createElement('button');
      confirmBtn.type = 'button';
      confirmBtn.className = 'btn btn-danger btn-xs';
      confirmBtn.textContent = '确认删除';
      confirmBtn.disabled = uiState.busy;
      confirmBtn.addEventListener('click', () => handleDeleteAccount(account.id));

      btns.append(cancelBtn, confirmBtn);
      confirmBar.append(tip, btns);
      card.appendChild(confirmBar);
    }

    listEl.appendChild(card);
  }
}

function renderSettings() {
  if (!uiState.data) return;
  const { settings } = uiState.data;
  el.settingRedirect.checked = Boolean(settings.redirectToDashboardOnSwitch);
  el.settingAutosync.checked = Boolean(settings.autoSyncBeforeSwitch);
  el.settingLocalstorage.checked = Boolean(settings.syncLocalStorage);
  renderClearSessionArea();
}

function renderClearSessionArea() {
  el.clearSessionArea.textContent = '';
  if (!uiState.confirmingClearSession) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'btn btn-danger-ghost';
    btn.textContent = '仅清理当前浏览器登录态';
    btn.disabled = uiState.busy;
    btn.addEventListener('click', () => {
      uiState.confirmingClearSession = true;
      renderClearSessionArea();
    });
    el.clearSessionArea.appendChild(btn);
    return;
  }

  const row = document.createElement('div');
  row.className = 'clear-confirm-row';
  const text = document.createElement('span');
  text.textContent = '确定清理本地登录态吗？';
  const btns = document.createElement('div');
  btns.className = 'clear-confirm-btns';

  const cancel = document.createElement('button');
  cancel.type = 'button';
  cancel.className = 'btn btn-ghost btn-xs';
  cancel.textContent = '取消';
  cancel.addEventListener('click', () => {
    uiState.confirmingClearSession = false;
    renderClearSessionArea();
  });

  const confirm = document.createElement('button');
  confirm.type = 'button';
  confirm.className = 'btn btn-danger btn-xs';
  confirm.textContent = '确定清理';
  confirm.disabled = uiState.busy;
  confirm.addEventListener('click', handleClearCurrentSession);

  btns.append(cancel, confirm);
  row.append(text, btns);
  el.clearSessionArea.appendChild(row);
}

function renderAll() {
  renderSessionCard();
  renderSwitchGuard();
  renderAccountsList();
  renderSettings();
}

async function refreshState({ silent = false } = {}) {
  if (!silent) {
    el.btnRefresh.classList.add('is-spinning');
  }
  try {
    const res = await sendMessage(MSG.GET_STATE);
    uiState.data = res.state;
    uiState.loading = false;
    renderAll();
  } catch (err) {
    uiState.loading = false;
    renderAll();
    showToast(err.message, 'error');
  } finally {
    el.btnRefresh.classList.remove('is-spinning');
  }
}

async function handleSaveCurrent(aliasInput) {
  if (uiState.busy) return;
  uiState.busy = true;
  renderAll();
  try {
    const payload =
      typeof aliasInput === 'string' && aliasInput.trim()
        ? { alias: aliasInput.trim() }
        : undefined;
    const res = await sendMessage(MSG.SAVE_CURRENT_ACCOUNT, payload);
    uiState.data = res.state;
    showToast(res.isNew ? '已保存当前账号' : '凭证已同步更新', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

function requestSwitchAccount(accountId) {
  if (!uiState.data) return;
  const { currentSession } = uiState.data;
  if (currentSession.isLoggedIn && !currentSession.matchedAccountId) {
    uiState.pendingSwitchTargetId = accountId;
    renderSwitchGuard();
    return;
  }
  executeSwitchAccount(accountId);
}

async function executeSwitchAccount(accountId) {
  if (uiState.busy) return;
  uiState.busy = true;
  uiState.pendingSwitchTargetId = null;
  renderAll();
  try {
    const res = await sendMessage(MSG.SWITCH_ACCOUNT, { accountId });
    uiState.data = res.state;
    const label = getDisplayName(res.switchedTo);
    const failedCount = res.cookieResult?.failed?.length || 0;
    if (failedCount > 0) {
      showToast(`已切换至 ${label}（${failedCount} 项 Cookie 写入失败）`, 'info');
    } else {
      showToast(`已切换至 ${label}`, 'success');
    }
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleGuardSaveAndSwitch() {
  const targetId = uiState.pendingSwitchTargetId;
  if (!targetId || uiState.busy) return;
  uiState.busy = true;
  uiState.pendingSwitchTargetId = null;
  renderAll();
  try {
    await sendMessage(MSG.SAVE_CURRENT_ACCOUNT);
    const res = await sendMessage(MSG.SWITCH_ACCOUNT, { accountId: targetId });
    uiState.data = res.state;
    showToast(`已保存原账号并切换至 ${getDisplayName(res.switchedTo)}`, 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handlePrepareNewAccount() {
  if (uiState.busy) return;
  uiState.busy = true;
  renderAll();
  try {
    const res = await sendMessage(MSG.PREPARE_NEW_ACCOUNT);
    uiState.data = res.state;
    showToast('已清理本地会话，请登录新账号', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleClearCurrentSession() {
  if (uiState.busy) return;
  uiState.busy = true;
  uiState.confirmingClearSession = false;
  renderAll();
  try {
    const res = await sendMessage(MSG.CLEAR_CURRENT_SESSION);
    uiState.data = res.state;
    showToast('已清理当前浏览器 Railway 登录态', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleDeleteAccount(accountId) {
  if (uiState.busy) return;
  uiState.busy = true;
  uiState.pendingDeleteId = null;
  renderAll();
  try {
    const res = await sendMessage(MSG.DELETE_ACCOUNT, { accountId });
    uiState.data = res.state;
    showToast('已删除账号记录', 'info');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleOpenRailway(url) {
  try {
    await sendMessage(MSG.OPEN_RAILWAY, url ? { url } : undefined);
  } catch (err) {
    showToast(err.message, 'error');
  }
}

function updateEditPreview(account) {
  const displayName = el.editAlias.value.trim() || account.name || account.email || '未命名账号';
  el.editPreviewTitle.textContent = displayName;
  el.editPreviewEmail.textContent = account.email || `Cookie 凭证 · ${account.cookieCount} 项`;
  el.editAvatarPreview.replaceWith(
    (() => {
      const next = createAvatarElement({
        avatar: account.avatar,
        label: displayName,
        color: uiState.editingColor,
        sizeClass: 'avatar-lg',
      });
      next.id = 'edit-avatar-preview';
      el.editAvatarPreview = next;
      return next;
    })()
  );
}

function renderColorSwatches(account) {
  el.colorSwatches.textContent = '';
  for (const color of ACCOUNT_COLORS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `color-swatch${uiState.editingColor === color ? ' is-selected' : ''}`;
    btn.style.background = color;
    btn.title = color;
    btn.ariaLabel = `选择颜色 ${color}`;
    btn.addEventListener('click', () => {
      uiState.editingColor = color;
      renderColorSwatches(account);
      updateEditPreview(account);
    });
    el.colorSwatches.appendChild(btn);
  }
}

function openEditModal(account) {
  uiState.editingAccountId = account.id;
  uiState.editingColor = account.color || ACCOUNT_COLORS[0];
  el.editAlias.value = account.alias || '';
  el.editNote.value = account.note || '';
  renderColorSwatches(account);
  updateEditPreview(account);
  el.editModal.classList.remove('hidden');
  el.editAlias.focus();
}

function closeEditModal() {
  uiState.editingAccountId = null;
  el.editModal.classList.add('hidden');
}

async function handleSaveEdit(event) {
  event.preventDefault();
  const accountId = uiState.editingAccountId;
  if (!accountId || uiState.busy) return;
  uiState.busy = true;
  try {
    const res = await sendMessage(MSG.UPDATE_ACCOUNT_META, {
      accountId,
      alias: el.editAlias.value,
      note: el.editNote.value,
      color: uiState.editingColor,
    });
    uiState.data = res.state;
    closeEditModal();
    showToast('已更新账号信息', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  } finally {
    uiState.busy = false;
    renderAll();
  }
}

async function handleUpdateSetting(partial) {
  try {
    const res = await sendMessage(MSG.UPDATE_SETTINGS, partial);
    uiState.data = res.state;
    renderSettings();
    showToast('设置已保存', 'success');
  } catch (err) {
    showToast(err.message, 'error');
    renderSettings();
  }
}

async function handleExportBackup() {
  try {
    const res = await sendMessage(MSG.EXPORT_DATA);
    const json = JSON.stringify(res.backup, null, 2);
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const datePart = new Date().toISOString().slice(0, 10);
    a.href = url;
    a.download = `railway-accounts-backup-${datePart}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    showToast('备份已导出', 'success');
  } catch (err) {
    showToast(err.message, 'error');
  }
}

async function handleImportFile(event) {
  const file = event.target.files?.[0];
  event.target.value = '';
  if (!file) return;

  try {
    const text = await file.text();
    const payload = JSON.parse(text);
    const res = await sendMessage(MSG.IMPORT_DATA, payload);
    uiState.data = res.state;
    renderAll();
    const { importedCount, updatedCount, skippedCount } = res.result;
    showToast(
      `导入完成：新增 ${importedCount}，更新 ${updatedCount}${skippedCount ? `，跳过 ${skippedCount}` : ''}`,
      'success'
    );
  } catch (err) {
    showToast(`导入失败：${err.message}`, 'error');
  }
}

function bindEvents() {
  el.btnRefresh.addEventListener('click', () => refreshState());
  el.btnOpenRailway.addEventListener('click', () => handleOpenRailway());
  el.btnOpenSettings.addEventListener('click', () => {
    uiState.confirmingClearSession = false;
    renderSettings();
    el.settingsPanel.classList.remove('hidden');
  });
  el.btnCloseSettings.addEventListener('click', () => {
    el.settingsPanel.classList.add('hidden');
  });

  el.btnAddAccount.addEventListener('click', handlePrepareNewAccount);
  el.searchInput.addEventListener('input', (e) => {
    uiState.searchQuery = e.target.value;
    renderAccountsList();
  });

  el.btnGuardSaveSwitch.addEventListener('click', handleGuardSaveAndSwitch);
  el.btnGuardForceSwitch.addEventListener('click', () => {
    if (uiState.pendingSwitchTargetId) {
      executeSwitchAccount(uiState.pendingSwitchTargetId);
    }
  });
  el.btnGuardCancel.addEventListener('click', () => {
    uiState.pendingSwitchTargetId = null;
    renderSwitchGuard();
  });

  el.btnCloseEdit.addEventListener('click', closeEditModal);
  el.btnCancelEdit.addEventListener('click', closeEditModal);
  el.editModal.addEventListener('click', (event) => {
    if (event.target === el.editModal) closeEditModal();
  });
  el.editAlias.addEventListener('input', () => {
    const account = uiState.data?.accounts.find((a) => a.id === uiState.editingAccountId);
    if (account) updateEditPreview(account);
  });
  el.editForm.addEventListener('submit', handleSaveEdit);

  el.settingRedirect.addEventListener('change', (e) => {
    handleUpdateSetting({ redirectToDashboardOnSwitch: e.target.checked });
  });
  el.settingAutosync.addEventListener('change', (e) => {
    handleUpdateSetting({ autoSyncBeforeSwitch: e.target.checked });
  });
  el.settingLocalstorage.addEventListener('change', (e) => {
    handleUpdateSetting({ syncLocalStorage: e.target.checked });
  });

  el.btnExport.addEventListener('click', handleExportBackup);
  el.btnImport.addEventListener('click', () => el.importFileInput.click());
  el.importFileInput.addEventListener('change', handleImportFile);
}

bindEvents();
renderSessionCard();
refreshState({ silent: true });
