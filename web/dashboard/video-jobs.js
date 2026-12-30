const endpoint = '/api/video-jobs';
const states = {
  available: '可接单', offered: '定向邀请', working: '制作中', revision: '待修改',
  submitted: '待验收', accepted: '验收通过', cancelled: '已取消', declined: '已拒绝',
};
const notices = {
  apply: '先申请成为灵途创作人，再领取视频任务。',
  pending: '创作人申请审核中，审核通过后即可接单。',
  rejected: '创作人申请未通过，请更新申请资料。',
  signed_out: '请先登录灵途代做，再领取视频任务。',
  unavailable: '暂时无法读取视频任务，稍后自动重试。',
};
const available = job => ['available', 'offered'].includes(job.state);
const active = job => ['working', 'revision'].includes(job.state);
const sections = {
  hall: ['任务广场', available, '暂无可接的视频任务'],
  mine: ['已接单', active, '暂无制作中的任务'],
  delivery: ['待交付', job => active(job) && (job.ready || job.state === 'revision'), '暂无待交付或待修改的作品'],
  history: ['已交付', job => Boolean(job.no) || ['submitted', 'accepted'].includes(job.state), '暂无交付记录'],
};

async function request(body) {
  const response = await fetch(endpoint, body ? {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  } : { cache: 'no-store' });
  const data = await response.json().catch(() => null);
  if (!response.ok || !data || data.error) throw new Error(data?.error || notices.unavailable);
  return data;
}

export function createVideoJobs({ element, showToast, taskStates, confirmAction }) {
  const page = document.querySelector('#video-jobs-view');
  const tabs = page.querySelector('#job-tabs');
  const search = page.querySelector('#job-search');
  const list = page.querySelector('#job-list');
  const message = page.querySelector('#job-message');
  const alert = page.querySelector('#job-alert');
  const dialog = page.querySelector('#job-detail');
  const title = dialog.querySelector('h2');
  const detail = dialog.querySelector('.confirm-dialog-body');
  const footer = dialog.querySelector('footer');
  let data;
  let busy = false;
  let serial = 0;
  let tab = 'hall';
  let lastRefresh = 0;

  function button(label, handler, className = '') {
    const node = element('button', label, 'open-project ' + className);
    node.type = 'button';
    node.addEventListener('click', handler);
    return node;
  }

  function section(label, content) {
    const block = element('div');
    block.append(element('h3', label), typeof content === 'string' ? element('p', content) : content);
    return block;
  }

  function setTab(value) {
    if (value === tab) return;
    const url = new URL(location.href);
    if (value === 'hall') url.searchParams.delete('tab');
    else url.searchParams.set('tab', value);
    history.pushState(null, '', url);
    tab = value;
    search.value = '';
    render();
  }

  const filters = new Map();
  for (const key of Object.keys(sections)) {
    const control = element('button', sections[key][0]);
    control.type = 'button';
    control.onclick = () => setTab(key);
    tabs.append(control);
    filters.set(key, control);
  }

  function head(job) {
    const row = element('div', '', 'job-head');
    const badge = element('span', states[job.state] || job.state, 'job-badge');
    badge.dataset.state = job.state;
    row.append(badge);
    row.append(element('span', '任务 ' + job.id.slice(0, 8)));
    if (job.no) row.append(element('span', '#' + job.no + (job.workVersion ? ' · V' + job.workVersion : '')));
    if (job.reward) row.append(element('strong', job.reward));
    return row;
  }

  function meta(job) {
    const row = element('div', '', 'job-meta');
    for (const text of [job.market, job.platform, job.language, job.duration, job.ratio]) {
      if (text) row.append(element('span', text));
    }
    return row;
  }

  function line(job) {
    const row = element('div', '', 'job-line');
    if (job.deadline) row.append(element('span', '截止 ' + job.deadline));
    if (job.assets?.length) row.append(element('span', job.assets.length + ' 份素材'));
    if (active(job)) {
      row.append(element('span', !job.archive ? '未导入' : !job.instruction ? '待同步' : taskStates[job.taskState]?.label || '已导入'));
    }
    return row;
  }

  function card(job) {
    const article = element('article', '', 'job-card');
    article.append(head(job), element('h2', job.title), meta(job));
    if (job.feedback && job.state === 'revision') article.append(element('p', '修改意见 · ' + job.feedback, 'job-feedback'));
    else if (job.description) article.append(element('p', job.description));
    const controls = element('div', '', 'job-actions');
    if (available(job)) {
      controls.append(button('查看并接单', () => showDetail(job), 'job-primary'));
    } else {
      controls.append(button('查看详情', () => showDetail(job)));
      if (job.archive) {
        const task = element('a', '剪辑任务');
        const status = taskStates[job.taskState]?.filter || 'editing';
        task.href = '/tasks?' + new URLSearchParams({ project: job.archive, status });
        controls.append(task);
      }
      if (active(job) && job.instruction && job.ready) {
        controls.append(button('预览交付', () => perform(job, 'preview'), 'job-primary'));
      }
    }
    article.append(line(job), controls);
    return article;
  }

  function render() {
    const jobs = data?.state === 'enabled' ? data.jobs : [];
    const enabled = data?.state === 'enabled';
    search.hidden = !enabled || (!search.value && jobs.filter(sections[tab][1]).length <= 8);
    search.disabled = !enabled || busy;
    tabs.hidden = Boolean(data && !enabled);
    list.setAttribute('aria-busy', String(busy));
    for (const [key, control] of filters) {
      const [name, matches] = sections[key];
      const count = jobs.filter(matches).length;
      control.textContent = name;
      if (count) control.append(element('span', count, 'filter-count'));
      control.setAttribute('aria-pressed', String(key === tab));
      control.disabled = !enabled || busy;
    }
    const query = search.value.trim().toLocaleLowerCase();
    const rows = jobs.filter(sections[tab][1]).filter(job => !query ||
      [job.title, job.id, job.market, job.platform, job.no && '#' + job.no].some(value => value && String(value).toLocaleLowerCase().includes(query)));
    list.replaceChildren(...rows.map(card));
    if (busy) list.querySelectorAll('button').forEach(node => { node.disabled = true; });
    message.hidden = rows.length > 0;
    if (message.hidden) return;
    if (enabled) message.textContent = query ? '没有符合搜索条件的任务' : sections[tab][2];
    else if (!data) message.textContent = '正在读取视频任务…';
    else {
      const state = data.state;
      const block = element('div', notices[state] || notices.unavailable);
      if (state === 'signed_out') {
        const link = element('a', '查看授权信息');
        link.href = '/authorizations';
        block.append(link);
      } else if (state === 'apply' || state === 'rejected') {
        const link = element('a', state === 'apply' ? '申请成为创作人' : '修改申请');
        link.href = 'https://create.ailingtu.cn/covers/hall';
        link.target = '_blank';
        link.rel = 'noopener noreferrer';
        block.append(link);
      }
      message.replaceChildren(block);
    }
  }

  function openDialog(label) {
    title.textContent = label;
    dialog.showModal();
    detail.scrollTop = 0;
  }

  function showDetail(job) {
    detail.replaceChildren(head(job), meta(job), line(job));
    if (job.feedback) detail.append(section('商家修改意见', job.feedback));
    if (job.description) detail.append(section('制作要求', job.description));
    if (job.assets?.length) {
      const assets = element('ul');
      for (const asset of job.assets) {
        const size = asset.size ? ' · ' + (asset.size / 1024 / 1024).toFixed(1) + ' MB' : '';
        assets.append(element('li', asset.name + size));
      }
      detail.append(section('任务素材', assets));
    }
    if (job.archive) detail.append(section('本地归档', job.archive));
    detail.append(section('任务编号', job.id), section('创作人 ID', String(data.accountId)));
    footer.replaceChildren();
    if (job.state === 'offered') {
      footer.append(button('拒绝邀请', async () => {
        if (await confirmAction({ title: '拒绝邀请', message: '确认拒绝「' + job.title + '」的派单邀请？', confirmLabel: '拒绝邀请' })) {
          dialog.close();
          await perform(job, 'decline');
        }
      }));
    }
    if (available(job)) {
      footer.append(button('确认接单并导入', () => {
        dialog.close();
        void perform(job, 'accept');
      }, 'confirm-dialog-primary'));
    } else if (active(job) && !job.instruction) {
      footer.append(button(job.archive ? '同步任务' : '导入素材', () => {
        dialog.close();
        void perform(job, 'import');
      }));
    } else if (active(job)) {
      footer.append(button(job.state === 'revision' ? '复制改稿指令' : '复制制作指令', () => copy(job.instruction)));
    }
    openDialog(job.title);
  }

  async function copy(text) {
    const current = serial;
    try {
      await navigator.clipboard.writeText(text);
      if (current !== serial) return;
      if (dialog.open) dialog.close();
      showToast('已复制指令，请粘贴到 Agent 对话框');
    } catch {
      if (current !== serial) return;
      const prompt = element('textarea');
      prompt.readOnly = true;
      prompt.rows = 8;
      prompt.value = text;
      prompt.setAttribute('aria-label', 'Agent 指令');
      detail.replaceChildren(element('p', '请手动复制以下指令。'), prompt);
      footer.replaceChildren(button('关闭', () => dialog.close()));
      if (!dialog.open) openDialog('复制 Agent 指令');
      prompt.focus();
      prompt.select();
    }
  }

  function showPreview(job, result) {
    const video = result.preview?.[0];
    if (!video?.file || !video.project || !result.instruction || result.preview.length !== 1) throw new Error('无法核对交付资料，请重新导入或刷新');
    const media = element('div', '', 'job-media');
    const player = document.createElement('video');
    player.controls = true;
    player.playsInline = true;
    player.preload = 'metadata';
    player.src = '/api/delivery-video?' + new URLSearchParams({ project: video.project, file: video.file, revision: video.revision });
    const cover = document.createElement('img');
    cover.alt = '交付封面';
    cover.src = '/api/project-cover?' + new URLSearchParams({ project: video.project, video: video.file, file: video.cover, revision: video.coverRevision });
    const warning = element('span');
    warning.setAttribute('role', 'alert');
    const failed = () => { warning.textContent = '成片或封面未能加载，请检查本地交付文件，确认无误再复制指令。'; };
    player.addEventListener('error', failed);
    cover.addEventListener('error', failed);
    media.append(player, cover, warning);
    detail.replaceChildren(head(job), ...(job.feedback ? [section('商家修改意见', job.feedback)] : []), media, section('交付文件', video.file), section(video.platform, video.copy),
      element('p', '请核对成片、封面和文案。粘贴指令给 Agent 即授权查重并提交给商家。'));
    footer.replaceChildren(button('确认并复制交付指令', () => copy(result.instruction), 'confirm-dialog-primary'));
    openDialog('交付预览 · ' + job.title);
  }

  async function load() {
    if (busy) return;
    const current = ++serial;
    delete alert.dataset.stale;
    alert.hidden = true;
    data = null;
    busy = true;
    render();
    try {
      const result = await request();
      if (result.state === 'enabled' && !Array.isArray(result.jobs)) throw new Error(notices.unavailable);
      if (current === serial) data = result;
    } catch {
      if (current === serial) data = { state: 'unavailable' };
    } finally {
      if (current === serial) {
        busy = false;
        lastRefresh = Date.now();
        render();
      }
    }
  }

  async function perform(job, op) {
    if (busy || page.hidden || !data?.jobs?.includes(job)) return;
    const current = ++serial;
    delete alert.dataset.stale;
    const accountId = data.accountId;
    const post = async (op, { id, version }) => {
      const value = await request({ op, id, accountId, version });
      if (value.job?.id !== id) throw new Error('任务回执不匹配，请刷新核对');
      return value;
    };
    busy = true;
    render();
    alert.hidden = false;
    alert.textContent = { accept: '正在接单…', import: '正在导入任务素材…', decline: '正在拒绝邀请…', preview: '正在核对成片和发布资料…' }[op];
    let accepted;
    try {
      let result = await post(op, job);
      if (current !== serial) return;
      if (op === 'accept') {
        accepted = result.job;
        alert.textContent = '已接单，正在导入任务素材…';
        result = await post('import', accepted);
        if (current !== serial) return;
      }
      data.jobs = data.jobs.map(item => item.id === job.id ? result.job : item);
      alert.hidden = true;
      if (op === 'preview') showPreview(result.job, result);
      else if (op === 'decline') showToast('已拒绝邀请');
      else {
        if (accepted) setTab('mine');
        showToast('已导入剪辑任务');
      }
    } catch (error) {
      if (current !== serial) return;
      if (accepted) {
        data.jobs = data.jobs.map(item => item.id === job.id ? accepted : item);
        setTab('mine');
      } else if (op === 'accept' || op === 'decline') {
        data.jobs = data.jobs.filter(item => item.id !== job.id);
      }
      alert.hidden = false;
      const reason = error instanceof TypeError ? '连接中断，请刷新核对任务状态。' : error.message;
      alert.textContent = (accepted ? '已接单，素材未导入。' : '') + (reason || '操作未完成，请刷新核对任务状态。');
    } finally {
      if (current === serial) {
        busy = false;
        render();
      }
    }
  }

  dialog.addEventListener('close', () => {
    detail.querySelector('video')?.pause();
    detail.replaceChildren();
    footer.replaceChildren();
  });
  let checking = false;
  async function checkJobs() {
    if (page.hidden || document.hidden || dialog.open || busy || checking || Date.now() - lastRefresh < 15000) return;
    const current = serial;
    checking = true;
    try {
      const result = await request();
      if (current !== serial || dialog.open || page.hidden || document.hidden) return;
      if (result.state === 'enabled' && !Array.isArray(result.jobs)) throw new Error();
      if (JSON.stringify(result) !== JSON.stringify(data)) {
        data = result;
        render();
      }
      if (alert.dataset.stale) {
        delete alert.dataset.stale;
        alert.hidden = true;
      }
    } catch {
      if (current === serial && data?.state === 'enabled' && alert.hidden) {
        alert.dataset.stale = 'true';
        alert.textContent = '任务状态暂未更新，稍后自动重试。';
        alert.hidden = false;
      }
    } finally {
      checking = false;
      if (current === serial) lastRefresh = Date.now();
    }
  }
  setInterval(checkJobs, 60000);
  window.addEventListener('focus', checkJobs);
  window.addEventListener('quickcut-account-change', ({ detail: { connected } }) => {
    serial++;
    if (dialog.open) {
      document.querySelector('#confirm-dialog[open]')?.close('cancel');
      dialog.close();
    }
    search.value = '';
    busy = false;
    alert.hidden = true;
    alert.textContent = '';
    if (connected) void load();
    else {
      data = { state: 'signed_out' };
      render();
    }
  });
  search.addEventListener('input', render);
  return {
    setVisible(visible) {
      page.hidden = !visible;
      if (dialog.open) dialog.close();
      if (!visible) {
        serial++;
        data = null;
        busy = false;
        search.value = '';
        list.replaceChildren();
        return;
      }
      const key = new URLSearchParams(location.search).get('tab');
      tab = Object.hasOwn(sections, key) ? key : 'hall';
      if (!busy) void load();
    },
  };
}

// 工作台和 Agent 按相同的版本与成片时间判断导出状态。
function editTask(project, version, title) {
  const { exportProgress } = project;
  let state = project.state;
  if (state === 'exporting' && exportProgress?.version && exportProgress.version !== version?.id) {
    state = exportProgress.retry ? 'interrupted' : 'ready';
  }
  if (['editing', 'exporting', 'paused', 'interrupted'].includes(state)) {
    return { project, version, title, state };
  }
  const files = project.delivery?.files ?? [];
  const grouped = project.versions.length > 1 || version?.id.startsWith('latest/');
  const fileTimes = project.delivery?.fileTimes ?? {};
  const currentVersion = version?.id === 'latest' || version?.id.startsWith('latest/');
  const matching = files.filter(file => (!grouped || file.startsWith(`${version.id}/`)) &&
    (!currentVersion || (fileTimes[file] ?? 0) >= (version.updatedAt ?? 0)));
  const current = matching.filter(file => file.startsWith('latest/'));
  const exportedFile = (current.length ? current : matching)
    .reduce((newest, file) => (fileTimes[file] ?? 0) > (fileTimes[newest] ?? -1) ? file : newest, undefined);
  return { project, version, title, exportedFile, state: exportedFile ? 'exported' : state };
}

export function editTaskEntries(projects) {
  return projects.filter(project => !project.editTaskDeleted).flatMap(project => {
    if (project.versions.length < 2) {
      return [editTask(project, project.versions[0], project.title)];
    }
    return project.versions.map(version => editTask(
      project,
      version,
      version.label.replace(/^\d{2}[-_ ]+/, '') || version.label,
    ));
  });
}
