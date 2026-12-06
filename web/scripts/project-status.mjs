import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export const webRoot = fileURLToPath(new URL('../', import.meta.url));
const workflowRoot = resolve(webRoot, '..');
export const archive = resolve(workflowRoot, process.env.WORKFLOW_ARCHIVE ?? '交付目录');
const editFolder = '02-剪辑工程';
const projectName = /^\d{8}_.+/;
const manualTimeout = 30 * 60 * 1000;

function stat(path) {
  return statSync(path, { throwIfNoEntry: false });
}

function entries(path) {
  try {
    return readdirSync(path, { withFileTypes: true });
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function projectFor(path) {
  const [id, section] = relative(archive, path).split(sep);
  if (projectName.test(id) && (!section || section === editFolder)) return join(archive, id);
}

function save(file, record) {
  const temp = `${file}.${randomUUID()}.tmp`;
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(temp, JSON.stringify({ ...record, time: Date.now() }));
  renameSync(temp, file);
}

export function markProject(path, state, stage) {
  const project = projectFor(resolve(workflowRoot, path));
  if (!project || !stat(project)?.isDirectory()) throw new Error('请指定视频项目归档目录');
  if (!['editing', 'paused', 'review', 'exported'].includes(state)) throw new Error('状态用法：editing | paused | review | exported');
  save(join(project, '.workflow', 'status.json'), { state, stage });
}

export function trackProject(output, stage, action, finish = {}) {
  const project = projectFor(output);
  if (!project || !stat(project)?.isDirectory()) return action();
  const dir = join(project, '.workflow');
  const operation = join(dir, `operation-${randomUUID()}.json`);
  save(operation, { state: 'editing', stage, pid: process.pid });
  try {
    const result = action();
    const latest = join(project, editFolder, 'latest');
    const done = finish.state ?? ((output === latest || dirname(output) === latest) ? 'review' : 'queued');
    if (finish.persist !== false) save(join(dir, 'status.json'), { state: done, stage: finish.stage ?? stage });
    return result;
  } catch (error) {
    save(join(dir, 'status.json'), { state: 'interrupted', stage: `${stage}失败` });
    throw error;
  } finally {
    rmSync(operation, { force: true });
  }
}

function readStatus(file) {
  try {
    const record = JSON.parse(readFileSync(file, 'utf8'));
    return record?.state && Number.isFinite(record.time) ? record : null;
  } catch (error) {
    if (error.code === 'ENOENT' || error instanceof SyntaxError) return null;
    throw error;
  }
}

function isRunning(pid) {
  if (!Number.isSafeInteger(pid) || pid < 1) return false;
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code === 'ESRCH') return false;
    if (error.code === 'EPERM') return true;
    throw error;
  }
}

function directories(path) {
  return entries(path).filter(entry => entry.isDirectory()).map(entry => join(path, entry.name));
}

function findFilms(project) {
  const edits = join(project, editFolder);
  const latest = join(edits, 'latest');
  const filmAt = path => {
    const file = stat(join(path, 'film.html'));
    return file?.isFile() ? { path, time: file.mtimeMs } : null;
  };
  const current = filmAt(latest);
  if (current) return [current];
  const grouped = directories(latest).map(filmAt).filter(Boolean).sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
  if (grouped.length) return grouped;
  const legacy = [edits, ...directories(edits)].map(filmAt).filter(Boolean).sort((a, b) => b.time - a.time)[0];
  return legacy ? [legacy] : [];
}

function findDelivery(project, current) {
  const delivery = join(project, '03-交付');
  const latest = join(delivery, 'latest');
  const latestFolders = [latest, ...directories(latest)];
  const folders = current ? latestFolders : [...latestFolders, delivery, ...directories(delivery).filter(path => path !== latest)];
  return Math.max(0, ...folders.flatMap(path => entries(path)
    .filter(entry => entry.isFile() && /\.mp4$/i.test(entry.name))
    .map(entry => stat(join(path, entry.name))?.mtimeMs ?? 0)));
}

function projectDetails(id) {
  const project = join(archive, id);
  const recordDir = join(project, '.workflow');
  const record = readStatus(join(recordDir, 'status.json'));
  const operations = entries(recordDir).filter(entry => /^operation-.*\.json$/.test(entry.name))
    .map(entry => readStatus(join(recordDir, entry.name))).filter(Boolean).sort((a, b) => b.time - a.time);
  const films = findFilms(project);
  const latest = join(project, editFolder, 'latest');
  const current = films.some(film => film.path === latest || dirname(film.path) === latest);
  const filmTime = Math.max(0, ...films.map(film => film.time));
  const delivery = findDelivery(project, current);
  const active = operations.find(operation => isRunning(operation.pid));
  const abandoned = operations.find(operation => operation.time > (record?.time ?? 0));
  let status = { state: 'queued', stage: '暂无剪辑工程', time: stat(project)?.mtimeMs ?? 0 };
  if (films.length) status = { state: 'review', stage: current ? '工程已就绪' : '历史工程可打开', time: filmTime };
  if (delivery && (!current || delivery >= filmTime)) {
    status = { state: 'exported', stage: '归档中有成片', time: delivery };
  }
  if (record && (record.time >= status.time || ['editing', 'paused'].includes(record.state))) status = record;
  if (status.state === 'editing' && Date.now() - status.time > manualTimeout) {
    status = { ...status, state: 'interrupted', stage: `${status.stage} · 超过 30 分钟未更新` };
  }
  if (active) status = active;
  else if (abandoned && abandoned.time >= status.time) {
    status = { ...abandoned, state: 'interrupted', stage: `${abandoned.stage} · 进程已退出` };
  }
  return {
    id,
    title: id.slice(9).replaceAll('_', ' · '),
    date: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`,
    state: status.state,
    stage: status.stage,
    updatedAt: status.time,
    versions: films.map(film => ({
      id: relative(join(project, editFolder), film.path),
      label: film.path === join(project, editFolder) ? '历史工程' : basename(film.path),
    })),
  };
}

export function listProjects() {
  // Surface an unavailable archive instead of showing an empty list when the drive is disconnected.
  return readdirSync(archive, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && projectName.test(entry.name))
    .map(entry => projectDetails(entry.name))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function openableProject(id, version) {
  if (typeof id !== 'string' || !projectName.test(id) || id.includes('/') || id.includes('\\')) return null;
  const folder = join(archive, id);
  if (!entries(archive).some(entry => entry.name === id && entry.isDirectory())) return null;
  const films = findFilms(folder);
  const film = version === undefined && films.length === 1
    ? films[0]
    : films.find(film => relative(join(folder, editFolder), film.path) === version);
  if (!film) return null;
  const path = realpathSync(film.path);
  const child = relative(realpathSync(folder), realpathSync(join(path, 'film.html')));
  if (isAbsolute(child) || child === '..' || child.startsWith(`..${sep}`)) return null;
  return path;
}
