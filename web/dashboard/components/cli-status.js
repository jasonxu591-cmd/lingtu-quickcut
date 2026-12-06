const button = document.querySelector('#cli-status');
const details = button.querySelector('.cli-status-details');
const guide = document.querySelector('#cli-guide');
const labels = {
  checking: '检测中',
  missing: '未安装',
  upgrade_required: '需升级',
  unavailable: '无法检测',
  signed_out: '未登录',
  unverified: '授权待验证',
  signed_in: '已连接',
};
let lastCheck = 0;

function showStatus({ state, nickname, workspace, accountId }) {
  const needsSetup = state === 'missing' || state === 'upgrade_required';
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
  if (needsSetup) {
    const hint = document.createElement('span');
    hint.className = 'cli-status-guide-link';
    hint.textContent = '安装指引';
    details.append(hint);
    button.setAttribute('aria-haspopup', 'dialog');
  } else {
    button.removeAttribute('aria-haspopup');
  }
  button.dataset.state = state;
  const description = [labels[state], nickname, workspace && `工作区 ${workspace}`, account].filter(Boolean);
  button.title = ['灵途 CLI', ...description, needsSetup ? '查看安装指引' : '刷新状态'].join(' · ');
  button.setAttribute('aria-label', button.title);
}

async function refreshStatus() {
  if (button.getAttribute('aria-busy') === 'true') return;
  button.setAttribute('aria-busy', 'true');
  lastCheck = Date.now();
  try {
    const response = await fetch('/api/cli-status');
    if (!response.ok) throw new Error('无法检测 CLI');
    showStatus(await response.json());
  } catch {
    showStatus({ state: 'unavailable' });
  } finally {
    button.removeAttribute('aria-busy');
  }
}

button.addEventListener('click', () => {
  if (button.getAttribute('aria-haspopup') === 'dialog') guide.showModal();
  else void refreshStatus();
});
guide.querySelector('[data-recheck]').addEventListener('click', () => {
  guide.close();
  void refreshStatus();
});
window.addEventListener('focus', () => {
  if (Date.now() - lastCheck >= 15_000) void refreshStatus();
});
void refreshStatus();
