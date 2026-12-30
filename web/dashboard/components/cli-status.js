const link = document.querySelector('#cli-status');
const menu = document.querySelector('#account-menu');
function positionMenu() {
  const { right, bottom } = link.getBoundingClientRect();
  menu.style.right = Math.max(8, document.documentElement.clientWidth - right) + 'px';
  menu.style.top = bottom + 6 + 'px';
}
menu.addEventListener('beforetoggle', event => {
  if (event.newState === 'open') positionMenu();
});
menu.addEventListener('click', event => {
  if (event.target.closest('a')) menu.hidePopover();
});
document.addEventListener('focusin', event => {
  if (menu.matches(':popover-open') && event.target !== link && !menu.contains(event.target)) menu.hidePopover();
});
window.addEventListener('resize', () => {
  if (menu.matches(':popover-open')) positionMenu();
});

const details = link.querySelector('.cli-status-details');
const guide = document.querySelector('#cli-guide');
const page = document.querySelector('#authorization-view');
const reload = page.querySelector('#authorization-refresh');
const reloadLabel = reload.querySelector('span');
const setup = page.querySelector('#authorization-setup');
const error = page.querySelector('#authorization-error');
const list = page.querySelector('.authorization-list');
const rows = list.querySelector('tbody');
const labels = {
  checking: '检测中',
  switching: '账号',
  missing: '未安装',
  upgrade_required: '需升级',
  unavailable: '无法检测',
  signed_out: '未登录',
  unverified: '授权待验证',
  signed_in: '已连接',
};
const products = {
  create: '灵途代做',
  paijian: '灵途拍剪',
  lingtuai: '灵途 AI',
  audio: '声音大师',
  link2: '灵途 AI 导航',
};
const authorizationLabels = {
  authorized: '已授权',
  unauthorized: '未授权',
  expired: '需重新授权',
  unavailable: '暂无法确认',
};
const balanceLabels = {
  workspace_required: '请选择工作区',
  permission_required: '未开通余额查询',
};
const statusKey = 'quickcut.cli-status.v1';
const statusLifetime = 60 * 60 * 1000;
let nextCheck = 0;
let statusTimer;
let revision;
let activeAccount;
let connectedAccount;
let accountGeneration = 0;
let statusRequest = 0;
const placeholder = rows.firstElementChild.cloneNode(true);
let checkingLocal = false;
let authorizationsLoaded = false;

function scheduleStatus(time) {
  nextCheck = time;
  clearTimeout(statusTimer);
  statusTimer = setTimeout(() => {
    if (!document.hidden) void refreshStatus();
  }, Math.max(0, time - Date.now()));
}

function trackAccount(current, id, connected) {
  const changed = connectedAccount !== undefined && (
    connected !== connectedAccount ||
    current !== revision || (id && activeAccount && id !== activeAccount)
  );
  revision = current;
  activeAccount = id;
  connectedAccount = connected;
  if (!changed) return;
  accountGeneration++;
  authorizationsLoaded = false;
  rows.replaceChildren(placeholder.cloneNode(true));
  content.replaceChildren();
  setup.hidden = error.hidden = reload.hidden = creatorReload.hidden = true;
  reload.disabled = creatorReload.disabled = false;
  void refreshAuthorizations({ linked: true });
  if (connected) void refreshCreatorLevel({ linked: true });
  else {
    content.removeAttribute('aria-busy');
    renderLevel({ state: 'signed_out' });
  }
  window.dispatchEvent(new CustomEvent('quickcut-account-change', { detail: { connected } }));
}

function restoreStatus() {
  try {
    const saved = JSON.parse(localStorage.getItem(statusKey));
    if (!saved || !Number.isSafeInteger(saved.checkedAt) || saved.checkedAt > Date.now()
        || ![saved.nickname, saved.workspace, saved.accountId].every(value => typeof value === 'string')) return false;
    trackAccount(saved.revision, saved.accountId, true);
    showStatus({ ...saved, state: 'signed_in' });
    scheduleStatus(saved.checkedAt + statusLifetime);
    return true;
  } catch {
    return false;
  }
}

function updateStatus({ state, nickname = '', workspace = '', accountId = '', revision: current }) {
  trackAccount(current, accountId, state === 'signed_in');
  showStatus({ state, nickname, workspace, accountId });
  const checkedAt = Date.now();
  const connected = state === 'signed_in';
  scheduleStatus(checkedAt + (connected ? statusLifetime : 60_000));
  try {
    if (connected) localStorage.setItem(statusKey, JSON.stringify({ checkedAt, nickname, workspace, accountId, revision }));
    else localStorage.removeItem(statusKey);
  } catch {
    // Storage may be disabled. The current page still keeps its refresh timer.
  }
}

function showStatus({ state, nickname, workspace, accountId }) {
  const account = accountId ? `账号 ${accountId}` : '';
  const label = document.createElement('span');
  label.className = 'cli-status-label';
  label.textContent = nickname || workspace || account || labels[state];
  details.replaceChildren(label);
  link.querySelector('.cli-initial').textContent = nickname ? Array.from(nickname)[0].toUpperCase() : '';
  link.dataset.state = state;
  const description = [labels[state], nickname, workspace && `工作区 ${workspace}`, account].filter(Boolean);
  link.title = ['账号菜单', ...description].join(' · ');
  link.setAttribute('aria-label', link.title);
}

async function checkLocalStatus() {
  if (checkingLocal) return;
  if (Date.now() >= nextCheck) return refreshStatus();
  checkingLocal = true;
  const previous = revision;
  try {
    const response = await fetch('/api/cli-status/local', { cache: 'no-store' });
    if (!response.ok) return;
    const local = await response.json();
    if (previous !== revision) return;
    if (local.state === 'configured' && local.revision !== revision) {
      trackAccount(local.revision, undefined, true);
      showStatus({ state: 'switching' });
      void refreshStatus(true);
    } else if (['signed_out', 'missing', 'upgrade_required'].includes(local.state)
        && local.state !== link.dataset.state) {
      cancelStatusRequest();
      updateStatus({ state: local.state });
    }
  } catch {
    // A failed local probe leaves the scheduled full refresh intact.
  } finally {
    checkingLocal = false;
  }
}

function cancelStatusRequest() {
  statusRequest++;
  link.removeAttribute('aria-busy');
}

async function refreshStatus(accountChanged = false) {
  if (!accountChanged && link.hasAttribute('aria-busy')) return;
  const request = ++statusRequest;
  link.setAttribute('aria-busy', 'true');
  try {
    const response = await fetch('/api/cli-status', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法检测 CLI');
    const status = await response.json();
    if (!Object.hasOwn(labels, status.state) || status.state === 'unavailable') throw new Error('无法检测 CLI');
    if (request === statusRequest) updateStatus(status);
  } catch {
    if (request !== statusRequest) return;
    if (!accountChanged && link.dataset.state === 'signed_in') scheduleStatus(Date.now() + 60_000);
    else updateStatus({ state: 'unavailable' });
  } finally {
    if (request === statusRequest) link.removeAttribute('aria-busy');
  }
}

function makeElement(tag, text, className) {
  const element = document.createElement(tag);
  element.textContent = text;
  if (className) element.className = className;
  return element;
}

function formatAmount(value) {
  const [whole, fraction] = value.split('.');
  const grouped = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return fraction === undefined ? grouped : `${grouped}.${fraction}`;
}

function productRow(product) {
  const row = document.createElement('tr');
  const name = makeElement('th', products[product.system]);
  name.scope = 'row';
  row.append(name);

  const state = makeElement('span', authorizationLabels[product.state], 'authorization-state');
  state.dataset.state = product.state;
  row.insertCell().append(state);

  const account = row.insertCell();
  account.textContent = product.account || (product.workspace ? '' : '—');
  if (product.workspace) account.append(makeElement('div', product.workspace, 'authorization-secondary'));

  const balance = row.insertCell();
  if (product.state !== 'authorized') {
    balance.textContent = '—';
    return row;
  }
  if (product.available === undefined) {
    balance.append(makeElement('span', balanceLabels[product.balanceState] ?? '暂不可查', 'authorization-secondary'));
  } else {
    balance.append(makeElement('span', `${formatAmount(product.available)} ${product.unit}`, 'authorization-amount'));
    if (product.frozen !== undefined) {
      balance.append(makeElement('div', `冻结 ${formatAmount(product.frozen)} ${product.unit}`, 'authorization-secondary'));
    }
  }
  if (product.sharedAvailable !== undefined) {
    balance.append(makeElement('div', `共享算力 ${formatAmount(product.sharedAvailable)}`, 'authorization-secondary'));
  } else if (product.sharedState === 'permission_required') {
    balance.append(makeElement('div', '共享算力未授权', 'authorization-secondary'));
  }
  return row;
}

export async function refreshAuthorizations({ linked = false } = {}) {
  const generation = accountGeneration;
  if (reload.disabled) return;
  reload.disabled = true;
  reloadLabel.textContent = '读取中';
  list.setAttribute('aria-busy', 'true');
  error.hidden = true;
  if (!linked) void refreshStatus();
  try {
    const response = await fetch('/api/cli-authorizations', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取授权信息');
    const { state, products } = await response.json();
    if (generation !== accountGeneration) return;
    if (state === 'unavailable') throw new Error('无法读取授权信息');
    rows.replaceChildren(...products.map(productRow));
    setup.hidden = state !== 'missing' && state !== 'upgrade_required';
    if (!setup.hidden) {
      setup.querySelector('p').textContent = state === 'missing' ? '灵途 CLI 未安装' : '灵途 CLI 需要升级';
    }
    reload.hidden = true;
    authorizationsLoaded = true;
  } catch {
    if (generation !== accountGeneration) return;
    error.textContent = authorizationsLoaded
      ? '暂时无法更新授权信息，当前显示上次读取的结果。'
      : '暂时无法读取授权信息，请刷新重试。';
    reload.hidden = false;
    error.hidden = false;
    if (!authorizationsLoaded) rows.rows[0].cells[0].textContent = '授权信息暂不可用';
  } finally {
    if (generation !== accountGeneration) return;
    reload.disabled = false;
    reloadLabel.textContent = '重试';
    list.setAttribute('aria-busy', 'false');
  }
}

reload.addEventListener('click', refreshAuthorizations);
setup.querySelector('button').addEventListener('click', () => guide.showModal());
guide.querySelector('[data-recheck]').addEventListener('click', () => {
  guide.close();
  void refreshAuthorizations();
});
window.addEventListener('focus', () => {
  if (!creatorPage.hidden && !creatorReload.disabled) void refreshCreatorLevel();
  else if (!page.hidden && !reload.disabled) void refreshAuthorizations();
  else void checkLocalStatus();
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) void checkLocalStatus();
});
window.addEventListener('storage', event => {
  if (event.key !== statusKey) return;
  cancelStatusRequest();
  if (!restoreStatus()) void checkLocalStatus();
});
if (restoreStatus()) {
  void checkLocalStatus();
} else {
  showStatus({ state: 'checking' });
  void refreshStatus();
}

const creatorPage = document.querySelector('#creator-view');
const creatorReload = creatorPage.querySelector('#creator-refresh');
const content = creatorPage.querySelector('#creator-content');
const notices = {
  apply: '成为灵途创作人后，即可查看等级和权益。',
  pending: '创作人申请审核中，审核通过后即可查看等级。',
  rejected: '创作人申请未通过，请前往灵途代做任务广场查看申请入口。',
  signed_out: '请先在授权信息中确认灵途代做账号已登录。',
  missing: '请先通过「授权信息」中的安装指引安装灵途 CLI。',
  upgrade_required: '请升级灵途 CLI 后再查看创作等级。',
  unavailable: '暂时无法读取创作等级，请刷新重试。',
};

// 图文工作流的等级说明。实际额度取自账号，视频接单规则独立。
const levels = [
  { name: '新锐', limit: 4, yuan: '1.00', milestone: 0, symbol: '✦', color: '#138361' },
  { name: '资深', limit: 8, yuan: '1.125', milestone: 30, symbol: 'ϟ', color: '#3873bf' },
  { name: '精英', limit: null, yuan: '1.25', milestone: 150, symbol: '★', color: '#b56a0b' },
  { name: '大师', limit: null, yuan: '1.375', milestone: 400, symbol: '♛', color: '#8245bd' },
  { name: '钻石', limit: null, yuan: '1.50', milestone: 1000, symbol: '◆', color: '#304494' },
];

function medal(level) {
  const badge = makeElement('span', level.symbol, 'level-medal');
  badge.style.setProperty('--metal', level.color);
  badge.setAttribute('aria-hidden', 'true');
  return badge;
}

function renderLevel({ state, tier, acceptedCount, submissionLimit, productLimit }) {
  const current = levels[tier - 1];
  creatorReload.hidden = state !== 'unavailable' && Boolean(notices[state] || current);
  creatorReload.querySelector('span').textContent = '重试';
  if (state !== 'enabled' || !current) {
    content.replaceChildren(makeElement('p', notices[state] ?? notices.unavailable, 'authorization-notice'));
    return;
  }
  const amount = value => value === null ? '不限' : value === undefined ? '—' : value + ' 张';
  const profile = makeElement('section', '', 'level-profile');
  const title = makeElement('h2', current.name + '创作人');
  title.append(makeElement('span', 'Lv.' + tier));
  profile.append(medal(current), makeElement('div', '灵途认证创作人'), title);
  const stats = makeElement('dl', '');
  for (const [label, value] of [
    ['图文单次投稿', amount(submissionLimit)],
    ['每产品保留', amount(productLimit)],
    ['图文预计收益', '¥' + current.yuan + ' / 篇'],
  ]) {
    const item = makeElement('div', '');
    item.append(makeElement('dt', label), makeElement('dd', value));
    stats.append(item);
  }
  profile.append(stats);
  const next = levels[tier];
  if (acceptedCount !== undefined) {
    profile.append(makeElement('strong', '累计验收 ' + acceptedCount + (next ? ' / ' + next.milestone : '') + ' 篇'));
    if (next) {
      const progress = document.createElement('progress');
      progress.max = next.milestone;
      progress.value = Math.min(acceptedCount, next.milestone);
      progress.setAttribute('aria-label', '下一等级晋级进度');
      const remaining = next.milestone - acceptedCount;
      profile.append(progress, makeElement('div', remaining > 0
        ? `再验收 ${remaining} 篇可升至「${next.name}」`
        : `已达到「${next.name}」晋级标准，下次验收将自动升级`));
    }
  }
  const benefits = makeElement('section', '', 'authorization-list');
  const table = document.createElement('table');
  const heading = table.createTHead().insertRow();
  for (const name of ['等级', '每产品保留', '预计收益 / 篇', '晋级条件']) {
    heading.append(makeElement('th', name));
  }
  const body = table.createTBody();
  for (const level of levels) {
    const row = body.insertRow();
    if (level === current) row.setAttribute('aria-current', 'true');
    const name = makeElement('th', level.name);
    name.prepend(medal(level));
    row.append(name);
    row.insertCell().textContent = amount(level.limit);
    row.insertCell().textContent = '¥' + level.yuan;
    row.insertCell().textContent = level.milestone ? level.milestone + ' 篇' : '审核通过';
  }
  benefits.append(makeElement('h2', '图文等级权益'), table,
    makeElement('p', '按验收通过的图文估算，实际收益以接单约定为准。以上额度和收益仅适用于图文。'));
  content.replaceChildren(profile, benefits);
}

export async function refreshCreatorLevel({ linked = false } = {}) {
  const generation = accountGeneration;
  if (creatorReload.disabled) return;
  creatorReload.disabled = true;
  content.setAttribute('aria-busy', 'true');
  if (!content.children.length) content.replaceChildren(makeElement('p', '正在读取创作等级…', 'authorization-notice'));
  if (!linked) void refreshStatus();
  try {
    const response = await fetch('/api/creator-level', { cache: 'no-store' });
    if (!response.ok) throw new Error();
    const level = await response.json();
    if (generation === accountGeneration) renderLevel(level);
  } catch {
    if (generation !== accountGeneration) return;
    renderLevel({ state: 'unavailable' });
  } finally {
    if (generation !== accountGeneration) return;
    content.removeAttribute('aria-busy');
    creatorReload.disabled = false;
  }
}
creatorReload.addEventListener('click', refreshCreatorLevel);
