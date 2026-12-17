import { createDropdown } from './components/dropdown.js';
import { refreshAuthorizations } from './components/cli-status.js';
import { confirmAction } from './components/confirm-dialog.js';

const taskStates = {
  queued: { label: '待剪辑', filter: 'editing' },
  editing: { label: '剪辑中', filter: 'editing' },
  ready: { label: '待确认', filter: 'ready' },
  exporting: { label: '导出中', filter: 'exporting' },
  paused: { label: '已暂停', filter: 'attention' },
  interrupted: { label: '意外中断', filter: 'attention' },
  exported: { label: '已导出', filter: 'exported' },
};
const filterLabels = {
  editing: taskStates.editing.label,
  ready: taskStates.ready.label,
  exporting: taskStates.exporting.label,
  attention: '需关注',
  exported: taskStates.exported.label,
};
const views = Array.from(document.querySelectorAll('.top a[data-view]'));
const brandLink = document.querySelector('.top .brand');
const authorizationView = document.querySelector('#authorization-view');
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
const batchCopy = document.querySelector('#archive-batch-copy');
const batchSelectAll = document.querySelector('#archive-batch-select-all');
const batchRemove = document.querySelector('#archive-batch-remove');
const search = document.querySelector('#search');
const projectList = document.querySelector('#projects');
const toast = document.querySelector('#toast');
const empty = document.querySelector('#empty');
const refreshButton = document.querySelector('#refresh');
const publicationPreview = document.querySelector('#publication-preview');
const publicationPreviewTitle = document.querySelector('#publication-preview-title');
const publicationLayout = document.querySelector('#publication-layout');
const publicationCover = document.querySelector('#publication-cover');
const publicationCoverOptions = document.querySelector('#publication-cover-options');
const publicationCoverImage = document.querySelector('#publication-cover-image');
const publicationPlan = document.querySelector('#publication-plan');
const publicationPlanState = document.querySelector('#publication-plan-state');
const publicationPlanContent = document.querySelector('#publication-plan-content');
const editNotes = document.querySelector('#edit-notes');
const editNotesProject = document.querySelector('#edit-notes-project');
const editNotesContent = document.querySelector('#edit-notes-content');
const deliveryNote = document.querySelector('#delivery-note');
const deliveryNoteInput = document.querySelector('#delivery-note-input');
const deliveryNoteVideo = document.querySelector('#delivery-note-video');
const deliveryNoteError = document.querySelector('#delivery-note-error');
const deliveryNoteClose = document.querySelector('#delivery-note-close');
const deliveryNoteSave = document.querySelector('#delivery-note-save');
const preview = document.querySelector('#delivery-preview');
const previewTitle = document.querySelector('#delivery-preview-title');
const previewFiles = document.querySelector('#delivery-preview-files');
const previewStatus = document.querySelector('#delivery-preview-status');
const video = document.querySelector('#delivery-video');
const videoError = document.querySelector('#delivery-video-error');
const taskUpdatedTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit',
  hourCycle: 'h23', timeZone: 'Asia/Shanghai',
});
const templateUpdatedTime = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZone: 'Asia/Shanghai',
});
const projectDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Shanghai',
});
const buttons = new Map();
const opening = new Map();
const submittingExports = new Map();
const managing = new Set();
const deletingTemplates = new Set();
const archiveControls = {
  edit: { date: '', selected: new Set(), selecting: false, removing: false },
  delivery: { date: '', selected: new Set(), selecting: false, removing: false },
};
let projects = [];
let listedDates;
let previewSelection;
let noteSelection;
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
  const current = views.find(link => link.pathname === path)
    ?? views.find(link => link.dataset.view === 'edit');
  if (current.dataset.view !== view) {
    archiveDateFilter.querySelector(':popover-open')?.hidePopover();
    if (templatePreview.open) templatePreview.close();
    if (publicationPreview.open) publicationPreview.close();
    if (editNotes.open) editNotes.close();
    if (deliveryNote.open) deliveryNote.close();
    if (preview.open) preview.close();
  }
  view = current.dataset.view;
  const isTemplateView = view === 'templates';
  const isAuthorizationView = view === 'authorizations';
  templateView.hidden = !isTemplateView;
  archiveView.hidden = isTemplateView || isAuthorizationView;
  authorizationView.hidden = !isAuthorizationView;
  refreshButton.hidden = isAuthorizationView;
  document.title = `灵途快剪 · ${current.dataset.title ?? current.textContent}`;
  for (const link of views) {
    if (link === current) link.setAttribute('aria-current', 'page');
    else link.removeAttribute('aria-current');
  }
  updateRefreshButton();
  if (archiveView.hidden) {
    projectEvents?.close();
    projectEvents = undefined;
    projectList.querySelector('[popover]:popover-open')?.hidePopover();
    if (isAuthorizationView) void refreshAuthorizations();
    else void refreshTemplates();
    return;
  }
  archiveView.setAttribute('aria-label', current.textContent);
  render();
  connectProjectEvents();
}

for (const link of [brandLink, ...views]) {
  link.addEventListener('click', event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    if (location.pathname === link.pathname) return;
    history.pushState(null, '', link.pathname);
    showViewFromLocation();
    if (view === 'authorizations') authorizationView.querySelector('h1').focus();
  });
}

for (const [state, label] of Object.entries(filterLabels)) {
  const button = document.createElement('button');
  button.type = 'button';
  button.textContent = label;
  button.addEventListener('click', () => {
    const url = new URL(location.href);
    if (state === 'editing') url.searchParams.delete('status');
    else url.searchParams.set('status', state);
    if (url.href === location.href) return;
    history.pushState(null, '', url);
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

const cloudLink = document.querySelector('#cloud-link');
const cloudFile = document.querySelector('#cloud-file');
const cloudStatus = document.querySelector('#cloud-status');
const libraryLink = document.querySelector('#cloud-library');
let transferring = false;
async function transferTemplate(kind, body, id = '') {
  if (transferring) return;
  transferring = true;
  const push = kind === 'push';
  const upgrade = kind === 'upgrade';
  let base = '';
  const audience = { label: '向已安装旧版的人提供本次更新（含脚本和素材）', checked: true };
  async function request(confirm = '') {
    const response = await fetch('/api/templates/transfer', {
      method: 'POST', headers: { kind, id, confirm, base, audience: base && base !== "first" && audience.checked ? "installed" : "private" }, body,
    });
    if (response.ok && kind === 'export' && confirm) {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(await response.blob());
      a.download = id + '.quickcut';
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 30000);
      return;
    }
    const result = await response.json();
    if (!response.ok) throw Error(result.error);
    return result;
  }
  try {
    cloudStatus.textContent = '正在检查模板…';
    const pkg = await request();
    base = pkg.base;
    cloudStatus.textContent = '';
    if (push && !pkg.canPush) {
      cloudStatus.textContent = '云端推送需配置 LINGTU_CLI_KEY。也可使用卡片右上角的「导出模板包」直接分享。';
      return;
    }
    if (pkg.unchanged && pkg.version === pkg.localVersion) {
      showToast('内容没有变化，已是最新版本 v' + pkg.version);
      return;
    }
    const updating = push && pkg.prior && !pkg.unchanged;
    const hint = pkg.unchanged ? '云端已有相同内容，仅同步本地版本号。'
      : updating ? '新版默认不公开，旧版本与原分享链接保留。取消勾选可仅保存私有版本。'
      : upgrade ? '更新会替换本地模板并备份旧版。脚本会在套用时运行，请确认来源可信。'
      : kind === 'export'
      ? '模板包可直接发给协作者。请确认下列文件均有权分发，不含私人素材、账号或凭据。'
      : push
      ? `将推送至灵途创作（${pkg.workspace}），仅自己可见。请确认下列文件不含私人素材和账号信息。`
      : '模板中的脚本会在套用时运行，可访问本机文件。请核对来源，仅安装可信模板。';
    if (!await confirmAction({
      title: pkg.prior || upgrade ? pkg.name + ' · v' + (pkg.prior && !pkg.unchanged ? pkg.prior : pkg.localVersion) + ' → v' + pkg.version : pkg.name + ' · v' + pkg.version,
      option: updating ? audience : undefined,
      message: [hint, '', ...pkg.files, '', 'SHA-256 ' + pkg.sha].join('\n'),
      confirmLabel: pkg.unchanged ? '同步版本号' : updating ? '确认更新' : upgrade ? '信任并更新' : kind === 'export' ? '导出模板包' : push ? '确认推送' : '信任并安装',
    })) return;
    cloudStatus.textContent = kind === 'export' ? '正在导出…' : push ? '正在推送…' : '正在安装…';
    await request(pkg.sha);
    if (kind === 'export') {
      cloudStatus.textContent = '已导出 .quickcut 模板包。对方可在「剪辑模板」中点「导入模板包」。';
      return;
    }
    if (kind === 'link') cloudLink.value = '';
    await refreshingTemplates;
    await refreshTemplates();
    cloudStatus.textContent = updating || upgrade ? '「' + pkg.name + '」已更新至 v' + pkg.version : push ? `「${pkg.name}」已推送，可在灵途创作模板库中分享。` : `已安装「${pkg.name}」`;
  } catch (error) {
    cloudStatus.textContent = error.message;
  } finally {
    transferring = false;
  }
}
document.querySelector('#template-cloud').addEventListener('submit', event => {
  event.preventDefault();
  void transferTemplate('link', cloudLink.value);
});
document.querySelector('#cloud-import').addEventListener('click', () => cloudFile.click());
cloudFile.addEventListener('change', () => {
  const file = cloudFile.files[0];
  cloudFile.value = '';
  if (!file) return;
  if (file.size > 10 * 1024 * 1024 + 100) cloudStatus.textContent = '模板包不能超过 10 MB';
  else void transferTemplate('file', file);
});

function templateCard(template) {
  const card = element('li', '', 'template-card');
  card.dataset.template = template.id;
  if (template.thumbnail) {
    const image = element('img', '', 'template-thumbnail');
    image.alt = '';
    image.loading = 'lazy';
    image.decoding = 'async';
    image.src = template.thumbnail;
    card.append(image);
  }
  const details = element('div', '', 'template-details');
  const actions = element('div', '', 'delivery-actions template-actions');
  actions.setAttribute('role', 'group');
  actions.setAttribute('aria-label', '模板操作');
  details.append(element('h2', template.name, 'name'), element('p', template.description));
  if (template.preview) {
    const preview = element('button', '', 'template-preview-trigger');
    preview.type = 'button';
    preview.setAttribute('aria-label', `查看「${template.name}」预览`);
    preview.setAttribute('aria-haspopup', 'dialog');
    preview.addEventListener('click', () => {
      templatePreviewTitle.textContent = template.name;
      templatePreviewFrame.title = `${template.name}样式预览`;
      templatePreviewFrame.src = template.preview;
      templatePreview.showModal();
    });
    card.append(preview);
  }
  const push = element('button', '', 'delivery-action template-push');
  push.title = '推送到灵途创作模板库';
  push.setAttribute('aria-haspopup', 'dialog');
  appendActionIcon(push, 'M12 21V10m-4 4 4-4 4 4M5 17a5 5 0 0 1 1-10 7 7 0 0 1 13 2 4 4 0 0 1 0 8');
  push.type = 'button';
  push.setAttribute('aria-label', '推送「' + template.name + '」到灵途创作模板库');
  push.addEventListener('click', () => transferTemplate('push', undefined, template.id));
  const save = element('button', '', 'delivery-action template-export');
  save.type = 'button';
  save.title = '导出模板包';
  save.setAttribute('aria-label', '导出「' + template.name + '」模板包');
  save.setAttribute('aria-haspopup', 'dialog');
  appendActionIcon(save, 'M12 3v12m-5-5 5 5 5-5M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4');
  save.addEventListener('click', () => transferTemplate('export', undefined, template.id));
  actions.append(save, push);
  const remove = element('button', '', 'delivery-action template-delete');
  remove.title = '删除模板';
  remove.dataset.action = 'trash';
  appendActionIcon(remove, 'M3 6h18M10 11v6m4-6v6M5 6l1 14h12l1-14M9 6V3h6v3');
  remove.type = 'button';
  remove.dataset.deleteTemplate = template.id;
  remove.disabled = deletingTemplates.has(template.id);
  remove.setAttribute('aria-label', `删除「${template.name}」模板`);
  remove.setAttribute('aria-haspopup', 'dialog');
  remove.addEventListener('click', () => deleteTemplate(template, remove, card));
  actions.append(remove);
  const meta = element('div', '', 'template-meta');
  if (template.version) meta.append(element('span', `v${String(template.version).replace(/^v/i, '')}`));
  if (template.updatedAt) {
    const date = new Date(template.updatedAt);
    const time = element('time', `${template.createdOnly ? '创建于' : '更新于'} ${templateUpdatedTime.format(date)}`);
    time.dateTime = date.toISOString();
    meta.append(time);
  }
  details.append(meta);
  card.append(actions, details);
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

let checkSerial = 0;
async function checkUpdates() {
  const serial = ++checkSerial;
  try {
    const response = await fetch('/api/templates/updates', {method:'POST'});
    if (!response.ok) throw Error();
    const {results,offline} = await response.json();
    if (serial !== checkSerial) return;
    for (const card of templateList.children) {
      const id = card.dataset.template;
      const info = results.find(item=>item.id===id);
      const push = card.querySelector('.template-push');
      if (info?.pushed) {
        push.title = '更新灵途创作模板库 · 云端 v' + info.pushed;
        push.querySelector('path').setAttribute('d','M20 11a8 8 0 0 0-14-5L3 9m0-6v6h6M4 13a8 8 0 0 0 14 5l3-3m0 6v-6h-6');
        push.setAttribute('aria-label','更新「' + card.querySelector('h2').textContent + '」到灵途创作模板库');
      }
      const old = card.querySelector('.template-upgrade');
      if (!info?.available) {
        if(!offline) old?.remove();
        continue;
      }
      const badge = old || element('button','','template-upgrade');
      badge.type='button';
      badge.textContent = '更新至 v' + info.available;
      badge.setAttribute('aria-haspopup','dialog');
      if (!old) {
        badge.addEventListener('click',()=>transferTemplate('upgrade',undefined,id));
        card.append(badge);
      }
    }
    libraryLink.title = offline ? '部分更新检查失败，请稍后重试' : '';
  } catch { libraryLink.title = '暂时无法检查模板更新'; }
}
setInterval(()=>{if(view==='templates' && !document.hidden && !transferring)void checkUpdates()}, 300000);
document.addEventListener('visibilitychange',()=>{
  if(view==='templates' && !document.hidden && !transferring)void checkUpdates();
});

async function loadTemplates() {
  try {
    const response = await fetch('/api/templates');
    if (!response.ok) throw new Error('无法读取模板库');
    const { templates, library } = await response.json();
    if (library) libraryLink.href = library;
    templateList.replaceChildren(...templates.map(templateCard));
    void checkUpdates();
    templateStatus.hidden = templates.length > 0;
    templateStatus.textContent = '暂无剪辑模板，点击「导入模板包」安装可信的 .quickcut 文件。';
  } catch {
    templateStatus.textContent = '无法读取模板库，请刷新重试';
    templateStatus.hidden = false;
  }
}

function deliveryArtifacts(project, file) {
  const slash = file.lastIndexOf('/');
  return project.delivery.artifacts?.[slash >= 0 ? file.slice(0, slash) : '.'];
}

function showThumbnail(container, project, { version, file, covers = [] } = {}) {
  const deliveryCovers = file ? deliveryArtifacts(project, file)?.covers ?? [] : [];
  const params = new URLSearchParams({
    project: project.id,
    section: file ? 'delivery' : 'edit',
    revision: file ? [project.delivery.fileTimes[file], ...deliveryCovers.map(cover => cover.revision)].join(',')
      : [project.thumbnailRevision, ...covers.map(cover => cover.revision)].join(','),
  });
  if (version !== undefined) params.set('version', version);
  if (file) params.set('file', file);
  const image = document.createElement('img');
  image.alt = container.tagName === 'BUTTON' ? ''
    : `${project.title}${version ? ` · ${version.split('/').at(-1)}` : ''}的画面预览`;
  image.loading = 'lazy';
  image.decoding = 'async';
  image.addEventListener('error', () => image.replaceWith(element('span', '暂无预览图')));
  if (file) {
    image.addEventListener('load', () => {
      if (Math.abs(image.naturalWidth - image.naturalHeight * 3 / 4) <= 1) return;
      const backdrop = element('img', '', 'thumbnail-backdrop');
      backdrop.alt = '';
      backdrop.src = image.src;
      image.before(backdrop);
    }, { once: true });
  } else if (!covers.length) {
    image.className = 'project-frame';
  }
  image.src = `/api/thumbnail?${params}`;
  container.replaceChildren(image);
}

function showPublicationCovers(project, { covers, version, video }, title) {
  const options = covers.map(cover => {
    const [, width, height] = cover.label.match(/^(\d+):(\d+)$/) ?? [];
    const orientation = Number(width) < Number(height) ? '竖版' : Number(width) > Number(height) ? '横版' : '';
    const option = element('button', orientation ? `${orientation} ${cover.label}` : cover.label);
    option.type = 'button';
    option.setAttribute('aria-pressed', 'false');
    option.title = cover.id.split('/').at(-1);
    return option;
  });

  function showCover(index) {
    const cover = covers[index];
    for (const [position, option] of options.entries()) {
      option.setAttribute('aria-pressed', String(position === index));
    }
    const image = element('img', '');
    image.alt = `${title} · ${cover.label} 封面`;
    image.decoding = 'async';
    image.addEventListener('error', () => {
      image.replaceWith(element('span', '无法读取封面', 'meta'));
    }, { once: true });
    const params = new URLSearchParams({
      project: project.id, file: cover.id, revision: cover.revision,
    });
    if (video) params.set('video', video);
    else params.set('version', version);
    image.src = `/api/project-cover?${params}`;
    publicationCoverImage.replaceChildren(image);
  }

  options.forEach((option, index) => option.addEventListener('click', () => showCover(index)));
  publicationCoverOptions.hidden = options.length < 2;
  publicationCoverOptions.replaceChildren(...options);
  if (covers.length) showCover(0);
  else publicationCoverImage.replaceChildren();
}

let publicationRequest;

publicationPreview.addEventListener('close', () => {
  if (!publicationPreview.open) publicationRequest?.abort();
});

function openPublicationPreview(entry, coverSource, hasPlan) {
  const { project, title, exportedFile } = entry;
  publicationRequest?.abort();
  publicationPreviewTitle.textContent = title;
  publicationCover.hidden = !coverSource.covers.length;
  publicationPlan.hidden = !hasPlan;
  publicationPlanState.hidden = Boolean(exportedFile);
  showPublicationCovers(project, coverSource, title);
  publicationPlanContent.replaceChildren();
  publicationPlanContent.setAttribute('aria-busy', 'false');
  publicationPreview.showModal();
  publicationLayout.scrollTop = 0;
  publicationPlan.scrollTop = 0;
  if (hasPlan) void loadPublicationPlan(entry);
}

function publicationParagraphs(text, title) {
  return text.trim().split(/\n\s*\n/).filter(Boolean).map(block => {
    const heading = block.match(/^(#{1,6})\s+([^\n]+)$/);
    if (heading) return heading[2] === title ? null : element('h4', heading[2]);
    const paragraph = element('p', '');
    block.split(/\*\*([^*\n]+)\*\*/g).forEach((part, index) => {
      paragraph.append(index % 2 ? element('strong', part) : part);
    });
    return paragraph;
  }).filter(Boolean);
}

function publicationCopyText(text) {
  const fenced = text.trim().match(/^```(?:text|plaintext)?[ \t]*\n([\s\S]*?)\n```[ \t]*$/);
  if (fenced) return { copy: fenced[1] };

  const lines = text.trim().replace(/\n[ \t]*---[ \t]*$/, '').trimEnd().split('\n');
  const field = /^(?:#{3,6} +|[-*] +)?(?:\*\*)?(发布标题|标题|发布正文|正文文案|正文|发布标签|话题标签|标签)(?:[（(][^）)]+[）)])?(?:\*\*)?(?:[（(][^）)]+[）)])?(?:[：:]\s*|[ \t　]+|$)(.*)$/;
  const titleIndex = lines.findIndex(line => ['标题', '发布标题'].includes(line.match(field)?.[1]));
  const bodyIndex = lines.findIndex((line, index) => index > titleIndex && ['正文', '正文文案', '发布正文'].includes(line.match(field)?.[1]));
  const tagIndex = lines.findIndex((line, index) => index > bodyIndex && ['标签', '话题标签', '发布标签'].includes(line.match(field)?.[1]));
  const tagsOnLastLine = /^#[^\s#]+(?:\s+#[^\s#]+)*$/;
  if (titleIndex < 0 || bodyIndex < 0) {
    if (!lines[1]?.trim() && lines.length >= 4 && tagsOnLastLine.test(lines.at(-1))) {
      return { copy: `${lines[0]}\n\n${lines.slice(2, -1).join('\n').trim()}\n${lines.at(-1)}` };
    }
    return null;
  }

  // Older plans use bold labels, Markdown subheadings, or indented list fields.
  const tagsStart = tagIndex < 0 ? lines.length - 1 : tagIndex;
  const fieldText = (start, end) => [
    lines[start].match(field)[2], ...lines.slice(start + 1, end),
  ].map(line => line.trimStart()).join('\n').trim();
  const title = fieldText(titleIndex, bodyIndex).replace(/^`([^`]+)`$/, '$1');
  const body = fieldText(bodyIndex, tagsStart);
  const tags = (tagIndex < 0 ? lines[tagsStart] : fieldText(tagsStart, lines.length)).replaceAll('`', '').trim();
  if (!title || title.includes('\n') || !body || !tagsOnLastLine.test(tags)) return null;
  return { copy: `${title}\n\n${body}\n${tags}`, before: lines.slice(0, titleIndex).join('\n') };
}

function publicationPlanBlocks(text, title) {
  const sections = text.replace(/\r\n/g, '\n').split(/(?=^#{1,2}[ \t]+)/m);
  return sections.flatMap(section => {
    const platform = section.match(/^##[ \t]+(?:[一二三四五六七八九十]+、)?(抖音|小红书)[ \t]*\n/);
    const content = platform && publicationCopyText(section.slice(platform[0].length));
    if (!content) return publicationParagraphs(section, title);

    const header = element('div', '', 'publication-copy-heading');
    const button = element('button', '复制文案', 'open-project');
    button.type = 'button';
    button.setAttribute('aria-label', `复制${platform[1]}文案`);
    let feedbackTimeout;
    button.addEventListener('click', async () => {
      let feedback = '已复制';
      try {
        await navigator.clipboard.writeText(content.copy);
      } catch {
        feedback = '复制失败';
      }
      button.textContent = feedback;
      button.setAttribute('aria-label', `${platform[1]}文案${feedback}`);
      clearTimeout(feedbackTimeout);
      feedbackTimeout = setTimeout(() => {
        button.textContent = '复制文案';
        button.setAttribute('aria-label', `复制${platform[1]}文案`);
      }, 2500);
    });
    header.append(element('h4', platform[1]), button);
    return [header, ...publicationParagraphs(content.before ?? '', title), element('p', content.copy)];
  });
}

async function loadPublicationPlan({ project, version, exportedFile, title }) {
  const request = new AbortController();
  publicationRequest = request;
  publicationPlanContent.setAttribute('aria-busy', 'true');
  publicationPlanContent.replaceChildren(element('p', '正在读取发布计划…'));
  const params = new URLSearchParams({ project: project.id });
  if (version) params.set('version', version.id);
  if (exportedFile) params.set('video', exportedFile);
  try {
    const response = await fetch(`/api/publication-plan?${params}`, { signal: request.signal });
    if (!response.ok) throw new Error('无法读取发布计划');
    const { text } = await response.json();
    if (publicationRequest === request && publicationPreview.open) {
      publicationPlanContent.replaceChildren(...publicationPlanBlocks(text, title));
    }
  } catch {
    if (!request.signal.aborted && publicationRequest === request && publicationPreview.open) {
      publicationPlanContent.replaceChildren(element('p', '无法读取发布计划，请刷新任务后重试。'));
    }
  } finally {
    if (publicationRequest === request) publicationPlanContent.setAttribute('aria-busy', 'false');
  }
}

let editNotesRequest;

editNotes.addEventListener('close', () => {
  if (!editNotes.open) editNotesRequest?.abort();
});

async function openEditNotes(project) {
  editNotesRequest?.abort();
  const request = new AbortController();
  editNotesRequest = request;
  editNotesProject.textContent = project.title;
  editNotesContent.textContent = '正在读取剪辑记录…';
  editNotes.showModal();
  editNotesContent.parentElement.scrollTop = 0;
  const params = new URLSearchParams({ project: project.id });
  try {
    const response = await fetch(`/api/edit-notes?${params}`, { signal: request.signal });
    if (response.status === 404) {
      if (editNotes.open && !request.signal.aborted) editNotesContent.textContent = '剪辑记录已移走。';
      return;
    }
    if (!response.ok) throw new Error('无法读取剪辑记录');
    const { text } = await response.json();
    if (!editNotes.open || request.signal.aborted) return;
    const body = text.trim().replace(/^#\s+剪辑记录(?:\r?\n|$)/, '').trim();
    const lines = body.split(/\r?\n/).filter(line => line.trim());
    if (lines.length && lines.every(line => line.startsWith('- '))) {
      const list = element('ul', '');
      list.append(...lines.map(line => element('li', line.slice(2))));
      editNotesContent.replaceChildren(list);
    } else {
      editNotesContent.replaceChildren(element('p', body || '暂无剪辑记录。'));
    }
  } catch {
    if (editNotes.open && !request.signal.aborted) editNotesContent.textContent = '无法读取剪辑记录，请重试。';
  }
}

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

function render() {
  const controls = archiveControls[view];
  if (!controls) return;
  const delivery = view === 'delivery';
  const status = new URLSearchParams(location.search).get('status');
  const filter = buttons.has(status) ? status : 'editing';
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
    const count = counts.get(state) ?? 0;
    button.textContent = filterLabels[state];
    if (count) button.append(element('span', count, 'filter-count'));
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
  const visible = available.filter(entry => {
    const { project, version, title, file, state } = entry;
    return (delivery || taskStates[state]?.filter === filter) &&
      (!date || (days ? project.date >= from && project.date <= today : project.date === date)) &&
      [project.id, project.title, title, version?.label, file].some(value => value && normalizeSearch(value).includes(query));
  });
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
  batchCopy.onclick = delivery ? null : () =>
    copyTaskLocations(visible.filter(entry => selected.has(selectionKey(entry))));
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
      const length = formatDuration(duration);
      if (length) {
        node.textContent = length;
        return;
      }
    }
  } catch {
    // The file or local dashboard may be temporarily unavailable.
  }
  node.textContent = '未知';
}

function editCard(entry) {
  const { project, version, title, state, exportedFile } = entry;
  const grouped = project.versions.length > 1;
  const card = element('li', '', 'project-card');
  const thumbnail = element('div', '', 'project-thumbnail');
  const name = element('h2', title, 'name');
  name.title = title;
  const details = element('div', '', 'project-details');
  const header = element('div', '', 'project-card-header');
  const heading = element('div', '', 'project-heading');
  const metadata = element('div', '', 'project-metadata');
  const duration = element('p', '', 'project-duration');
  const length = element('span', exportedFile ? '读取中…' : formatDuration(version?.expectedDuration) || '待定');
  appendActionIcon(duration, 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0ZM12 7v5l3 2');
  duration.append(element('span', '时长 ', 'project-duration-label'), length);
  const updatedAt = new Date(project.exportProgress?.previousTime ?? project.updatedAt);
  const updated = element('time', taskUpdatedTime.format(updatedAt), 'project-updated');
  updated.dateTime = updatedAt.toISOString();
  updated.title = `更新于 ${updated.textContent}`;
  metadata.append(duration, updated);
  heading.append(name, metadata);
  header.append(heading);
  details.append(header);
  const summary = element('div', '', 'project-summary');
  if (exportedFile) {
    void showDeliveryDuration(length, project, exportedFile);
  }
  if (grouped) {
    const parent = element('span', project.title, 'meta project-parent');
    parent.title = project.title;
    summary.append(parent);
  }
  if (project.stage && (project.state !== 'exporting' || state === 'exporting') &&
      !(project.state === 'ready' && project.stage === '工程已就绪')) {
    const stage = element('p', project.stage, 'project-stage');
    stage.title = project.stage;
    if (state === 'exporting') stage.dataset.exportProject = project.id;
    summary.append(stage);
  }
  if (summary.childElementCount) details.append(summary);

  const covers = version?.covers ?? [];
  showThumbnail(thumbnail, project, { version: version?.id, covers });
  card.append(thumbnail, details);
  if (archiveControls.edit.selecting) {
    const label = element('label', '', 'project-select');
    label.append(selectionCheckbox(entry, archiveControls.edit));
    card.append(label);
    return card;
  }
  if (version) {
    const label = opening.get(project.id) === version.id ? '正在打开' : '预览';
    const open = actionButton(project, 'open', '', false, () => openProject(project, version.id, title));
    open.className = 'project-open';
    open.dataset.version = version.id;
    open.setAttribute('aria-label', `${label} · ${title}`);
    open.setAttribute('aria-disabled', String(opening.has(project.id) || managing.has(project.id)));
    card.append(open);
  }
  const delivered = exportedFile && deliveryArtifacts(project, exportedFile);
  const coverSource = delivered?.covers.length
    ? { covers: delivered.covers, video: exportedFile }
    : { covers, version: version?.id };
  const tools = element('div', '', 'project-card-tools');
  function addArtifact(action, label, pathData, onClick, disabled = false) {
    const button = actionButton(project, action, '', disabled, onClick);
    button.className = 'project-artifact';
    appendActionIcon(button, pathData);
    button.append(label);
    if (version) button.dataset.version = version.id;
    tools.append(button);
  }
  if (project.hasEditDirectory) {
    addArtifact('folder', '目录',
      'M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2ZM3 10h18',
      () => manageDirectory(project, 'edit', 'folder', version ? { version: version.id } : undefined),
      managing.has(project.id));
  }
  const hasCovers = coverSource.covers.length > 0;
  const hasPlan = version?.hasPublicationPlan || delivered?.hasPublicationPlan;
  if (hasCovers || hasPlan) {
    const label = hasCovers && hasPlan ? '资料' : hasPlan ? '发布计划' : '封面';
    const icon = hasPlan
      ? 'M6 3h8l4 4v12a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2Zm8 0v5h4M8 12h6m-6 4h6'
      : 'M5 4h14a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2Zm-2 12 5-5 4 4 3-3 6 6M16 8h.01';
    addArtifact('publication', label, icon, () => openPublicationPreview(entry, coverSource, hasPlan));
  }
  const exporting = state === 'exporting' || (version && submittingExports.get(project.id) === version.id);
  if (exporting || (version && (state === 'ready' || project.canRetryExport))) {
    const label = exporting ? `${taskStates.exporting.label}…` : project.canRetryExport ? '重试导出' : '导出';
    addArtifact('export', label,
      'M12 3v12m-4-4 4 4 4-4M4 15v4a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-4',
      () => exportTask(entry), exporting || !canManageProject(project));
  }
  if (exportedFile) {
    addArtifact('exported-video', '成片',
      'M5 5h14a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V7a2 2 0 0 1 2-2Zm5 4 5 3-5 3Z',
      () => openDeliveryPreview({ project, file: exportedFile }));
  }
  header.append(editTaskActions(project, version, title));
  if (tools.childElementCount) details.append(tools);
  return card;
}

async function exportTask({ project, version }) {
  if (!canManageProject(project)) return;
  submittingExports.set(project.id, version.id);
  render();
  const params = new URLSearchParams({ version: version.id, revision: version.updatedAt });
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(project.id)}/edit/export?${params}`, { method: 'POST' });
    if (!response.ok) throw new Error((await response.json()).error);
    showToast('成片已校验并归档，可在「已导出」查看');
  } catch (error) {
    showToast(error.message);
  } finally {
    submittingExports.delete(project.id);
    render();
  }
}

async function copyTaskLocations(entries) {
  const locations = entries.map(({ project, version, title }) => {
    const folder = version ? `工程目录：${version.path}` : `归档目录：${project.archivePath}`;
    return `剪辑任务：${title}\n${folder}`;
  });
  const count = locations.length;
  if (count > 1) locations.unshift(`请按下面的修改要求一起调整这 ${count} 条剪辑任务。`);
  try {
    await navigator.clipboard.writeText([...locations, '修改要求：'].join('\n\n'));
    showToast(count > 1 ? `已复制 ${count} 条任务的定位，可粘贴给 Codex` : '已复制任务定位，可粘贴给 Codex');
  } catch {
    showToast('复制失败，请检查浏览器的剪贴板权限后重试');
  }
}

function editTaskActions(project, version, title) {
  const root = element('div', '', 'project-more');
  const copy = actionButton(project, 'copy-location', '', false, () => copyTaskLocations([{ project, version, title }]));
  copy.className = 'project-card-action';
  copy.title = '复制任务定位给 Codex';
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
  if (project.hasEditNotes) {
    const notes = actionButton(project, 'edit-notes', '剪辑记录', false, () => {
      menu.hidePopover();
      trigger.focus({ preventScroll: true });
      void openEditNotes(project);
    });
    notes.setAttribute('aria-haspopup', 'dialog');
    if (version) notes.dataset.version = version.id;
    menu.append(notes);
  }
  menu.append(actionButton(project, 'delete-task', project.versions.length > 1 ? '删除项目任务' : '删除任务', !canManageProject(project), () => {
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
    actions.setAttribute('role', 'group');
    actions.setAttribute('aria-label', '成片操作');
    actions.append(
      deliveryIconButton(entry, 'note', '编辑备注', false,
        'm15 5 4 4M4 20l4.5-1L20 7.5a2.8 2.8 0 0 0-4-4L4.5 15 4 20Z', () => openDeliveryNote(entry)),
      deliveryIconButton(entry, 'folder', '打开目录', managing.has(project.id),
        'M3 17V6a2 2 0 0 1 2-2h4l2 2h7a2 2 0 0 1 2 2v1M3 17a2 2 0 0 0 2 2h13.5a2 2 0 0 0 1.9-1.4l1.6-5.3a1 1 0 0 0-1-1.3H7a2 2 0 0 0-1.9 1.4L3 17Z'),
      deliveryIconButton(entry, 'trash', '移除成片', !canManageProject(project),
        'M3 6h18M10 11v6m4-6v6M5 6l1 14h12l1-14M9 6V3h6v3'),
    );
    cover.append(thumbnail, actions);
  }
  const note = project.delivery.notes?.[file];
  if (note) cover.append(element('span', note, 'delivery-note-tag'));
  const date = element('time', project.date?.replaceAll('-', '.') ?? '', 'delivery-date');
  if (project.date) date.dateTime = project.date;
  card.append(cover, element('h2', title, 'name'));
  if (normalizeSearch(title) !== normalizeSearch(project.title)) {
    card.append(element('div', project.title, 'meta delivery-project'));
  }
  card.append(date);
  return card;
}

function deliveryIconButton({ project, file, title }, action, label, disabled, pathData, onClick) {
  const button = actionButton(project, action, '', disabled, onClick ?? (() => manageDirectory(project, 'delivery', action, { file }, title)));
  button.dataset.version = file;
  button.className = 'delivery-action';
  button.title = label;
  button.setAttribute('aria-label', label);
  appendActionIcon(button, pathData);
  return button;
}

function openDeliveryNote({ project, file, title }) {
  noteSelection = { projectId: project.id, file };
  deliveryNoteVideo.textContent = title;
  deliveryNoteInput.value = project.delivery.notes?.[file] ?? '';
  deliveryNoteError.hidden = true;
  deliveryNote.showModal();
}

deliveryNoteClose.addEventListener('click', () => deliveryNote.close());
deliveryNote.addEventListener('cancel', event => {
  if (deliveryNoteSave.disabled) event.preventDefault();
});
deliveryNote.addEventListener('close', () => {
  if (deliveryNote.open || !noteSelection) return;
  const { projectId, file } = noteSelection;
  noteSelection = undefined;
  if (view === 'delivery') {
    Array.from(projectList.querySelectorAll('[data-action="note"]'))
      .find(button => button.dataset.project === projectId && button.dataset.version === file)
      ?.focus({ preventScroll: true });
  }
});
deliveryNote.querySelector('form').addEventListener('submit', async event => {
  event.preventDefault();
  if (!noteSelection || deliveryNoteSave.disabled) return;
  const selection = noteSelection;
  const { projectId, file } = selection;
  const params = new URLSearchParams({ file });
  const note = deliveryNoteInput.value;
  deliveryNoteInput.readOnly = deliveryNoteClose.disabled = deliveryNoteSave.disabled = true;
  deliveryNoteError.hidden = true;
  try {
    const response = await fetch(`/api/projects/${encodeURIComponent(projectId)}/delivery/note?${params}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ note }),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (projectEvents?.readyState !== EventSource.OPEN) {
      const project = projects.find(item => item.id === projectId);
      if (project?.delivery?.files.includes(file)) {
        project.delivery.notes = { ...project.delivery.notes, [file]: data.note };
        render();
      }
    }
    if (noteSelection === selection) deliveryNote.close();
  } catch (error) {
    if (noteSelection === selection) {
      deliveryNoteError.textContent = error.message || '备注保存失败，请重试';
      deliveryNoteError.hidden = false;
      deliveryNoteInput.focus();
    }
  } finally {
    deliveryNoteInput.readOnly = deliveryNoteClose.disabled = deliveryNoteSave.disabled = false;
  }
});

function appendActionIcon(container, pathData) {
  const namespace = 'http://www.w3.org/2000/svg';
  const icon = document.createElementNS(namespace, 'svg');
  icon.setAttribute('viewBox', '0 0 24 24');
  icon.setAttribute('aria-hidden', 'true');
  const path = document.createElementNS(namespace, 'path');
  path.setAttribute('d', pathData);
  icon.append(path);
  container.append(icon);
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
  return !managing.has(project.id) && !opening.has(project.id) && !submittingExports.has(project.id) && !project.busy;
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
  batchCopy.hidden = delivery;
  batchCopy.disabled = removing || !count;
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
    const progressOnly = connected && data.projects.length === projects.length &&
      data.projects.every((project, index) => {
        const previous = projects[index];
        const comparable = project.state === 'exporting' && previous.state === 'exporting'
          ? { ...project, stage: previous.stage }
          : project;
        return JSON.stringify(comparable) === JSON.stringify(previous);
      });
    projects = data.projects;
    if (progressOnly) {
      const stages = new Map(projects.map(project => [project.id, project.stage]));
      for (const stage of projectList.querySelectorAll('[data-export-project]')) {
        const detail = stages.get(stage.dataset.exportProject);
        if (detail && detail !== stage.textContent) {
          stage.textContent = detail;
          stage.title = detail;
        }
      }
    } else {
      render();
    }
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
    if (!archiveView.hidden && projectEvents?.readyState !== EventSource.OPEN) updateProjects(data);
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
