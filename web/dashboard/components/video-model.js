const tiers = { economy: '费用优先', balanced: '均衡', quality: '效果优先' };
const inputs = { text: '文字', image: '图片', video: '视频', audio: '音频' };
const price = item => (item.variable ? '约 ' : '') + item.credits +
  (item.maxCredits > item.credits ? '–' + item.maxCredits : '') + ' 算力/' + item.unit;
const qualities = { auto: '自动', low: '低', medium: '中', high: '高', xhigh: '超高', max: '最高' };
const label = item => item.quality ? item.name + ' · ' + (qualities[item.quality] ?? item.quality) : item.name;

export function setupModels(showToast) {
  for (const root of document.querySelectorAll('.header-model')) setupModel(root, showToast);
}

function setupModel(root, showToast) {
  const kind = root.dataset.kind;
  const image = kind === 'image';
  const title = image ? '图片' : '视频';
  const resolution = image ? '1K' : '720P';
  const trigger = root.querySelector('.dropdown-trigger');
  const menu = root.querySelector('.dropdown-menu');
  const details = root.querySelector('.model-help').popoverTargetElement;
  const list = menu.querySelector('.model-options');
  const tabs = menu.querySelectorAll('[data-tier]');
  let current;
  let options = [];
  let tier = 'economy';
  let failure = '';
  let autoUnavailable = false;
  let manualUnavailable = false;
  let busy = false;
  let request = 0;

  function renderList() {
    for (const button of tabs) button.setAttribute('aria-pressed', String(button.dataset.tier === tier));
    list.replaceChildren();
    for (const item of options.filter(item => image || item.tier === tier)) {
      const button = document.createElement('button');
      button.type = 'button';
      button.setAttribute('aria-pressed', String(current?.id === item.id));
      const name = document.createElement('span');
      name.textContent = label(item);
      const cost = document.createElement('small');
      cost.textContent = item.auto ? '首次询价后锁定模型' : price(item);
      button.append(name, cost);
      button.addEventListener('click', () => {
        menu.hidePopover();
        trigger.focus();
        if (current?.id !== item.id) void update(item.id);
      });
      list.append(button);
    }
    if (!image && !failure && (autoUnavailable || manualUnavailable)) {
      const notice = document.createElement('p');
      notice.textContent = autoUnavailable ? '智能路由暂不可用，请检查创作授权和工作区。' : '灵途创作的手动模型目录读取失败或缺少显示名称。';
      list.append(notice);
    }
    if (!list.childElementCount) list.textContent = failure || (busy ? '正在读取模型…' : '暂无支持 ' + resolution + ' 的模型');
  }

  function render() {
    const item = options.find(option => option.id === current?.id);
    const summary = current ? (image ? label(current) : tiers[current.tier] + ' · ' + current.name)
      : failure ? '读取失败' : '选择模型';
    const compact = current?.auto ? tiers[current.tier] + ' · Auto' : current ? label(current).replace('（固定价） · 自动', '（固定价）') : summary;
    trigger.querySelector('span').textContent = failure ? '读取失败' : current && !item ? '已不可用' : compact;
    trigger.title = failure || summary + '（' + resolution + '）';
    trigger.setAttribute('aria-label', '默认' + title + '模型，' + trigger.title);
    const lines = [summary + ' · ' + resolution];
    if (item?.auto) {
      lines.push('按档位、素材、画幅、固定时长和声音要求选择模型。首次核价后锁定，后续镜头沿用同一模型。');
    } else if (item) {
      lines.push(price(item) + (item.reference ? '，参考视频 ' + item.reference + ' 算力/秒' : ''));
      if (item.min && item.max) lines.push('时长 ' + item.min + '–' + item.max + ' 秒');
      const supported = item.inputs?.map(key => inputs[key]).filter(Boolean);
      if (supported?.length) lines.push('支持输入 ' + supported.join('、'));
      const ratios = item.ratios?.filter(ratio => ratio.includes(':'));
      if (ratios?.length) lines.push('画幅 ' + ratios.join('、'));
    } else {
      lines.push(failure || (current ? '当前模型已不可用，请手动选择。' : '请选择模型。'));
    }
    lines.push(item?.auto ? '按实际请求预估整条算力，超出上限时停止。' : image ? '每张算力以画幅、画质和会员档位为准。' : '显示标准算力，实际扣费以时长、参考素材和会员档位为准。',
      '仅用于新任务生成' + title + '，已有任务和纯剪辑不受影响。');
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
      const response = await fetch('/api/' + kind + '-model' + (id ? '?id=' + id : ''), { method: id ? 'PUT' : 'GET', cache: 'no-store' });
      const data = await response.json();
      if (version !== request) return;
      if (!response.ok) throw new Error(data.error);
      current = data.current;
      options = data.options;
      autoUnavailable = data.autoUnavailable;
      manualUnavailable = data.manualUnavailable;
      failure = '';
      tier = current?.tier ?? 'economy';
    } catch {
      if (version !== request) return;
      if (id) showToast('切换失败，请刷新后核对' + title + '模型');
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
        const active = list.querySelector('[aria-pressed="true"]') ?? menu.querySelector('button');
        active?.focus({ preventScroll: true });
        active?.scrollIntoView({ block: 'nearest' });
        if (failure) void update();
      }
    });
    window.addEventListener('resize', () => {
      if (panel.matches(':popover-open')) position(panel);
    });
  }
  root.parentElement.addEventListener('beforetoggle', event => {
    if (event.newState === 'open') void update();
  });
}
