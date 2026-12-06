const labels = {
  all: '全部', editing: '剪辑中', paused: '已暂停', interrupted: '意外中断',
  queued: '待继续', review: '待预览', exported: '已导出',
};
const filters = document.querySelector('#filters');
const search = document.querySelector('#search');
const tbody = document.querySelector('#projects');
const notice = document.querySelector('#notice');
const connection = document.querySelector('#connection');
const empty = document.querySelector('#empty');
const refreshButton = document.querySelector('#refresh');
const format = new Intl.DateTimeFormat('zh-CN', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Shanghai',
});
const buttons = new Map();
const opening = new Set();
const selectedVersions = new Map();
let projects = [];
let filter = 'all';
let refreshing = false;
let connected = false;

for (const [state, label] of Object.entries(labels)) {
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

function render() {
  const counts = new Map();
  for (const project of projects) counts.set(project.state, (counts.get(project.state) ?? 0) + 1);
  for (const [state, button] of buttons) {
    const count = state === 'all' ? projects.length : counts.get(state) ?? 0;
    button.textContent = `${labels[state]} ${count}`;
    button.setAttribute('aria-pressed', String(state === filter));
  }

  const query = search.value.trim().toLocaleLowerCase();
  const visible = projects.filter(project =>
    (filter === 'all' || project.state === filter) &&
    `${project.id} ${project.title}`.toLocaleLowerCase().includes(query));

  const focused = document.activeElement?.dataset.project;
  const rows = visible.map(project => {
    const row = document.createElement('tr');
    row.insertCell().append(
      element('span', project.title, 'name'),
      element('span', [project.date, project.versions.length === 1 ? project.versions[0].label : null].filter(Boolean).join(' · '), 'meta'),
    );
    row.insertCell().append(element('span', labels[project.state], `pill ${project.state}`));
    row.insertCell().textContent = project.stage;
    const time = element('time', format.format(project.updatedAt));
    time.dateTime = new Date(project.updatedAt).toISOString();
    row.insertCell().append(time);
    const button = element('button', opening.has(project.id) ? '正在打开' : '打开工程');
    button.type = 'button';
    button.dataset.project = project.id;
    button.disabled = !project.versions.length || opening.has(project.id);
    button.addEventListener('click', () => openProject(project, selectedVersions.get(project.id)));
    const actions = row.insertCell();
    if (project.versions.length > 1) {
      const select = document.createElement('select');
      select.setAttribute('aria-label', `选择「${project.title}」的剪辑工程`);
      for (const version of project.versions) {
        const option = element('option', version.label);
        option.value = version.id;
        select.append(option);
      }
      select.value = project.versions.find(version => version.id === selectedVersions.get(project.id))?.id ?? project.versions[0].id;
      selectedVersions.set(project.id, select.value);
      select.addEventListener('change', () => selectedVersions.set(project.id, select.value));
      actions.append(select);
    } else {
      selectedVersions.delete(project.id);
    }
    actions.append(button);
    return row;
  });
  tbody.replaceChildren(...rows);
  if (focused) Array.from(tbody.querySelectorAll('button')).find(button => button.dataset.project === focused)?.focus();
  empty.hidden = visible.length > 0;
  empty.textContent = projects.length ? '没有符合筛选条件的项目' : '归档中暂无视频项目';
}

async function openProject(project, version) {
  opening.add(project.id);
  notice.hidden = false;
  notice.textContent = `正在打开「${project.title}」…`;
  render();
  try {
    const route = `/api/projects/${encodeURIComponent(project.id)}/open`;
    const response = await fetch(version === undefined ? route : `${route}/${encodeURIComponent(version)}`, { method: 'POST' });
    if (!response.ok) throw new Error((await response.json()).error);
    notice.textContent = `已打开「${project.title}」`;
  } catch (error) {
    notice.textContent = `「${project.title}」打开失败，${error.message}`;
  } finally {
    opening.delete(project.id);
    render();
  }
}

async function refresh() {
  if (refreshing) return;
  refreshing = true;
  refreshButton.disabled = true;
  try {
    const response = await fetch('/api/projects');
    const data = await response.json();
    if (!response.ok) throw new Error(data.error);
    if (!connected || JSON.stringify(data.projects) !== JSON.stringify(projects)) {
      projects = data.projects;
      render();
    }
    connected = true;
    connection.textContent = '已连接本机归档';
  } catch (error) {
    connected = false;
    connection.textContent = '归档连接失败';
    empty.textContent = error.message;
    empty.hidden = false;
  } finally {
    refreshing = false;
    refreshButton.disabled = false;
  }
}

search.addEventListener('input', render);
refreshButton.addEventListener('click', refresh);
void refresh();
setInterval(refresh, 4000);
