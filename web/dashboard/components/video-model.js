const tiers = { economy: '费用优先', balanced: '均衡', quality: '效果优先' };
const inputs = { text: '文字', image: '图片', video: '视频', audio: '音频' };
const price = item => (item.variable ? '约 ' : '') + item.credits + ' 算力/' + item.unit;

export function setupVideoModel(showToast) {
  const root = document.querySelector('.header-model');
  const trigger = root.querySelector('.dropdown-trigger');
  const menu = root.querySelector('#model-menu');
  const details = root.querySelector('#model-details');
  const list = menu.querySelector('.model-options');
  const tabs = menu.querySelectorAll('[data-tier]');
  let current;
  let options = [];
  let tier = 'economy';
  let failure = '';
  let busy = false;
  let request = 0;

  function renderList() {
    for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.tier === tier));
    list.replaceChildren();
    for (const item of options.filter(item => item.tier === tier)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(current?.id === item.id));
      const name = document.createElement('span');
      name.textContent = item.name;
      const cost = document.createElement('small');
      cost.textContent = price(item);
      button.append(name, cost);
      button.addEventListener('click', () => {
        menu.hidePopover();
        trigger.focus();
        if (current?.id !== item.id) void update(item.id);
      });
      list.append(button);
    }
    if (!list.childElementCount) list.textContent = failure || (busy ? '正在读取模型…' : '暂无支持 720P 的模型');
  }

  function render() {
    const item = options.find(option => option.id === current?.id);
    const summary = current ? tiers[current.tier] + ' · ' + current.name : failure ? '读取失败' : '选择视频模型';
    trigger.querySelector('span').textContent = summary;
    trigger.title = failure || summary + '（720P）';
    trigger.setAttribute('aria-label', '视频模型，' + trigger.title);
    const lines = [summary + ' · 720P'];
    if (item) {
      lines.push(price(item) + (item.reference ? '，参考视频 ' + item.reference + ' 算力/秒' : ''));
      if (item.min && item.max) lines.push('时长 ' + item.min + '–' + item.max + ' 秒');
      const supported = item.inputs?.map(key => inputs[key]).filter(Boolean);
      if (supported?.length) lines.push('支持输入 ' + supported.join('、'));
      const ratios = item.ratios?.filter(ratio => ratio.includes(':'));
      if (ratios?.length) lines.push('画幅 ' + ratios.join('、'));
    } else {
      lines.push(failure || (current ? '当前模型已不可用，请手动选择。' : '请选择模型。'));
    }
    lines.push('显示标准算力，实际扣费以时长、参考素材和会员档位为准。', '仅用于新任务生成视频，已有任务和纯剪辑不受影响。');
    details.textContent = lines.join('\n');
    renderList();
  }

  async function update(id) {
    if (busy && !id) return;
    const version = ++request;
    busy = true;
    if (id || !trigger.title) trigger.disabled = true;
    if (id) trigger.querySelector('span').textContent = '切换中…';
    try {
      const response = await fetch('/api/video-model' + (id ? '?id=' + id : ''), { method: id ? 'PUT' : 'GET', cache: 'no-store' });
      const data = await response.json();
      if (version !== request) return;
      if (!response.ok) throw new Error(data.error);
      current = data.current;
      options = data.options;
      failure = '';
      tier = current?.tier ?? 'economy';
    } catch {
      if (version !== request) return;
      if (id) showToast('切换失败，请刷新后核对视频模型');
      else {
        failure = '无法读取模型，请检查 CLI 版本和授权';
        options = [];
      }
    } finally {
      if (version === request) {
        busy = false;
        trigger.disabled = false;
        render();
      }
    }
  }

  for (const tab of tabs) tab.addEventListener('click', () => {
    tier = tab.dataset.tier;
    renderList();
  });
  function position(panel) {
    const anchor = root.getBoundingClientRect();
    panel.style.left = Math.max(10, Math.min(anchor.right, innerWidth - 10) - Math.min(370, innerWidth - 20)) + 'px';
    panel.style.top = anchor.bottom + 6 + 'px';
    panel.style.maxHeight = Math.max(0, innerHeight - anchor.bottom - 16) + 'px';
  }
  for (const panel of [menu, details]) {
    panel.addEventListener('beforetoggle', event => {
      if (event.newState === 'open') position(panel);
    });
    panel.addEventListener('toggle', () => {
      if (!panel.matches(':popover-open')) return;
      if (panel === menu) {
        tier = current?.tier ?? 'economy';
        renderList();
        menu.querySelector('[aria-pressed="true"]').focus({ preventScroll: true });
        if (failure) void update();
      }
    });
    window.addEventListener('resize', () => {
      if (panel.matches(':popover-open')) position(panel);
    });
  }
  function refresh() {
    if (!document.hidden && !root.querySelector(':popover-open')) void update();
  }
  window.addEventListener('focus', refresh);
  setInterval(refresh, 30000);
  void update();
}
