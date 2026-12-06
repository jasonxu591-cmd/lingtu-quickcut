import { randomUUID } from 'node:crypto';
import { lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, statSync, watch, watchFile } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { readProjectFacts } from 'openfilm/kernel/server/project-facts';

// Use the same clip timing rules as the pinned OpenFilm Studio.
const { clipSpan, readFilmFile } = await import(new URL(
  './plugins/film/lib/film-doc.mjs', import.meta.resolve('openfilm/package.json'),
));

export const webRoot = fileURLToPath(new URL('../', import.meta.url));
const workflowRoot = resolve(webRoot, '..');
export const archive = resolve(workflowRoot, process.env.WORKFLOW_ARCHIVE ?? '交付目录');
const editFolder = '02-剪辑工程';
const deliveryFolder = '03-交付';
const projectName = /^\d{8}_.+/;
const manualTimeout = 30 * 60 * 1000;
const databaseDirectory = join(workflowRoot, '.workflow');
const databaseName = 'projects.sqlite';
let index;
let archiveNeedsScan = true;
const changedProjects = new Set();
const videoTypes = new Map([
  ['.mp4', 'video/mp4'], ['.m4v', 'video/mp4'], ['.mov', 'video/quicktime'],
  ['.webm', 'video/webm'], ['.mkv', 'video/x-matroska'], ['.avi', 'video/x-msvideo'],
  ['.mpeg', 'video/mpeg'], ['.mpg', 'video/mpeg'],
]);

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
  if (projectName.test(id) && (!section || section === editFolder || section === deliveryFolder)) return join(archive, id);
}

function projectIndex() {
  if (index) return index;
  mkdirSync(databaseDirectory, { recursive: true });
  const db = new DatabaseSync(join(databaseDirectory, databaseName));
  try {
    db.exec(`
      PRAGMA busy_timeout = 5000;
      CREATE TABLE IF NOT EXISTS projects (
        archive TEXT NOT NULL,
        id TEXT NOT NULL,
        snapshot TEXT,
        PRIMARY KEY (archive, id)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS task_records (
        archive TEXT NOT NULL,
        id TEXT NOT NULL,
        kind TEXT NOT NULL,
        state TEXT NOT NULL,
        stage TEXT NOT NULL,
        time REAL NOT NULL,
        pid INTEGER,
        PRIMARY KEY (archive, id, kind)
      ) STRICT;
      CREATE TABLE IF NOT EXISTS task_migrations (
        archive TEXT NOT NULL,
        id TEXT NOT NULL,
        PRIMARY KEY (archive, id)
      ) STRICT;
    `);
  } catch (error) {
    db.close();
    throw error;
  }
  index = {
    db,
    rows: db.prepare('SELECT id, snapshot FROM projects WHERE archive = ? ORDER BY id'),
    write: db.prepare(`
      INSERT INTO projects (archive, id, snapshot) VALUES (?, ?, ?)
      ON CONFLICT (archive, id) DO UPDATE SET snapshot = excluded.snapshot
      WHERE projects.snapshot IS NOT excluded.snapshot
    `),
    remove: db.prepare('DELETE FROM projects WHERE archive = ? AND id = ?'),
    taskRecords: db.prepare('SELECT kind, state, stage, time, pid FROM task_records WHERE archive = ? AND id = ? ORDER BY time DESC'),
    writeTask: db.prepare(`
      INSERT INTO task_records (archive, id, kind, state, stage, time, pid) VALUES (?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT (archive, id, kind) DO UPDATE
      SET state = excluded.state, stage = excluded.stage, time = excluded.time, pid = excluded.pid
      WHERE excluded.time >= task_records.time
    `),
    removeTask: db.prepare('DELETE FROM task_records WHERE archive = ? AND id = ? AND kind = ?'),
    taskMigrated: db.prepare('SELECT 1 FROM task_migrations WHERE archive = ? AND id = ?'),
    finishMigration: db.prepare('INSERT INTO task_migrations (archive, id) VALUES (?, ?)'),
    dataVersion: db.prepare('PRAGMA data_version'),
  };
  return index;
}

function writeTransaction(store, action) {
  store.db.exec('BEGIN IMMEDIATE');
  try {
    const result = action();
    store.db.exec('COMMIT');
    return result;
  } catch (error) {
    store.db.exec('ROLLBACK');
    throw error;
  }
}

function writeTask(store, id, kind, { state, stage = '', time = Date.now(), pid = null }) {
  store.writeTask.run(archive, id, kind, state, stage, time, pid);
  if (kind === 'status') store.removeTask.run(archive, id, 'initial-status');
}

function taskProjectId(project) {
  const info = lstatSync(project, { throwIfNoEntry: false, bigint: true });
  // Keep task records attached to the same directory across an in-place rename.
  return info?.isDirectory() ? `${info.ino}:${info.birthtimeNs}` : null;
}

function importLegacyTask(store, project, taskId) {
  if (store.taskMigrated.get(archive, taskId)) return [];
  const folder = join(project, '.workflow');
  const running = [];
  for (const entry of entries(folder)) {
    if (!entry.isFile()) continue;
    const name = entry.name;
    const kind = name === 'edit-task-deleted.json' ? 'deleted'
      : ['status.json', 'workflow-status.json'].includes(name) ? 'status'
      : /^operation-.*\.json$/.test(name) ? name.slice(0, -5) : null;
    if (!kind) continue;
    let legacy;
    try {
      legacy = JSON.parse(readFileSync(join(folder, name), 'utf8'));
    } catch (error) {
      if (error.code === 'ENOENT' || error instanceof SyntaxError) continue;
      throw error;
    }
    if (typeof legacy?.state !== 'string' || !Number.isFinite(legacy.time)) continue;
    const record = {
      state: legacy.state,
      time: legacy.time,
      stage: typeof legacy.stage === 'string' ? legacy.stage : '',
      pid: Number.isSafeInteger(legacy.pid) ? legacy.pid : null,
    };
    if (kind.startsWith('operation-') && isRunning(record.pid)) running.push(record);
    else writeTask(store, taskId, kind, record);
  }
  if (!running.length && taskProjectId(project) === taskId) store.finishMigration.run(archive, taskId);
  return running;
}

function changeTask(project, action, taskId = taskProjectId(project)) {
  if (!taskId) throw new Error('项目归档已移走');
  const id = basename(project);
  const store = projectIndex();
  return writeTransaction(store, () => {
    const result = action(store, taskId, importLegacyTask(store, project, taskId));
    store.write.run(archive, id, null);
    return result;
  });
}

export function invalidateProject(project) {
  try {
    projectIndex().write.run(archive, basename(project), null);
  } catch (error) {
    console.warn('无法更新本地项目索引。', error.message);
  }
}

export function markProject(path, state, stage) {
  const project = projectFor(resolve(workflowRoot, path));
  if (!project || !stat(project)?.isDirectory()) throw new Error('请指定视频项目归档目录');
  if (state === 'review') state = 'ready';
  if (!['editing', 'paused', 'ready', 'exported'].includes(state)) throw new Error('状态用法：editing | paused | ready | exported');
  changeTask(project, (store, id) => writeTask(store, id, 'status', { state, stage }));
}

export function deleteEditTask(project) {
  changeTask(project, (store, id) => writeTask(store, id, 'deleted', { state: 'deleted' }));
}

export function trackProject(output, stage, action, finish = {}) {
  const project = projectFor(output);
  const taskId = project && taskProjectId(project);
  if (!taskId) return action();
  const operation = `operation-${randomUUID()}`;
  changeTask(project, (store, id) => writeTask(store, id, operation, { state: 'editing', stage, pid: process.pid }), taskId);
  let finalStatus;
  try {
    const result = action();
    const latest = join(project, editFolder, 'latest');
    const done = finish.state ?? ((output === latest || dirname(output) === latest) ? 'ready' : 'queued');
    if (finish.persist !== false) finalStatus = { state: done, stage: finish.stage ?? stage };
    return result;
  } catch (error) {
    finalStatus = { state: 'interrupted', stage: `${stage}失败` };
    throw error;
  } finally {
    changeTask(project, (store, id) => {
      if (finalStatus) writeTask(store, id, 'status', finalStatus);
      store.removeTask.run(archive, id, operation);
    }, taskId);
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
  const edits = sectionDirectory(project, 'edit');
  if (!edits) return [];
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

function expectedDuration(folder) {
  const { duration } = readProjectFacts(folder);
  if (Number.isFinite(duration) && duration > 0.001) return duration;

  try {
    const { doc } = readFilmFile(readFileSync(join(folder, 'film.html'), 'utf8'));
    const clips = doc?.tracks.filter(track => !track.hidden).flatMap(track => track.clips);
    if (clips?.length && clips.every(clip => clip.time?.length === 2)) {
      const end = clips.reduce((latest, clip) =>
        Math.max(latest, (clip.at ?? 0) + clipSpan(clip).length), 0);
      if (end > 0) return end;
    }
  } catch {
    // An incomplete timeline may still have a planned duration in its manifest.
  }

  try {
    const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
    return Number.isFinite(manifest?.duration) && manifest.duration > 0 ? manifest.duration : null;
  } catch {
    return null;
  }
}

export function deliveryFolders(delivery) {
  const versions = directories(delivery).sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  const latest = join(delivery, 'latest');
  return [
    ...(versions.includes(latest) ? [latest, ...directories(latest)] : []),
    delivery,
    ...versions.filter(path => path !== latest).flatMap(path => [path, ...directories(path)]),
  ];
}

export function deliveryVideos(directory) {
  return deliveryFolders(directory).flatMap(folder => entries(folder)
    .filter(entry => entry.isFile() && videoTypes.has(extname(entry.name).toLowerCase()))
    .sort((a, b) => a.name.localeCompare(b.name, 'zh-CN', { numeric: true }))
    .map(entry => {
      const path = join(folder, entry.name);
      return { id: relative(directory, path), path, type: videoTypes.get(extname(entry.name).toLowerCase()) };
    }));
}

export function deliveryVideo(directory, id) {
  const video = deliveryVideos(directory).find(file => file.id === id);
  if (!video) return null;
  try {
    const root = realpathSync(directory);
    const path = realpathSync(video.path);
    if (path !== join(root, video.id) || !lstatSync(path, { throwIfNoEntry: false })?.isFile()) return null;
    return { ...video, path };
  } catch (error) {
    if (['ENOENT', 'ENOTDIR'].includes(error.code)) return null;
    throw error;
  }
}

function findDelivery(directory) {
  const files = deliveryVideos(directory).flatMap(file => {
    const info = lstatSync(file.path, { throwIfNoEntry: false });
    return info?.isFile() ? [{ id: file.id, time: info.mtimeMs }] : [];
  });
  return {
    count: files.length,
    files: files.map(file => file.id),
    fileTimes: Object.fromEntries(files.map(file => [file.id, file.time])),
    updatedAt: Math.max(0, ...files.map(file => file.time)) || stat(directory)?.mtimeMs || 0,
  };
}

function readTaskRecords(store, id) {
  const rows = store.taskRecords.all(archive, id);
  return {
    record: rows.find(row => row.kind === 'status') ?? rows.find(row => row.kind === 'initial-status') ?? null,
    editTaskDeleted: rows.some(row => row.kind === 'deleted'),
    operations: rows.filter(row => row.kind.startsWith('operation-')),
  };
}

function readProjectSnapshot(project, taskId, store) {
  const legacyOperations = importLegacyTask(store, project, taskId);
  const { record, editTaskDeleted, operations } = readTaskRecords(store, taskId);
  const films = findFilms(project);
  const latest = join(project, editFolder, 'latest');
  const current = films.some(film => film.path === latest || dirname(film.path) === latest);
  const filmTime = Math.max(0, ...films.map(film => film.time));
  const edit = sectionDirectory(project, 'edit');
  const results = sectionDirectory(project, 'delivery');
  const delivery = results ? findDelivery(results) : null;
  return {
    id: basename(project),
    taskId,
    record,
    editTaskDeleted,
    operations: [...operations, ...legacyOperations].sort((a, b) => b.time - a.time),
    current,
    filmTime,
    projectTime: stat(project)?.mtimeMs ?? 0,
    hasEditDirectory: Boolean(edit),
    delivery,
    versions: films.map(film => ({
      id: relative(join(project, editFolder), film.path),
      label: film.path === join(project, editFolder) ? '历史工程' : basename(film.path),
      expectedDuration: expectedDuration(film.path),
    })),
  };
}

function initialProjectStatus({ current, filmTime, projectTime, versions }) {
  if (versions.length) {
    return { state: 'ready', stage: current ? '工程已就绪' : '历史工程可打开', time: filmTime };
  }
  return { state: 'queued', stage: '暂无剪辑工程', time: projectTime };
}

function projectDetails(snapshot, onStatusCheck) {
  const { id, editTaskDeleted, operations, filmTime, hasEditDirectory, delivery, versions } = snapshot;
  // The saved initial state describes discovery; later file changes can still alter the default.
  const record = snapshot.record?.kind === 'initial-status' ? null : snapshot.record;
  const active = operations.find(operation => isRunning(operation.pid));
  const abandoned = operations.find(operation => operation.time > (record?.time ?? 0));
  let status = initialProjectStatus(snapshot);
  if (record && (record.time >= status.time || ['editing', 'paused'].includes(record.state))) {
    const state = record.state === 'review' ? 'ready' : record.state;
    if (state === 'exported' && versions.length) {
      status = { ...record, state: 'ready', stage: '工程已确认' };
    } else if (state === 'ready' ? versions.length : state !== 'exported') {
      status = { ...record, state };
    }
  }
  const now = Date.now();
  if (status.state === 'editing' && now - status.time > manualTimeout) {
    status = { ...status, state: 'interrupted', stage: `${status.stage} · 超过 30 分钟未更新` };
  }
  if (active) {
    status = active;
    onStatusCheck?.(4000);
  } else if (abandoned && abandoned.time >= status.time) {
    status = { ...abandoned, state: 'interrupted', stage: `${abandoned.stage} · 进程已退出` };
  } else if (status.state === 'editing') {
    onStatusCheck?.(status.time + manualTimeout + 1 - now);
  }
  const archivePath = join(archive, id);
  return {
    id,
    archivePath,
    title: id.slice(9).replaceAll('_', ' · '),
    date: `${id.slice(0, 4)}-${id.slice(4, 6)}-${id.slice(6, 8)}`,
    state: status.state,
    stage: status.stage,
    updatedAt: status.time,
    thumbnailRevision: Math.max(filmTime, status.time),
    hasEditDirectory,
    editTaskDeleted: Boolean(editTaskDeleted),
    delivery,
    busy: status.state === 'editing',
    versions: versions.map(version => ({
      ...version,
      path: join(archivePath, editFolder, version.id),
    })),
  };
}

function archivedIds() {
  return readdirSync(archive, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && projectName.test(entry.name))
    .map(entry => entry.name);
}

function refreshProjectIndex(store, fullScan) {
  const { rows, write, remove } = store;
  // Take the write lock before reading the archive so a CLI invalidation cannot be overwritten.
  return writeTransaction(store, () => {
    const cached = rows.all(archive);
    const ids = fullScan ? archivedIds() : new Set([
      ...changedProjects,
      ...cached.filter(row => row.snapshot === null).map(row => row.id),
    ]);
    if (fullScan) {
      const present = new Set(ids);
      for (const row of cached) {
        if (!present.has(row.id)) remove.run(archive, row.id);
      }
    }
    for (const id of ids) {
      const project = join(archive, id);
      const taskId = taskProjectId(project);
      if (taskId) {
        const snapshot = readProjectSnapshot(project, taskId, store);
        if (!snapshot.record && !snapshot.editTaskDeleted) {
          const initial = initialProjectStatus(snapshot);
          writeTask(store, taskId, 'initial-status', initial);
          snapshot.record = { kind: 'initial-status', ...initial, pid: null };
        }
        write.run(archive, id, JSON.stringify(snapshot));
      } else {
        remove.run(archive, id);
      }
    }
    return rows.all(archive);
  });
}

function synchronizeProjectIndex(refresh = false) {
  if (!stat(archive)?.isDirectory()) throw new Error('项目归档不可用');
  const store = projectIndex();
  const fullScan = refresh || archiveNeedsScan;
  if (!fullScan && changedProjects.size === 0) {
    const rows = store.rows.all(archive);
    if (!rows.some(row => row.snapshot === null)) return rows;
  }
  const rows = refreshProjectIndex(store, fullScan);
  archiveNeedsScan = false;
  changedProjects.clear();
  return rows;
}

function projectList(snapshots, onStatusCheck) {
  return snapshots.map(snapshot => projectDetails(snapshot, onStatusCheck))
    .sort((a, b) => b.updatedAt - a.updatedAt);
}

export function watchProjectArchive(onUpdate) {
  let watcher;
  let databaseWatcher;
  let flushTimer;
  let reconnectTimer;
  let statusTimer;
  let snapshots;

  function publish() {
    clearTimeout(statusTimer);
    let nextCheck = Infinity;
    const projects = projectList(snapshots, delay => { nextCheck = Math.min(nextCheck, delay); });
    if (Number.isFinite(nextCheck)) {
      // Process exits and manual task deadlines can change status without a file event.
      statusTimer = setTimeout(publish, Math.min(nextCheck, 2 ** 31 - 1)).unref();
    }
    const data = { projects };
    onUpdate(data);
    return data;
  }

  function sync(refresh = false) {
    clearTimeout(flushTimer);
    flushTimer = undefined;
    try {
      snapshots = synchronizeProjectIndex(refresh).map(row => JSON.parse(row.snapshot));
    } catch (error) {
      clearTimeout(statusTimer);
      console.warn('无法同步本地项目索引。', error.message);
      const data = { error: '无法读取项目归档，请检查本机磁盘' };
      onUpdate(data);
      return data;
    }
    return publish();
  }

  function scheduleSync() {
    if (flushTimer) return;
    flushTimer = setTimeout(sync, 150).unref();
  }

  function onArchiveChange(_event, filename) {
    if (filename) {
      const [id, section, ...rest] = filename.split(sep);
      if (!projectName.test(id)) return;
      if (rest.length && section !== editFolder && section !== deliveryFolder) return;
      changedProjects.add(id);
    } else {
      archiveNeedsScan = true;
    }
    scheduleSync();
  }

  function attachWatcher() {
    clearTimeout(reconnectTimer);
    clearTimeout(flushTimer);
    flushTimer = undefined;
    watcher?.close();
    watcher = undefined;
    archiveNeedsScan = true;
    scheduleSync();
    try {
      if (!stat(archive)?.isDirectory()) return;
      watcher = watch(archive, { recursive: true, persistent: false }, onArchiveChange);
      watcher.on('error', retryWatcher);
    } catch (error) {
      retryWatcher(error);
    }
  }

  function retryWatcher(error) {
    watcher?.close();
    watcher = undefined;
    console.warn('项目归档监听暂时不可用。', error.message);
    reconnectTimer = setTimeout(attachWatcher, 5000).unref();
  }

  function retryDatabaseWatcher(error) {
    databaseWatcher?.close();
    databaseWatcher = undefined;
    console.warn('暂时无法监听本地任务库。', error.message);
    setTimeout(attachDatabaseWatcher, 5000).unref();
  }

  function attachDatabaseWatcher() {
    try {
      const store = projectIndex();
      let dataVersion = store.dataVersion.get().data_version;
      // Other processes commit through SQLite's database and journal files.
      databaseWatcher = watch(databaseDirectory, { persistent: false }, (_event, filename) => {
        if (filename && filename !== databaseName && !filename.startsWith(`${databaseName}-`)) return;
        try {
          const next = store.dataVersion.get().data_version;
          if (next !== dataVersion) {
            dataVersion = next;
            scheduleSync();
          }
        } catch {
          scheduleSync();
        }
      });
      databaseWatcher.on('error', retryDatabaseWatcher);
      scheduleSync();
    } catch (error) {
      retryDatabaseWatcher(error);
    }
  }

  // A replaced or remounted archive has a new inode. Check only the root to reattach the watcher.
  watchFile(archive, { interval: 4000, persistent: false }, (current, previous) => {
    if (current.ino !== previous.ino || current.dev !== previous.dev) attachWatcher();
  });
  attachWatcher();
  attachDatabaseWatcher();
  return sync;
}

export function listProjects({ refresh = false } = {}) {
  return projectList(synchronizeProjectIndex(refresh).map(row => JSON.parse(row.snapshot)));
}

export function archivedProject(id) {
  if (typeof id !== 'string' || !projectName.test(id) || id.includes('/') || id.includes('\\')) return null;
  if (!entries(archive).some(entry => entry.name === id && entry.isDirectory())) return null;
  return join(archive, id);
}

export function sectionDirectory(project, section) {
  const name = section === 'edit' ? editFolder : section === 'delivery' ? deliveryFolder : null;
  if (!name) return null;
  const folder = join(project, name);
  return lstatSync(folder, { throwIfNoEntry: false })?.isDirectory() ? folder : null;
}

export function projectIsBusy(id) {
  const project = join(archive, id);
  const taskId = taskProjectId(project);
  if (!taskId) return false;
  const store = projectIndex();
  return writeTransaction(store, () => projectDetails(readProjectSnapshot(project, taskId, store)).busy);
}

export function openableProject(id, version) {
  const folder = archivedProject(id);
  if (!folder) return null;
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
