const link = document.querySelector('#cli-status');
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
  missing: '未安装',
  upgrade_required: '需升级',
  unavailable: '无法检测',
  signed_out: '未登录',
  unverified: '授权待验证',
  signed_in: '已连接',
};
const products = {
  create: '灵途创作',
  lingtuai: '灵途 AI',
  audio: '声音大师',
  link2: '灵途 AI 导航',
  paijian: '灵途拍剪',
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
let lastCheck = 0;
let authorizationsLoaded = false;

function showStatus({ state, nickname, workspace, accountId }) {
  const account = accountId ? `账号 ${accountId}` : '';
  const label = document.createElement('span');
  label.className = 'cli-status-label';
  label.textContent = nickname || workspace || account || labels[state];
  details.replaceChildren(label);
  if (nickname && workspace) {
    const separator = document.createElement('span');
    separator.setAttribute('aria-hidden', 'true');
    separator.textContent = '·';
    const name = document.createElement('span');
    name.className = 'cli-status-workspace';
    name.textContent = workspace;
    details.append(separator, name);
  }
  link.dataset.state = state;
  const description = [labels[state], nickname, workspace && `工作区 ${workspace}`, account].filter(Boolean);
  link.title = ['灵途 CLI 授权信息', ...description].join(' · ');
  link.setAttribute('aria-label', link.title);
}

async function refreshStatus() {
  if (link.getAttribute('aria-busy') === 'true') return;
  link.setAttribute('aria-busy', 'true');
  lastCheck = Date.now();
  try {
    const response = await fetch('/api/cli-status');
    if (!response.ok) throw new Error('无法检测 CLI');
    showStatus(await response.json());
  } catch {
    showStatus({ state: 'unavailable' });
  } finally {
    link.removeAttribute('aria-busy');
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

export async function refreshAuthorizations() {
  if (reload.disabled) return;
  reload.disabled = true;
  reloadLabel.textContent = '读取中';
  list.setAttribute('aria-busy', 'true');
  error.hidden = true;
  void refreshStatus();
  try {
    const response = await fetch('/api/cli-authorizations', { cache: 'no-store' });
    if (!response.ok) throw new Error('无法读取授权信息');
    const { state, products } = await response.json();
    if (state === 'unavailable') throw new Error('无法读取授权信息');
    rows.replaceChildren(...products.map(productRow));
    setup.hidden = state !== 'missing' && state !== 'upgrade_required';
    if (!setup.hidden) {
      setup.querySelector('p').textContent = state === 'missing' ? '灵途 CLI 未安装' : '灵途 CLI 需要升级';
    }
    authorizationsLoaded = true;
  } catch {
    error.textContent = authorizationsLoaded
      ? '暂时无法更新授权信息，当前显示上次读取的结果。'
      : '暂时无法读取授权信息，请刷新重试。';
    error.hidden = false;
    if (!authorizationsLoaded) rows.rows[0].cells[0].textContent = '授权信息暂不可用';
  } finally {
    reload.disabled = false;
    reloadLabel.textContent = '刷新状态';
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
  if (Date.now() - lastCheck < 15_000) return;
  if (page.hidden) void refreshStatus();
  else void refreshAuthorizations();
});
void refreshStatus();
