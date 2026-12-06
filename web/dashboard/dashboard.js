import { createDropdown } from './components/dropdown.js';
import './components/cli-status.js';
import { confirmAction } from './components/confirm-dialog.js';

const taskStates = {
  editing: { label: '剪辑中', filter: 'editing' },
  paused: { label: '已暂停', filter: 'attention' },
  interrupted: { label: '意外中断', filter: 'attention' },
  exported: { label: '已导出', filter: 'exported' },
};
const filterLabels = {
  all: '全部', editing: taskStates.editing.label, attention: '需关注', exported: taskStates.exported.label,
};
const views = Array.from(document.querySelectorAll('.view-nav a'));
const templateView = document.querySelector('#template-view');
const templateList = document.querySelector('#templates');
const templateStatus = document.querySelector('#template-status');
const templatePreview = document.querySelector('#template-preview');
const templatePreviewTitle = document.querySelector('#template-preview-title');
const templatePreviewFrame = document.querySelector('#template-preview-frame');
const archiveView = document.querySelector('#archive-view');
const filters = document.querySelector('#filters');
const deliverySummary = document.querySelector('#delivery-summary');
const archiveDateFilter = document.querySelector('#archive-date-filter');
const batchActions = document.querySelector('#archive-batch');
const batchToggle = document.querySelector('#archive-batch-toggle');
const batchSelectAll = document.querySelector('#archive-batch-select-all');
const batchRemove = document.querySelector('#archive-batch-remove');
const search = document.querySelector('#search');
const projectList = document.querySelector('#projects');
const toast = document.querySelector('#toast');
const empty = document.querySelector('#empty');
const refreshButton = document.querySelector('#refresh');
const preview = document.querySelector('#delivery-preview');
const previewTitle = document.querySelector('#delivery-preview-title');
const previewFiles = document.querySelector('#delivery-preview-files');
const previewStatus = document.querySelector('#delivery-preview-status');
const video = document.querySelector('#delivery-video');
const videoError = document.querySelector('#delivery-video-error');
const format = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
});
const projectDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai',
});
const buttons = new Map();
const opening = new Map();
const managing = new Set();
const deletingTemplates = new Set();
const archiveControls = {
  edit: { date: '', selected: new Set(), selecting: false, removing: false },
  delivery: { date: '', selected: new Set(), selecting: false, removing: false },
};
let projects = [];
let filter = 'all';
let listedDates;
let previewSelection;
let view = 'edit';
let refreshing = false;
let refreshingTemplates;
let connected = false;
let projectEvents;
let toastTimeout;

function showToast(message) {
  clearTimeout(toastTimeout);
  toast.textContent = message;
  toastTimeout = setTimeout(() => { toast.textContent = ''; }, 2500);
}

templatePreview.addEventListener('close', () => {
  if (!templatePreview.open) templatePreviewFrame.removeAttribute('src');
});

templatePreview.addEventListener('click', event => {
  if (event.target !== templatePreview) return;
  const { left, top, right, bottom } = templatePreview.getBoundingClientRect();
  if (event.clientX < left || event.clientX > right || event.clientY < top || event.clientY > bottom) {
    templatePreview.close();
  }
});

function showViewFromLocation() {
  const path = location.pathname.replace(/\/$/, '');
  const current = views.find(link => link.pathname === path) ?? views[0];
  if (current.dataset.view !== view) {
    archiveDateFilter.querySelector(':popover-open')?.hidePopover();
    if (templatePreview.open) templatePreview.close();
    if (preview.open) preview.close();
  }
  view = current.dataset.view;
  const isTemplateView = view === 'templates';
  templateView.hidden = !isTemplateView;
  archiveView.hidden = isTemplateView;
  document.title = `灵途快剪 · ${current.textContent}`;
  for (const link of views) {
    if (link === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  updateRefreshButton();
  if (isTemplateView) {
    projectEvents?.close();
    projectEvents = undefined;
    projectList.querySelector('[popover]:popover-open')?.hidePopover();
    void refreshTemplates();
    return;
  }
  archiveView.setAttribute('aria-label', current.textContent);
  render();
  connectProjectEvents();
}

for (const link of views) {
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.pathname === link.pathname) return;
    history.pushState(null, '', link.pathname);
    showViewFromLocation();
  });
}

for (const [state, label] of Object.entries(filterLabels)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.setAttribute('aria-pressed', String(state === filter));
  button.addEventListener('click', () => {
    filter = state;
    render();
  });
  buttons.set(state, button);
  filters.append(button);
}

function element(tag, text, className) {
  const node = document.createElement(tag);
  node.textContent = text;
  if (className) node.className = className;
  return node;
}

function templateCard(template) {
  const card = element('li', '', 'template-card');
  if (template.thumbnail) {
    const image = element('img', '', 'template-thumbnail');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.src = template.thumbnail;
    card.append(image);
  }
  const details = element('div', '', 'template-details');
  const actions = element('div', '', 'template-actions');
  details.append(element('h2', template.name, 'name'), element('p', template.description));
  if (template.preview) {
    const preview = element('button', '查看预览', 'template-link');
    preview.type = 'button';
    preview.setAttribute('aria-label', `查看「${template.name}」预览`);
    preview.setAttribute('aria-haspopup', 'dialog');
    preview.addEventListener('click', () => {
      templatePreviewTitle.textContent = template.name;
      templatePreviewFrame.title = `${template.name}样式预览`;
      templatePreviewFrame.src = template.preview;
      templatePreview.showModal();
    });
    actions.append(preview);
  }
  const remove = element('button', '删除', 'open-project template-delete');
  remove.type = 'button';
  remove.dataset.deleteTemplate = template.id;
  remove.disabled = deletingTemplates.has(template.id);
  remove.setAttribute('aria-label', `删除「${template.name}」模板`);
  remove.setAttribute('aria-haspopup', 'dialog');
  remove.addEventListener('click', () => deleteTemplate(template, remove, card));
  actions.append(remove);
  details.append(actions);
  card.append(details);
  return card;
}

async function deleteTemplate(template, button, card) {
  if (deletingTemplates.has(template.id)) return;
  const confirmed = await confirmAction({
    title: '删除模板',
    message: `「${template.name}」的模板目录将移到废纸篓。`,
    confirmLabel: '确认删除',
  });
  if (!confirmed) return;
  deletingTemplates.add(template.id);
  button.disabled = true;
  try {
    const response = await fetch(`/api/templates/${encodeURIComponent(template.id)}/trash`, { method: 'POST' });
    if (!response.ok) throw new Error((await response.json()).error);
    card.remove();
    showToast(`已将「${template.name}」模板移到废纸篓`);
    await refreshingTemplates;
    await refreshTemplates();
  } catch (error) {
    showToast(error.message);
  } finally {
    deletingTemplates.delete(template.id);
    for (const control of templateList.querySelectorAll('[data-delete-template]')) {
      if (control.dataset.deleteTemplate === template.id) control.disabled = false;
    }
  }
}

function updateRefreshButton() {
  refreshButton.disabled = view === 'templates' ? Boolean(refreshingTemplates) : refreshing;
}

function refreshTemplates() {
  refreshingTemplates ??= loadTemplates().finally(() => {
    refreshingTemplates = undefined;
    updateRefreshButton();
  });
  updateRefreshButton();
  return refreshingTemplates;
}

async function loadTemplates() {
  try {
    const response = await fetch('/api/templates');
    if (!response.ok) throw new Error('无法读取模板库');
    const { templates } = await response.json();
    templateList.replaceChildren(...templates.map(templateCard));
    templateStatus.hidden = templates.length > 0;
    templateStatus.textContent = '暂无剪辑模板。可将自己的模板添加到项目根目录的 templates 文件夹。';
  } catch {
    templateStatus.textContent = '无法读取模板库，请刷新重试';
    templateStatus.hidden = false;
  }
}

function showThumbnail(container, project, { version, file } = {}) {
  const params = new URLSearchParams({
    project: project.id,
    section: file ? 'delivery' : 'edit',
    revision: file ? project.delivery.updatedAt : project.thumbnailRevision,
  });
  if (version !== undefined) params.set('version', version);
  if (file) params.set('file', file);
  const image = document.createElement('img');
  image.alt = container.tagName === 'BUTTON' ? ''
    : `${project.title}${version ? ` · ${version.split('/').at(-1)}` : ''}的画面预览`;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.addEventListener('error', () => image.replaceWith(element('span', '暂无预览图')));
  image.addEventListener('load', () => {
    if (Math.abs(image.naturalWidth - image.naturalHeight * 3 / 4) <= 1) return;
    const backdrop = element('img', '', 'thumbnail-backdrop');
    backdrop.alt = '';
    backdrop.src = image.src;
    image.before(backdrop);
  }, { once: true });
  image.src = `/api/thumbnail?${params}`;
  container.replaceChildren(image);
}

function editTask(project, version, title) {
  if (project.state === 'editing' || project.state === 'paused' || project.state === 'interrupted') {
    return { project, version, title, state: project.state };
  }
  const files = project.delivery?.files ?? [];
  const grouped = project.versions.length > 1 || version?.id.startsWith('latest/');
  const matching = grouped ? files.filter(file => file.startsWith(`${version.id}/`)) : files;
  const current = matching.filter(file => file.startsWith('latest/'));
  const fileTimes = project.delivery?.fileTimes ?? {};
  const exportedFile = (current.length ? current : matching)
    .reduce((newest, file) => (fileTimes[file] ?? 0) > (fileTimes[newest] ?? -1) ? file : newest, undefined);
  return { project, version, title, exportedFile, state: exportedFile ? 'exported' : project.state };
}

function render() {
  const controls = archiveControls[view];
  if (!controls) return;
  const delivery = view === 'delivery';
  filters.hidden = delivery;
  deliverySummary.hidden = !delivery;
  archiveView.classList.toggle('delivery-view', delivery);
  const editTasks = projects.filter(project => !project.editTaskDeleted).flatMap(project => {
    if (project.versions.length < 2) {
      return [editTask(project, project.versions[0], project.title)];
    }
    return project.versions.map(version => editTask(
      project,
      version,
      version.label.replace(/^\d{2}[-_ ]+/, '') || version.label,
    ));
  });
  const counts = new Map();
  for (const { state } of editTasks) {
    const category = taskStates[state]?.filter;
    if (category) counts.set(category, (counts.get(category) ?? 0) + 1);
  }
  for (const [state, button] of buttons) {
    const count = state === 'all' ? editTasks.length : counts.get(state) ?? 0;
    button.textContent = filterLabels[state];
    if (count || state === 'all') button.append(element('span', count, 'filter-count'));
    button.setAttribute('aria-pressed', String(state === filter));
  }

  const query = normalizeSearch(search.value);
  const available = delivery ? deliveryEntries() : editTasks;
  updateArchiveDateFilter(available, controls);
  const { date, selected } = controls;
  const days = Number(date);
  const today = days ? projectDay.format() : '';
  let from = date;
  if (days) {
    const start = new Date(`${today}T00:00:00Z`);
    start.setUTCDate(start.getUTCDate() - days + 1);
    from = start.toISOString().slice(0, 10);
  }
  const visible = available.filter(({ project, version, title, file, state }) =>
    (delivery || filter === 'all' || taskStates[state]?.filter === filter) &&
    (!date || (days ? project.date >= from && project.date <= today : project.date === date)) &&
    [project.id, project.title, title, version?.label, file].some(value => value && normalizeSearch(value).includes(query)));
  const visibleIds = new Set(visible.map(selectionKey));
  for (const id of selected) {
    if (!visibleIds.has(id)) selected.delete(id);
  }
  if (delivery) {
    const projectCount = new Set(visible.map(({ project }) => project.id)).size;
    deliverySummary.replaceChildren(
      element('strong', projectCount), ' 个项目 · ', element('strong', visible.length), ' 条成片',
    );
  }

  const focused = document.activeElement;
  const cards = visible.map(delivery ? deliveryCard : editCard);
  projectList.replaceChildren(...cards);
  updateBatchControls();
  if (focused?.dataset.project) {
    Array.from(projectList.querySelectorAll('[data-project]'))
      .find(control => control.dataset.action === focused.dataset.action &&
        control.dataset.project === focused.dataset.project && control.dataset.version === focused.dataset.version)
      ?.focus({ preventScroll: true });
  }
  empty.hidden = visible.length > 0;
  empty.textContent = available.length ? (delivery ? '没有符合筛选条件的成片' : '没有符合筛选条件的项目')
    : delivery ? '暂无成片' : '暂无剪辑任务';
  if (preview.open) renderDeliveryPreview();
}

function normalizeSearch(value) {
  return value.replace(/\s+/g, '').toLocaleLowerCase();
}

function formatDuration(duration) {
  if (!Number.isFinite(duration) || duration <= 0) return '';
  const seconds = Math.max(1, Math.round(duration));
  const minutes = Math.floor(seconds / 60);
  return minutes ? `${minutes} 分 ${seconds % 60} 秒` : `${seconds} 秒`;
}

async function showDeliveryDuration(node, project, file) {
  const params = new URLSearchParams({ project: project.id, file });
  try {
    const response = await fetch(`/api/delivery-duration?${params}`);
    if (response.ok) {
      const { duration } = await response.json();
      if (Number.isFinite(duration) && duration > 0) {
        node.textContent = `成片${Math.max(1, Math.round(duration))} 秒`;
        return;
      }
    }
  } catch {
    // The file or local dashboard may be temporarily unavailable.
  }
  node.textContent = '成片时长未知';
}

function editCard(entry) {
  const { project, version, title, state, exportedFile } = entry;
  const grouped = project.versions.length > 1;
  const card = element('li', '', 'project-card');
  const thumbnail = element('div', '', 'project-thumbnail');
  const name = element('h2', title, 'name');
  name.title = title;
  const status = element('div', '', exportedFile ? 'meta project-export-meta' : 'project-status');
  const time = element('time', format.format(project.updatedAt));
  time.dateTime = new Date(project.updatedAt).toISOString();
  time.title = `更新于 ${time.textContent}`;
  const stateLabel = taskStates[state]?.label;
  const stateBadge = stateLabel && element('span', stateLabel, `project-state ${state}`);
  const details = element('div', '', 'project-details');
  details.append(name);
  if (exportedFile) {
    const duration = element('span', '正在读取成片时长');
    details.append(stateBadge);
    status.append(duration, ' · ');
    void showDeliveryDuration(duration, project, exportedFile);
  } else {
    if (stateBadge) status.append(stateBadge);
    const length = formatDuration(version?.expectedDuration);
    status.append(element('span', length ? `预期时长 ${length}` : '预期时长待定', 'meta'));
  }
  status.append(time);
  details.append(status);
  if (grouped) {
    const parent = element('span', project.title, 'meta project-parent');
    parent.title = project.title;
    details.append(parent);
  }
  if (project.stage && !(project.state === 'ready' && project.stage === '工程已就绪')) {
    const stage = element('p', project.stage, 'project-stage');
    stage.title = project.stage;
    details.append(stage);
  }

  showThumbnail(thumbnail, project, { version: version?.id });
  card.append(thumbnail, details);
  if (archiveControls.edit.selecting) {
    const label = element('label', '', 'project-select');
    label.append(selectionCheckbox(entry, archiveControls.edit));
    card.append(label);
    return card;
  }
  if (version) {
    const open = actionButton(project, 'open', '', false, () => openProject(project, version.id, title));
    open.className = 'project-open';
    open.dataset.version = version.id;
    const label = opening.get(project.id) === version.id ? '正在打开' : '打开工程';
    open.setAttribute('aria-label', `${label} · ${title}`);
    open.setAttribute('aria-disabled', String(opening.has(project.id) || managing.has(project.id)));
    card.append(open);
  }
  card.append(editTaskActions(project, version, title));
  return card;
}

function editTaskActions(project, version, title) {
  const root = element('div', '', 'project-more');
  const copy = actionButton(project, 'copy-location', '', false, async () => {
    const location = [
      `剪辑任务：${title}`,
      version ? `工程目录：${version.path}` : `归档目录：${project.archivePath}`,
      '',
      '修改要求：',
    ].join('\n');
    try {
      await navigator.clipboard.writeText(location);
      showToast('已复制任务定位，可粘贴给 Agent');
    } catch {
      showToast('复制失败，请检查浏览器的剪贴板权限后重试');
    }
  });
  copy.className = 'project-card-action';
  copy.title = '复制任务定位给 Agent';
  copy.setAttribute('aria-label', `复制「${title}」的任务定位`);
  if (version) copy.dataset.version = version.id;
  appendActionIcon(copy, 'M8 8h11a2 2 0 0 1 2 2v11a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V10a2 2 0 0 1 2-2ZM3 16a2 2 0 0 1-2-2V3a2 2 0 0 1 2-2h11a2 2 0 0 1 2 2v2');

  const trigger = element('button', '⋯', 'project-card-action project-more-trigger');
  trigger.type = 'button';
  trigger.title = '更多操作';
  trigger.setAttribute('aria-label', `${title}的更多操作`);
  trigger.dataset.project = project.id;
  trigger.dataset.action = 'more';
  if (version) trigger.dataset.version = version.id;

  const menu = element('div', '', 'project-more-menu');
  menu.popover = 'auto';
  trigger.popoverTargetElement = menu;
  const disabled = managing.has(project.id);
  if (project.hasEditDirectory) {
    menu.append(actionButton(project, 'folder', '打开目录', disabled, () => {
      menu.hidePopover();
      manageDirectory(project, 'edit', 'folder', version ? { version: version.id } : undefined);
    }));
  }
  menu.append(actionButton(project, 'delete-task', project.versions.length > 1 ? '删除项目任务' : '删除任务', disabled, () => {
    menu.hidePopover();
    removeEditTask(project);
  }));
  menu.addEventListener('beforetoggle', event => {
    if (event.newState === 'closed' && menu.contains(document.activeElement)) {
      trigger.focus({ preventScroll: true });
    }
  });
  root.append(copy, trigger, menu);
  return root;
}

function deliveryEntries() {
  return projects.filter(project => project.delivery?.count > 0)
    .sort((a, b) => b.delivery.updatedAt - a.delivery.updatedAt)
    .flatMap(project => project.delivery.files.map(file => ({
      project,
      file,
      title: deliveryTitle(file),
    })));
}

function deliveryTitle(file) {
  const name = file.split('/').at(-1);
  return name.replace(/\.[^.]+$/, '') || name;
}

function selectionKey({ project, file }) {
  return file === undefined ? project.id : JSON.stringify([project.id, file]);
}

function selectionCheckbox(entry, controls) {
  const { project, version, file, title } = entry;
  const key = selectionKey(entry);
  const checkbox = element('input', '', 'archive-checkbox');
  checkbox.type = 'checkbox';
  checkbox.setAttribute('aria-label', `选择「${title}」`);
  checkbox.dataset.project = project.id;
  checkbox.dataset.selectionKey = key;
  checkbox.dataset.action = 'select';
  if (file !== undefined || version) checkbox.dataset.version = file ?? version.id;
  checkbox.checked = controls.selected.has(key);
  checkbox.disabled = controls.removing || !canManageProject(project);
  checkbox.addEventListener('change', () => {
    if (checkbox.checked) controls.selected.add(key);
    else controls.selected.delete(key);
    for (const item of projectList.querySelectorAll('.archive-checkbox')) {
      if (item.dataset.selectionKey === key) item.checked = checkbox.checked;
    }
    updateBatchControls();
  });
  return checkbox;
}

function deliveryCard(entry) {
  const { project, file, title } = entry;
  const card = element('li', '', 'delivery-card');
  const cover = element('div', '', 'delivery-cover');
  if (archiveControls.delivery.selecting) {
    const label = element('label', '', 'delivery-select');
    const thumbnail = element('div', '', 'project-thumbnail');
    showThumbnail(thumbnail, project, { file });
    label.append(thumbnail, selectionCheckbox(entry, archiveControls.delivery));
    cover.append(label);
  } else {
    const thumbnail = element('button', '', 'project-thumbnail play-delivery');
    thumbnail.type = 'button';
    thumbnail.setAttribute('aria-label', `预览成片 · ${title}`);
    thumbnail.dataset.project = project.id;
    thumbnail.dataset.version = file;
    thumbnail.dataset.action = 'preview';
    thumbnail.addEventListener('click', () => openDeliveryPreview(entry));
    showThumbnail(thumbnail, project, { file });
    const actions = element('div', '', 'delivery-actions');
    actions.append(
      deliveryIconButton(entry, 'folder', '打开目录', managing.has(project.id),
        'M3 17V6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 17a2 2 0 0 0 2 2h13.5a2 2 0 0 0 1.9-1.4l1.6-5.3a1 1 0 0 0-1-1.3H7a2 2 0 0 0-1.9 1.4L3 17Z'),
      deliveryIconButton(entry, 'trash', '移除成片', !canManageProject(project),
        'M3 6h18M10 11v6m4-6v6M5 6l1 14h12l1-14M9 6V3h6v3'),
    );
    cover.append(thumbnail, actions);
  }
  const date = element('time', project.date?.replaceAll('-', '.') ?? '', 'delivery-date');
  if (project.date) date.dateTime = project.date;
  card.append(cover, element('h2', title, 'name'));
  if (normalizeSearch(title) !== normalizeSearch(project.title)) {
    card.append(element('div', project.title, 'meta delivery-project'));
  }
  card.append(date);
  return card;
}

function deliveryIconButton({ project, file, title }, action, label, disabled, pathData) {
  const button = actionButton(project, action, '', disabled, () => manageDirectory(project, 'delivery', action, { file }, title));
  button.dataset.version = file;
  button.className = 'delivery-action';
  button.title = label;
  button.setAttribute('aria-label', label);
  appendActionIcon(button, pathData);
  return button;
}

function appendActionIcon(button, pathData) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', pathData);
  icon.append(path);
  button.append(icon);
}

function actionButton(project, action, label, disabled, onClick) {
  const button = element('button', label, 'open-project');
  button.type = 'button';
  button.dataset.project = project.id;
  button.dataset.action = action;
  button.disabled = disabled;
  button.addEventListener('click', onClick);
  return button;
}

function openDeliveryPreview({ project, file }) {
  previewSelection = { projectId: project.id, file };
  showPreviewStatus('');
  preview.showModal();
  renderDeliveryPreview();
}

function renderDeliveryPreview() {
  const project = projects.find(item => item.id === previewSelection.projectId);
  const files = project?.delivery?.files ?? [];
  if (!files.length) {
    preview.close();
    return;
  }
  const activeFile = files.includes(previewSelection.file) ? previewSelection.file : files[0];
  const focused = previewFiles.contains(document.activeElement) ? document.activeElement : null;
  previewFiles.hidden = files.length === 1;
  if (previewFiles.hidden) {
    previewFiles.replaceChildren();
    playDelivery(activeFile);
    if (focused) preview.querySelector('button[autofocus]').focus({ preventScroll: true });
    return;
  }
  const names = files.map(file => file.split('/').at(-1));
  const rows = files.map((file, index) => {
    const name = names[index];
    const label = names.indexOf(name) === names.lastIndexOf(name) ? name : file;
    const row = element('li', '', 'delivery-preview-file');
    const play = actionButton(project, 'play', label, false, () => playDelivery(file));
    play.classList.add('delivery-file-play');
    play.dataset.version = file;
    const remove = actionButton(project, 'trash', '移除', !canManageProject(project),
      () => manageDirectory(project, 'delivery', 'trash', { file }, label));
    remove.dataset.version = file;
    remove.setAttribute('aria-label', `移除「${label}」`);
    row.append(play, remove);
    return row;
  });
  previewFiles.replaceChildren(...rows);
  playDelivery(activeFile);
  if (focused) {
    const controls = [...previewFiles.querySelectorAll('button:enabled')];
    const next = controls.find(control => control.dataset.version === focused.dataset.version &&
      control.dataset.action === focused.dataset.action) ??
      controls.find(control => control.getAttribute('aria-pressed') === 'true');
    next?.focus({ preventScroll: true });
  }
}

function playDelivery(file) {
  previewSelection.file = file;
  previewTitle.textContent = deliveryTitle(file);
  for (const button of previewFiles.querySelectorAll('.delivery-file-play')) {
    button.setAttribute('aria-pressed', String(button.dataset.version === file));
  }
  const params = new URLSearchParams({ project: previewSelection.projectId, file });
  const source = `/api/delivery-video?${params}`;
  if (video.getAttribute('src') === source) return;
  videoError.hidden = true;
  video.src = source;
  video.play().catch(() => {});
}

function showPreviewStatus(message) {
  previewStatus.textContent = message;
  previewStatus.hidden = !message;
}

video.addEventListener('error', () => {
  if (video.hasAttribute('src')) videoError.hidden = false;
});

preview.addEventListener('close', () => {
  if (preview.open) return;
  previewSelection = undefined;
  video.pause();
  video.removeAttribute('src');
  video.load();
});

async function manageDirectory(project, section, action, target, title) {
  const trash = action === 'trash';
  if (trash) {
    const confirmed = await confirmAction({
      title: '移除成片',
      message: `「${title}」的视频文件将移到废纸篓。`,
      confirmLabel: '确认移除',
    });
    if (!confirmed) return;
    if (preview.open && previewSelection.projectId === project.id) showPreviewStatus('');
  }
  managing.add(project.id);
  render();
  try {
    await requestDirectoryAction(project, section, action, target);
    if (trash) {
      const current = projects.find(item => item.id === project.id);
      if (current?.delivery?.files.includes(target.file)) {
        const files = current.delivery.files.filter(file => file !== target.file);
        current.delivery = { ...current.delivery, files, count: files.length };
      }
      showToast(`已将「${title}」移到废纸篓`);
    }
  } catch (error) {
    if (preview.open && previewSelection.projectId === project.id) showPreviewStatus(error.message);
    else showToast(error.message);
  } finally {
    managing.delete(project.id);
    render();
  }
}

async function requestDirectoryAction(project, section, action, target) {
  const suffix = target ? `?${new URLSearchParams(target)}` : '';
  const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/${section}/${action}${suffix}`, { method: 'POST' });
  if (!response.ok) throw new Error((await response.json()).error);
}

function canManageProject(project) {
  return !managing.has(project.id) && !opening.has(project.id) && !project.busy;
}

function selectableCheckboxes() {
  return Array.from(projectList.querySelectorAll('.archive-checkbox:enabled'));
}

function updateBatchControls() {
  const { selected, selecting, removing } = archiveControls[view];
  const delivery = view === 'delivery';
  const count = selected.size;
  const selectable = selectableCheckboxes();
  const allSelected = selectable.length > 0 && selectable.every(checkbox => checkbox.checked);
  batchActions.hidden = !selecting;
  batchToggle.textContent = selecting ? '取消选择' : '批量选择';
  batchToggle.setAttribute('aria-expanded', String(selecting));
  batchToggle.disabled = removing;
  batchSelectAll.disabled = removing || !selectable.length;
  batchSelectAll.textContent = allSelected ? '取消全选' : '全选';
  batchRemove.disabled = removing || !count ||
    projectList.querySelector('.archive-checkbox:checked:disabled') !== null;
  const action = delivery ? '移除' : '删除';
  batchRemove.textContent = removing ? `正在${action}…` : `${action}所选${count ? `（${count}）` : ''}`;
}

batchToggle.addEventListener('click', () => {
  const controls = archiveControls[view];
  controls.selecting = !controls.selecting;
  controls.selected.clear();
  render();
});

batchSelectAll.addEventListener('click', () => {
  const { selected } = archiveControls[view];
  const selectable = selectableCheckboxes();
  if (selectable.every(checkbox => checkbox.checked)) {
    selected.clear();
  } else {
    for (const { dataset } of selectable) selected.add(dataset.selectionKey);
  }
  render();
});

batchRemove.addEventListener('click', async () => {
  const startView = view;
  const controls = archiveControls[startView];
  const delivery = startView === 'delivery';
  const entries = delivery ? deliveryEntries() : projects
    .filter(project => !project.editTaskDeleted)
    .map(project => ({ project, title: project.title }));
  const targets = entries.filter(entry => controls.selected.has(selectionKey(entry)));
  if (controls.removing || !targets.length || targets.some(({ project }) => !canManageProject(project))) return;
  const confirmed = await confirmAction({
    title: delivery ? '批量移除成片' : '批量删除任务',
    message: delivery ? `所选 ${targets.length} 条成片的视频文件将移到废纸篓。`
      : `将从列表删除 ${targets.length} 个项目的剪辑任务，包括同一项目下的全部视频任务。原素材、剪辑工程和成片会保留。`,
    confirmLabel: delivery ? '确认移除' : '确认删除',
  });
  if (!confirmed) return;
  if (targets.some(({ project }) => {
    const current = projects.find(item => item.id === project.id);
    return !current || !canManageProject(current);
  })) {
    showToast('所选项目状态已变化，请重新选择');
    return;
  }

  controls.removing = true;
  for (const { project } of targets) managing.add(project.id);
  render();
  const failed = [];
  for (const entry of targets) {
    const { project, file, title } = entry;
    try {
      if (delivery) await requestDirectoryAction(project, 'delivery', 'trash', { file });
      else await deleteEditTask(project);
      controls.selected.delete(selectionKey(entry));
    } catch (error) {
      failed.push({ title, message: error.message });
    }
  }
  for (const { project } of targets) managing.delete(project.id);
  controls.removing = false;
  const removed = targets.length - failed.length;
  if (failed.length) {
    const first = failed[0];
    const action = delivery ? '移除' : '删除';
    const unit = delivery ? '条成片' : '个项目的剪辑任务';
    showToast(`已${action} ${removed} ${unit}，${failed.length} 个未${action}。${first.title}：${first.message}`);
  } else {
    controls.selecting = false;
    showToast(delivery ? `已将 ${removed} 条成片移到废纸篓` : `已删除 ${removed} 个项目的剪辑任务`);
  }
  render();
  if (view === startView) (failed.length && !batchRemove.disabled ? batchRemove : batchToggle).focus();
});

async function deleteEditTask(project) {
  const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/edit/task`, { method: 'DELETE' });
  if (!response.ok) throw new Error((await response.json()).error);
  projects = projects.map(item => item.id === project.id ? { ...item, editTaskDeleted: true } : item);
}

async function removeEditTask(project) {
  const confirmed = await confirmAction({
    title: '删除任务',
    message: project.versions.length > 1
      ? `从剪辑任务列表移除「${project.title}」的全部 ${project.versions.length} 条视频，原素材、剪辑工程和成片会保留。`
      : `从剪辑任务列表删除「${project.title}」，原素材、剪辑工程和成片会保留。`,
    confirmLabel: '确认删除',
  });
  if (!confirmed) return;
  managing.add(project.id);
  render();
  try {
    await deleteEditTask(project);
    showToast(`已删除「${project.title}」的剪辑任务`);
  } catch (error) {
    showToast(error.message);
  } finally {
    managing.delete(project.id);
    render();
  }
}

async function openProject(project, version, title) {
  if (opening.has(project.id) || managing.has(project.id)) return;
  opening.set(project.id, version);
  showToast(`正在打开「${title}」…`);
  render();
  try {
    const route = `/api/projects/${encodeURIComponent(project.id)}/open`;
    const response = await fetch(version === undefined ? route : `${route}/${encodeURIComponent(version)}`, { method: 'POST' });
    if (!response.ok) throw new Error((await response.json()).error);
    showToast(`已打开「${title}」`);
  } catch (error) {
    showToast(`「${title}」打开失败，${error.message}`);
  } finally {
    opening.delete(project.id);
    render();
  }
}

function updateProjects(data) {
  if (data.error) {
    connected = false;
    empty.textContent = data.error;
    empty.hidden = false;
    return;
  }
  if (!connected || JSON.stringify(data.projects) !== JSON.stringify(projects)) {
    projects = data.projects;
    render();
  }
  connected = true;
}

function updateArchiveDateFilter(entries, controls) {
  const dates = new Set(entries.map(({ project }) => project.date).filter(Boolean));
  if (controls.date && !Number(controls.date)) dates.add(controls.date);
  const sorted = [...dates].sort().reverse();
  const signature = [view, ...sorted].join(',');
  if (signature === listedDates) return;
  listedDates = signature;
  const focused = archiveDateFilter.contains(document.activeElement);
  archiveDateFilter.querySelector(':popover-open')?.hidePopover();
  const { root, trigger } = createDropdown({
    label: '按项目日期筛选',
    options: [
      { value: '', label: '全部日期' },
      { value: '7', label: '最近 7 天' },
      { value: '30', label: '最近 30 天' },
      ...sorted.map(date => ({ value: date, label: date.replaceAll('-', '.') })),
    ],
    value: controls.date,
    onChange(value) {
      controls.date = value;
      render();
    },
  });
  archiveDateFilter.replaceChildren(root);
  if (focused) trigger.focus({ preventScroll: true });
}

function connectProjectEvents() {
  if (projectEvents) return;
  const stream = new EventSource('/api/projects/events');
  projectEvents = stream;
  stream.onmessage = event => {
    if (stream === projectEvents) updateProjects(JSON.parse(event.data));
  };
  stream.onerror = () => {
    if (stream === projectEvents) updateProjects({ error: '连接中断，正在重连…' });
  };
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  updateRefreshButton();
  try {
    const response = await fetch('/api/projects?refresh=1');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (view !== 'templates' && projectEvents?.readyState !== EventSource.OPEN) updateProjects(data);
  } catch (error) {
    showToast(error.message);
  } finally {
    refreshing = false;
    updateRefreshButton();
  }
}

search.addEventListener('input', render);
refreshButton.addEventListener('click', () => view === 'templates' ? refreshTemplates() : refresh());
window.addEventListener('popstate', showViewFromLocation);
showViewFromLocation();
