import { reviewProject } from './edit-review.mjs';
import { randomUUID } from 'node:crypto';
import { appendFileSync, lstatSync, mkdirSync, readFileSync, readdirSync, realpathSync, renameSync, rmSync, statSync, watch, watchFile, writeFileSync } from 'node:fs';
import { basename, dirname, extname, isAbsolute, join, relative, resolve, sep } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { readProjectFacts } from 'openfilm/kernel/server/project-facts';
import { projectCovers } from './project-covers.mjs';

// Use the same clip timing rules as the pinned OpenFilm Studio.
const { clipSpan, readFilmFile } = await import(new URL(
  './plugins/film/lib/film-doc.mjs', import.meta.resolve('openfilm/package.json'),
));

export const webRoot = fileURLToPath(new URL('../', import.meta.url));
const workflowRoot = resolve(webRoot, '..');
export const archive = resolve(workflowRoot, process.env.WORKFLOW_ARCHIVE ?? '交付目录');
// The index travels with the workflow. Keep separately configured archives isolated.
const archiveKey = archive === join(workflowRoot, '交付目录') ? './交付目录' : archive;
const editFolder = '02-剪辑工程';
const editNotesName = '剪辑记录.md';
const deliveryFolder = '03-交付';
const exportStage = '导出成片';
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
      CREATE TABLE IF NOT EXISTS video_preferences (
        id INTEGER PRIMARY KEY,
        time INTEGER NOT NULL,
        model TEXT NOT NULL,
        tier TEXT NOT NULL
      ) STRICT;
      CREATE TABLE IF NOT EXISTS image_preferences (
        id INTEGER PRIMARY KEY,
        time INTEGER NOT NULL,
        model TEXT NOT NULL,
        quality TEXT NOT NULL,
        resolution TEXT NOT NULL
      ) STRICT;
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
      CREATE TABLE IF NOT EXISTS delivery_notes (
        archive TEXT NOT NULL,
        id TEXT NOT NULL,
        file TEXT NOT NULL,
        note TEXT NOT NULL,
        PRIMARY KEY (archive, id, file)
      ) STRICT;
    `);
    if (archiveKey !== archive) {
      writeTransaction({ db }, () => {
        for (const table of ['projects', 'task_records', 'task_migrations', 'delivery_notes']) {
          db.prepare(`UPDATE OR IGNORE ${table} SET archive = ? WHERE archive = ?`).run(archiveKey, archive);
        }
      });
    }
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
    deliveryNotes: db.prepare('SELECT file, note FROM delivery_notes WHERE archive = ? AND id = ?'),
    writeDeliveryNote: db.prepare(`
      INSERT INTO delivery_notes (archive, id, file, note) VALUES (?, ?, ?, ?)
      ON CONFLICT (archive, id, file) DO UPDATE SET note = excluded.note
    `),
    removeDeliveryNote: db.prepare('DELETE FROM delivery_notes WHERE archive = ? AND id = ? AND file = ?'),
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
  store.writeTask.run(archiveKey, id, kind, state, stage, time, pid);
  if (kind === 'status') store.removeTask.run(archiveKey, id, 'initial-status');
}

function taskProjectId(project) {
  const info = lstatSync(project, { throwIfNoEntry: false, bigint: true });
  // Keep task records attached to the same directory across an in-place rename.
  return info?.isDirectory() ? `${info.ino}:${info.birthtimeNs}` : null;
}

function importLegacyTask(store, project, taskId) {
  if (store.taskMigrated.get(archiveKey, taskId)) return [];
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
  if (!running.length && taskProjectId(project) === taskId) store.finishMigration.run(archiveKey, taskId);
  return running;
}

// Only durable decisions travel with a project. Process IDs and derived initial
// states belong to the local index and must not be replayed after a copy.
function syncTaskState(store, project, id, action) {
  const path = join(project, '.quickcut-task.json');
  let saved = [];
  let videoModel, imageModel;
  let projectId;
  try {
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (info) {
      if (!info.isFile()) throw new Error('任务记录文件异常');
      const data = JSON.parse(readFileSync(path, 'utf8'));
      if (data?.version !== 1 || !Array.isArray(data.records) || !data.records.every(row =>
        (row?.kind === 'deleted' ? row.state === 'deleted' :
          row?.kind === 'status' && ['queued', 'editing', 'paused', 'ready', 'review', 'exported', 'interrupted'].includes(row.state))
        && typeof row.stage === 'string' && Number.isFinite(row.time))) {
        throw new Error('任务记录格式异常');
      }
      saved = data.records;
      if (typeof data.projectId === 'string' && /^[a-f0-9-]{36}$/.test(data.projectId)) projectId = data.projectId;
      imageModel = data.imageModel;
      if (imageModel != null && (typeof imageModel.model !== 'string' || !imageModel.model.trim() ||
          typeof imageModel.quality !== 'string' || !imageModel.quality.trim() || !/^1k$/i.test(imageModel.resolution))) {
        throw new Error('任务图片模型记录异常');
      }
      videoModel = data.videoModel;
      if (videoModel !== undefined && videoModel !== null &&
          (typeof videoModel.model !== 'string' || !videoModel.model.trim() ||
           !['economy', 'balanced', 'quality'].includes(videoModel.priceTier))) {
        throw new Error('任务视频模型记录异常');
      }
    }
  } catch (error) {
    if (action) throw error;
    console.warn('无法读取项目任务记录，暂用本地记录', basename(project), error.code ?? error.name);
    return;
  }
  const durable = () => store.taskRecords.all(archiveKey, id)
    .filter(row => row.kind === 'deleted' || row.kind === 'status')
    .map(({ kind, state, stage, time }) => ({ kind, state, stage, time }))
    .sort((a, b) => a.kind.localeCompare(b.kind));
  const local = durable();
  for (const { kind, state, stage, time } of saved) {
    if (!local.some(row => row.kind === kind && row.time >= time)) {
      writeTask(store, id, kind, { state, stage, time });
    }
  }
  // Explicit null protects tasks created before model preferences existed.
  const firstRead = videoModel === undefined;
  if (firstRead) {
    const created = lstatSync(project).birthtimeMs;
    videoModel = videoPreference(created) ?? null;
    if (!projectId && imageModel === undefined) imageModel = imagePreference(created) ?? null;
  }
  const result = action?.(videoModel, imageModel);
  const records = durable();
  if (!projectId || firstRead || JSON.stringify(records) !== JSON.stringify(saved)) {
    try {
      projectId ??= randomUUID();
      saveProjectData(path, { version: 1, projectId, records, videoModel, imageModel: imageModel ?? null });
    } catch (error) {
      if (action) throw error;
      console.warn('无法备份项目任务记录', basename(project), error.code ?? error.name);
    }
  }
  return action ? result : projectId;
}

function changeTask(project, action, taskId = taskProjectId(project)) {
  if (!taskId) throw new Error('项目归档已移走');
  const id = basename(project);
  const store = projectIndex();
  return writeTransaction(store, () => {
    const running = importLegacyTask(store, project, taskId);
    const result = syncTaskState(store, project, taskId, () => action(store, taskId, running));
    store.write.run(archiveKey, id, null);
    return result;
  });
}

export function invalidateProject(project) {
  try {
    projectIndex().write.run(archiveKey, basename(project), null);
  } catch (error) {
    console.warn('无法更新本地项目索引。', error.message);
  }
}

function appendEditNote(project, state, note) {
  const folder = sectionDirectory(project, 'edit');
  if (!folder) throw new Error('请先创建剪辑工程目录');
  const file = join(folder, editNotesName);
  const summary = note.trim().replace(/\s+/g, ' ');
  const entry = `- ${state === 'exported' ? '导出 · ' : ''}${summary}`;
  let previous;
  try {
    previous = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    previous = '';
  }
  if (previous.trimEnd().split('\n').at(-1) === entry) return;
  const prefix = previous ? (previous.endsWith('\n') ? '' : '\n') : '# 剪辑记录\n\n';
  appendFileSync(file, `${prefix}${entry}\n`, 'utf8');
}

export function markProject(path, state, stage, { note } = {}) {
  const project = projectFor(resolve(workflowRoot, path));
  if (!project || !stat(project)?.isDirectory()) throw new Error('请指定视频项目归档目录');
  if (!['editing', 'paused', 'ready', 'exported'].includes(state)) throw new Error('状态用法：editing | paused | ready | exported');
  if (note !== undefined && !['ready', 'exported'].includes(state)) {
    throw new Error('剪辑更新只在交付预览或成片时登记');
  }
  if (state === 'ready') {
    for (const film of findFilms(project)) reviewProject(film.path, { strict: true });
  }
  changeTask(project, (store, id) => {
    writeTask(store, id, 'status', { state, stage });
    if (note !== undefined) appendEditNote(project, state, note);
  });
}

export function deleteEditTask(project) {
  changeTask(project, (store, id) => writeTask(store, id, 'deleted', { state: 'deleted' }));
}

export function trackProject(output, stage, action, { activeState = 'editing', exclusive = false, ...finish } = {}) {
  const project = projectFor(output);
  const taskId = project && taskProjectId(project);
  if (!taskId) return action(() => {});
  const inEditDirectory = relative(project, output).split(sep)[0] === editFolder;
  const version = activeState === 'exporting' && inEditDirectory
    ? relative(join(project, editFolder), output) || '.'
    : null;
  const operation = `operation-${randomUUID()}${version === null ? '' : `:${version}`}`;
  const started = { state: activeState, stage, time: Date.now(), pid: process.pid };
  changeTask(project, (store, id, legacyOperations) => {
    if (exclusive) {
      const { record, operations } = readTaskRecords(store, id);
      const manual = record?.state === 'editing' && Date.now() - record.time <= manualTimeout;
      if (manual || [...operations, ...legacyOperations].some(item => isRunning(item.pid))) {
        throw new Error('项目正在处理，请稍后再试');
      }
    }
    writeTask(store, id, operation, started);
  }, taskId);
  function reportStage(detail) {
    const nextStage = `${stage} · ${detail}`;
    if (nextStage === started.stage) return;
    try {
      changeTask(project, (store, id) => {
        writeTask(store, id, operation, { ...started, stage: nextStage });
      }, taskId);
      started.stage = nextStage;
    } catch (error) {
      console.warn('无法更新本地任务进度。', error.message);
    }
  }
  function finalize(finalStatus) {
    changeTask(project, (store, id) => {
      if (finalStatus) writeTask(store, id, 'status', finalStatus);
      store.removeTask.run(archiveKey, id, operation);
    }, taskId);
  }
  function succeed(result) {
    const latest = join(project, editFolder, 'latest');
    const done = finish.state ?? ((output === latest || dirname(output) === latest) ? 'ready' : 'queued');
    finalize(finish.persist !== false ? { state: done, stage: finish.stage ?? stage } : null);
    return result;
  }
  function fail(error) {
    finalize({ state: 'interrupted', stage: finish.failureStage?.(error) ?? `${stage}失败` });
    throw error;
  }
  let result;
  try {
    result = action(reportStage);
  } catch (error) {
    return fail(error);
  }
  return result instanceof Promise ? result.then(succeed, fail) : succeed(result);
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

export function findFilms(project) {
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

// Keep notes outside latest so replacing exports or moving the archive preserves them.
const noteFile = '.quickcut-delivery-notes.json';
const noteKey = file => file.split(sep).join('/').normalize('NFC');

function saveProjectNotes(project, notes) {
  saveProjectData(join(project, noteFile), { version: 1, notes: Object.fromEntries(notes) });
}

function saveProjectData(path, data) {
  const temp = path + '.' + randomUUID();
  try {
    writeFileSync(temp, JSON.stringify(data, null, 2) + '\n', { flag: 'wx', mode: 0o600, flush: true });
    renameSync(temp, path);
  } finally {
    rmSync(temp, { force: true });
  }
}

// Called under the index write lock. An empty file of notes records an intentional clear.
function projectNotes(project, taskId, store, editing = false) {
  const rows = store.deliveryNotes.all(archiveKey, taskId);
  const cached = new Map(rows.map(({ file, note }) => [noteKey(file), note]));
  let notes;
  try {
    const path = join(project, noteFile);
    const info = lstatSync(path, { throwIfNoEntry: false });
    if (!info) {
      if (cached.size && !editing) saveProjectNotes(project, cached);
      return cached;
    }
    if (!info.isFile()) throw new Error('成片备注文件异常');
    const data = JSON.parse(readFileSync(path, 'utf8'));
    if (data?.version !== 1 || !data.notes || typeof data.notes !== 'object' || Array.isArray(data.notes)) {
      throw new Error('成片备注格式异常');
    }
    notes = new Map(Object.entries(data.notes));
    for (const note of notes.values()) {
      if (typeof note !== 'string' || !note || note.length > 120 || /[\r\n]/.test(note)) {
        throw new Error('成片备注内容异常');
      }
    }
  } catch (error) {
    if (editing) throw error;
    console.warn('无法同步成片备注，暂用本地记录', basename(project), error.code ?? error.name);
    return cached;
  }
  // Rebuild the local mirror when a project arrives under a new path or inode.
  const local = new Map(rows.map(({ file, note }) => [file, note]));
  for (const file of local.keys()) {
    if (!notes.has(file)) store.removeDeliveryNote.run(archiveKey, taskId, file);
  }
  for (const [file, note] of notes) {
    if (local.get(file) !== note) store.writeDeliveryNote.run(archiveKey, taskId, file, note);
  }
  return notes;
}

export function setDeliveryNote(id, file, note) {
  const project = archivedProject(id);
  const directory = project && sectionDirectory(project, 'delivery');
  if (!directory || !deliveryVideo(directory, file)) return false;
  const taskId = taskProjectId(project);
  if (!taskId) return false;
  const store = projectIndex();
  return writeTransaction(store, () => {
    const notes = projectNotes(project, taskId, store, true);
    file = noteKey(file);
    if (note) {
      notes.set(file, note);
      store.writeDeliveryNote.run(archiveKey, taskId, file, note);
    } else {
      notes.delete(file);
      store.removeDeliveryNote.run(archiveKey, taskId, file);
    }
    store.write.run(archiveKey, id, null);
    saveProjectNotes(project, notes);
    return true;
  });
}

export function publicationPlan(folder) {
  if (!folder || !lstatSync(folder, { throwIfNoEntry: false })?.isDirectory()) return null;
  for (const name of ['发布方案.md', '发布计划.md']) {
    const file = join(folder, name);
    if (lstatSync(file, { throwIfNoEntry: false })?.isFile()) return file;
  }
  return null;
}

function editNotesFile(folder) {
  if (!folder) return null;
  const file = join(folder, editNotesName);
  return lstatSync(file, { throwIfNoEntry: false })?.isFile() ? file : null;
}

function reviewPublicationPlan(edit, delivery, version) {
  return publicationPlan(edit) ??
    (delivery && publicationPlan(join(delivery, version === '.' ? 'latest' : version)));
}

function coverDetails(directory) {
  return projectCovers(directory).map(({ id, label, revision }) => ({ id, label, revision }));
}

function findDelivery(directory, notes) {
  const files = deliveryVideos(directory).flatMap(file => {
    const info = lstatSync(file.path, { throwIfNoEntry: false });
    return info?.isFile() ? [{ id: file.id, time: info.mtimeMs }] : [];
  });
  const folders = new Set(files.map(file => dirname(file.id)));
  return {
    count: files.length,
    files: files.map(file => file.id),
    fileTimes: Object.fromEntries(files.map(file => [file.id, file.time])),
    notes: Object.fromEntries(files.filter(({ id }) => notes.has(noteKey(id))).map(({ id }) => [id, notes.get(noteKey(id))])),
    artifacts: Object.fromEntries([...folders].map(folder => {
      const path = join(directory, folder);
      return [folder, { covers: coverDetails(path), hasPublicationPlan: Boolean(publicationPlan(path)) }];
    })),
    updatedAt: Math.max(0, ...files.map(file => file.time)) || stat(directory)?.mtimeMs || 0,
  };
}

function readTaskRecords(store, id) {
  const rows = store.taskRecords.all(archiveKey, id);
  return {
    record: rows.find(row => row.kind === 'status') ?? rows.find(row => row.kind === 'initial-status') ?? null,
    editTaskDeleted: rows.some(row => row.kind === 'deleted'),
    operations: rows.filter(row => row.kind.startsWith('operation-')),
  };
}

function readProjectSnapshot(project, taskId, store) {
  const legacyOperations = importLegacyTask(store, project, taskId);
  const projectId = syncTaskState(store, project, taskId);
  const { record, editTaskDeleted, operations } = readTaskRecords(store, taskId);
  const films = findFilms(project);
  const latest = join(project, editFolder, 'latest');
  const current = films.some(film => film.path === latest || dirname(film.path) === latest);
  const filmTime = Math.max(0, ...films.map(film => film.time));
  const edit = sectionDirectory(project, 'edit');
  const results = sectionDirectory(project, 'delivery');
  const delivery = results ? findDelivery(results, projectNotes(project, taskId, store)) : null;
  return {
    id: basename(project),
    taskId,
    projectId,
    record,
    editTaskDeleted,
    operations: [...operations, ...legacyOperations].sort((a, b) => b.time - a.time),
    current,
    filmTime,
    projectTime: stat(project)?.mtimeMs ?? 0,
    hasEditDirectory: Boolean(edit),
    hasEditNotes: Boolean(editNotesFile(edit)),
    delivery,
    versions: films.map(film => {
      const id = relative(join(project, editFolder), film.path);
      return {
        id,
        label: film.path === join(project, editFolder) ? '历史工程' : basename(film.path),
        updatedAt: film.time,
        expectedDuration: expectedDuration(film.path),
        covers: coverDetails(film.path),
        hasPublicationPlan: Boolean(reviewPublicationPlan(film.path, results, id)),
      };
    }),
  };
}

function initialProjectStatus({ current, filmTime, projectTime, versions }) {
  if (versions.length) {
    return { state: 'ready', stage: current ? '工程已就绪' : '历史工程可打开', time: filmTime };
  }
  return { state: 'queued', stage: '暂无剪辑工程', time: projectTime };
}

function projectDetails(snapshot, onStatusCheck) {
  const { id, editTaskDeleted, operations, filmTime, hasEditDirectory, hasEditNotes, delivery, versions } = snapshot;
  // The saved initial state describes discovery; later file changes can still alter the default.
  const record = snapshot.record?.kind === 'initial-status' ? null : snapshot.record;
  const running = operations.filter(operation => isRunning(operation.pid));
  const active = running.find(operation => operation.state === 'exporting') ?? running[0];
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
  const exportProgress = active?.state === 'exporting' ? {
    version: active.kind?.match(/^operation-[^:]+:(.*)$/s)?.[1] ?? null,
    retry: status.state === 'interrupted' && status.stage.startsWith(exportStage),
    previousTime: status.time,
  } : null;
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
    stage: status.state === 'exporting' ? status.stage.replace(/^导出成片 · /, '') : status.stage,
    exportProgress,
    canRetryExport: status.state === 'interrupted' && status.stage.startsWith(exportStage),
    updatedAt: status.time,
    thumbnailRevision: Math.max(filmTime, status.time),
    hasEditDirectory,
    hasEditNotes,
    editTaskDeleted: Boolean(editTaskDeleted),
    delivery,
    busy: status.state === 'editing' || status.state === 'exporting',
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

// Cross-volume copies change directory IDs. Match only a unique portable ID
// whose previous directory is gone. Never borrow state from a live sibling copy.
function relocateIndex(store, cached, directories) {
  const live = new Set(directories.values());
  const missing = new Map();
  for (const row of cached) {
    const previous = JSON.parse(row.snapshot);
    if (!previous?.projectId || live.has(previous.taskId)) continue;
    missing.set(previous.projectId, missing.has(previous.projectId) ? null : previous.taskId);
  }
  if (!missing.size) return;
  const arrivals = new Map();
  for (const [name, id] of directories) {
    const path = join(archive, name, '.quickcut-task.json');
    try {
      if (!id || !lstatSync(path, { throwIfNoEntry: false })?.isFile()) continue;
      const { projectId, version } = JSON.parse(readFileSync(path, 'utf8'));
      if (version === 1 && missing.get(projectId)) {
        arrivals.set(projectId, arrivals.has(projectId) ? null : id);
      }
    } catch {
      // The normal scan handles invalid files without overwriting them.
    }
  }
  for (const [projectId, id] of arrivals) {
    if (!id) continue;
    const old = missing.get(projectId);
    for (const table of ['task_migrations', 'delivery_notes', 'task_records']) {
      const filter = table === 'task_records' ? " AND kind NOT LIKE 'operation-%'" : '';
      store.db.prepare(`UPDATE OR IGNORE ${table} SET id = ? WHERE archive = ? AND id = ?${filter}`)
        .run(id, archiveKey, old);
    }
  }
}

function refreshProjectIndex(store, fullScan) {
  const { rows, write, remove } = store;
  // Take the write lock before reading the archive so a CLI invalidation cannot be overwritten.
  return writeTransaction(store, () => {
    const cached = rows.all(archiveKey);
    const ids = fullScan ? archivedIds() : new Set([
      ...changedProjects,
      ...cached.filter(row => row.snapshot === null).map(row => row.id),
    ]);
    const directories = new Map(Array.from(ids, id => [id, taskProjectId(join(archive, id))]));
    if (fullScan) {
      relocateIndex(store, cached, directories);
      const present = new Set(ids);
      for (const row of cached) {
        if (!present.has(row.id)) remove.run(archiveKey, row.id);
      }
    }
    for (const [id, taskId] of directories) {
      const project = join(archive, id);
      if (taskId) {
        const snapshot = readProjectSnapshot(project, taskId, store);
        if (!snapshot.record && !snapshot.editTaskDeleted) {
          const initial = initialProjectStatus(snapshot);
          writeTask(store, taskId, 'initial-status', initial);
          snapshot.record = { kind: 'initial-status', ...initial, pid: null };
        }
        write.run(archiveKey, id, JSON.stringify(snapshot));
      } else {
        remove.run(archiveKey, id);
      }
    }
    return rows.all(archiveKey);
  });
}

function synchronizeProjectIndex(refresh = false) {
  if (!stat(archive)?.isDirectory()) throw new Error('项目归档不可用');
  const store = projectIndex();
  const fullScan = refresh || archiveNeedsScan;
  if (!fullScan && changedProjects.size === 0) {
    const rows = store.rows.all(archiveKey);
    if (!rows.some(row => row.snapshot === null)) return rows;
  }
  const rows = refreshProjectIndex(store, fullScan);
  archiveNeedsScan = false;
  changedProjects.clear();
  return rows;
}

function projectList(snapshots, onStatusCheck) {
  const orderTime = project => project.exportProgress?.previousTime ?? project.updatedAt;
  return snapshots.map(snapshot => projectDetails(snapshot, onStatusCheck))
    .sort((a, b) => orderTime(b) - orderTime(a));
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

export function archivedPublicationPlan(id, version, file) {
  const project = archivedProject(id);
  if (!project) return null;
  const delivery = sectionDirectory(project, 'delivery');
  if (file !== null) {
    const video = delivery && deliveryVideo(delivery, file);
    if (!video) return null;
    const finalized = publicationPlan(dirname(video.path));
    if (finalized) return finalized;
  }
  const edit = openableProject(id, version);
  if (!edit) return null;
  const versionId = relative(realpathSync(sectionDirectory(project, 'edit')), edit);
  return reviewPublicationPlan(edit, delivery, versionId);
}

export function archivedEditNotes(id) {
  const project = archivedProject(id);
  return project ? editNotesFile(sectionDirectory(project, 'edit')) : null;
}

export function projectExportTarget(id, version, revision) {
  const project = archivedProject(id);
  const path = project && version !== null && openableProject(id, version);
  if (!path) return { status: 404, error: '工程已移走，请刷新任务' };
  const taskId = taskProjectId(project);
  if (!taskId) return { status: 404, error: '项目归档已移走' };
  const store = projectIndex();
  const details = writeTransaction(store, () => projectDetails(readProjectSnapshot(project, taskId, store)));
  const film = details.versions.find(item => item.id === version);
  if (!film || film.updatedAt !== revision) return { status: 409, error: '工程已更新，请预览当前版本后再导出' };
  if (details.editTaskDeleted || (details.state !== 'ready' && !details.canRetryExport)) {
    return { status: 409, error: '请在工程待确认时导出' };
  }

  const group = version.startsWith(`latest${sep}`) ? basename(version) : '';
  const folder = group ? join('latest', group) : 'latest';
  const videos = details.delivery?.files.filter(file => dirname(file) === folder) ?? [];
  if (videos.some(file => details.delivery.fileTimes[file] >= revision)) {
    return { status: 409, error: '当前版本已导出，请在成品库查看' };
  }
  const delivery = join(project, deliveryFolder, folder);
  const plan = publicationPlan(path) ?? publicationPlan(delivery);
  if (!plan) return { status: 409, error: '请先为当前版本准备发布方案，再确认导出' };
  if (videos.length > 1) return { status: 409, error: '当前交付目录有多条旧成片，请先整理成片再重试' };
  return { project, path, trackingPath: film.path, delivery, plan, revision, duration: film.expectedDuration, group, previous: videos[0], stage: exportStage };
}

// The preference in effect when the archive directory was created stays with the task.
export function videoPreference(time = Date.now()) {
  const { db } = projectIndex();
  return db.prepare('SELECT model, tier AS priceTier FROM video_preferences WHERE time <= ? ORDER BY time DESC, id DESC LIMIT 1').get(time);
}

export function saveVideoPreference(spec, initial = false) {
  const store = projectIndex();
  return writeTransaction(store, () => {
    const current = videoPreference();
    if (current && (initial || (current.model === spec.model && current.priceTier === spec.priceTier))) return current;
    store.db.prepare('INSERT INTO video_preferences (time, model, tier) VALUES (?, ?, ?)').run(Date.now(), spec.model, spec.priceTier);
    return spec;
  });
}

export function imagePreference(time = Date.now()) {
  return projectIndex().db.prepare('SELECT model, quality, resolution FROM image_preferences WHERE time <= ? ORDER BY time DESC, id DESC LIMIT 1').get(time);
}

export function saveImagePreference(spec, initial = false) {
  const store = projectIndex();
  return writeTransaction(store, () => {
    const current = imagePreference();
    if (current && (initial || (current.model === spec.model && current.quality === spec.quality &&
        current.resolution === spec.resolution))) return current;
    store.db.prepare('INSERT INTO image_preferences (time, model, quality, resolution) VALUES (?, ?, ?, ?)')
      .run(Date.now(), spec.model, spec.quality, spec.resolution);
    return spec;
  });
}

export function taskVideoPreference(path) {
  return taskModelPreference(path, 'video-model');
}

export function taskDirectory(path) {
  const project = projectFor(resolve(workflowRoot, path));
  const info = project && lstatSync(project, { throwIfNoEntry: false });
  if (!info?.isDirectory()) throw new Error('请指定视频项目归档目录');
  return project;
}

export function taskModelPreference(path, kind) {
  const project = taskDirectory(path);
  const store = projectIndex();
  const spec = writeTransaction(store, () => syncTaskState(store, project, taskProjectId(project),
    (video, image) => kind === 'image-model' ? image : video));
  if (!spec) throw new Error('该任务没有记录默认模型，请核对原任务的模型或由用户指定');
  return kind === 'image-model' ? { ...spec } : { ...spec, resolution: '720P' };
}
