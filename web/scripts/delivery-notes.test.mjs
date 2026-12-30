import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

const web = fileURLToPath(new URL('../', import.meta.url));
const file = 'latest/视频.mp4';
const id = '20261219_口播';
const other = '20261219_同名视频';

function workspace(t, parent) {
  const root = realpathSync(mkdtempSync(join(parent, 'quickcut-notes-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'web/scripts'), { recursive: true });
  for (const name of ['project-status', 'project-covers', 'edit-review', 'common']) {
    const script = 'scripts/' + name + '.mjs';
    cpSync(join(web, script), join(root, 'web', script));
  }
  symlinkSync(resolve(web, 'node_modules'), join(root, 'web/node_modules'), 'junction');
  return root;
}

async function load(root) {
  const previous = process.env.WORKFLOW_ARCHIVE;
  delete process.env.WORKFLOW_ARCHIVE;
  try {
    return await import(pathToFileURL(join(root, 'web/scripts/project-status.mjs')));
  } finally {
    if (previous !== undefined) process.env.WORKFLOW_ARCHIVE = previous;
  }
}

test('legacy notes follow a renamed archive and copied project without the original database', async t => {
  const source = workspace(t, process.env.QUICKCUT_TEST_PARENT || tmpdir());
  const target = workspace(t, tmpdir());
  const first = await load(source);
  for (const name of [id, other]) {
    const dir = join(first.archive, name, '03-交付');
    mkdirSync(join(dir, 'latest'), { recursive: true });
    writeFileSync(join(dir, file), '');
  }
  first.listProjects();
  const info = statSync(join(first.archive, id), { bigint: true });
  const db = new DatabaseSync(join(source, '.workflow/projects.sqlite'));
  db.prepare('INSERT INTO delivery_notes VALUES (?, ?, ?, ?)').run('./交付目录',
    `${info.ino}:${info.birthtimeNs}`, file, '1219 官号');
  db.close();
  const notes = (api, name) => api.listProjects({ refresh: true }).find(p => p.id === name).delivery.notes;
  assert.deepEqual(notes(first, id), { [file]: '1219 官号' });
  assert.deepEqual(notes(first, other), {});
  const moved = join(source, '换位置');
  renameSync(first.archive, moved);
  const relocated = workspace(t, resolve(source, '..'));
  renameSync(moved, join(relocated, '交付目录'));
  const relocatedApi = await load(relocated);
  assert.deepEqual(notes(relocatedApi, id), { [file]: '1219 官号' });
  renameSync(relocatedApi.archive, moved);
  cpSync(moved, join(target, '交付目录'), { recursive: true });
  const second = await load(target);
  assert.deepEqual(notes(second, id), { [file]: '1219 官号' });
  assert.deepEqual(notes(second, other), {});
  assert.equal(second.setDeliveryNote(id, file, '个人号'), true);
  const renamed = '20261220_改名';
  renameSync(join(second.archive, id), join(second.archive, renamed));
  assert.deepEqual(notes(second, renamed), { [file]: '个人号' });
  const sidecar = join(second.archive, renamed, '.quickcut-delivery-notes.json');
  rmSync(sidecar);
  assert.deepEqual(notes(second, renamed), { [file]: '个人号' });
  assert.equal(second.setDeliveryNote(renamed, file, ''), true);
  cpSync(join(second.archive, renamed), join(moved, id), { recursive: true });
  renameSync(moved, first.archive);
  assert.deepEqual(notes(first, id), {});
  writeFileSync(sidecar, '{');
  assert.throws(() => second.setDeliveryNote(renamed, file, '新标签'));
  assert.equal(readFileSync(sidecar, 'utf8'), '{');
});

test('deleted tasks stay hidden and paused tasks retain their stage after a move', async t => {
  const first = await load(workspace(t, process.env.QUICKCUT_TEST_PARENT || tmpdir()));
  const second = await load(workspace(t, tmpdir()));
  const project = join(first.archive, id);
  mkdirSync(join(project, '03-交付/latest'), { recursive: true });
  writeFileSync(join(project, '03-交付', file), '');
  mkdirSync(join(first.archive, other));
  first.listProjects();
  first.setDeliveryNote(id, file, '保留成片');
  first.deleteEditTask(project);
  first.markProject(join(first.archive, other), 'paused', '等待确认');
  // A pre-upgrade database has no portable deletion record yet.
  const marker = join(project, '.quickcut-task.json');
  assert.ok(JSON.parse(readFileSync(marker)).records.some(row => row.kind === 'deleted'));
  rmSync(marker);
  first.listProjects({ refresh: true });
  cpSync(first.archive, second.archive, { recursive: true });
  for (let i = 0; i < 2; i++) {
    const projects = second.listProjects({ refresh: true });
    const hidden = projects.find(p => p.id === id);
    assert.equal(hidden.editTaskDeleted, true);
    assert.equal(hidden.delivery.notes[file], '保留成片');
    const paused = projects.find(p => p.id === other);
    assert.equal(paused.editTaskDeleted, false);
    assert.equal(paused.state, 'paused');
    assert.equal(paused.stage, '等待确认');
  }
});

test('a copy retains the original video selection, including an explicitly unknown model', async t => {
  const first = await load(workspace(t, process.env.QUICKCUT_TEST_PARENT || tmpdir()));
  const second = await load(workspace(t, tmpdir()));
  mkdirSync(join(first.archive, other), { recursive: true });
  first.listProjects();
  const selected = { model: 'test-first', priceTier: 'balanced' };
  first.saveVideoPreference(selected);
  await new Promise(resolve => setTimeout(resolve, 20));
  mkdirSync(join(first.archive, id));
  assert.deepEqual(first.taskVideoPreference(join(first.archive, id)), { ...selected, resolution: '720P' });
  second.saveVideoPreference({ model: 'test-next', priceTier: 'quality' });
  cpSync(first.archive, second.archive, { recursive: true });
  second.listProjects();
  assert.deepEqual(second.taskVideoPreference(join(second.archive, id)), { ...selected, resolution: '720P' });
  assert.throws(() => second.taskVideoPreference(join(second.archive, other)), /没有记录/);
});

test('upgrade converts the old absolute archive key and survives a second startup', async t => {
  const root = workspace(t, process.env.QUICKCUT_TEST_PARENT || tmpdir());
  const folder = join(root, '交付目录');
  const project = join(folder, id);
  mkdirSync(project, { recursive: true });
  mkdirSync(join(root, '.workflow'));
  const info = statSync(project, { bigint: true });
  const db = new DatabaseSync(join(root, '.workflow/projects.sqlite'));
  db.exec('CREATE TABLE task_records (archive TEXT, id TEXT, kind TEXT, state TEXT, stage TEXT, time REAL, pid INTEGER, PRIMARY KEY (archive, id, kind))');
  db.prepare('INSERT INTO task_records VALUES (?, ?, ?, ?, ?, ?, NULL)').run(folder,
    `${info.ino}:${info.birthtimeNs}`, 'deleted', 'deleted', '', Date.now());
  const api = await load(root);
  assert.equal(api.listProjects()[0].editTaskDeleted, true);
  assert.equal(db.prepare('SELECT archive FROM task_records').get().archive, './交付目录');
  db.close();
  const copy = workspace(t, tmpdir());
  cpSync(folder, join(copy, '交付目录'), { recursive: true });
  cpSync(join(root, '.workflow'), join(copy, '.workflow'), { recursive: true });
  assert.equal((await load(copy)).listProjects()[0].editTaskDeleted, true);
  const moved = new DatabaseSync(join(copy, '.workflow/projects.sqlite'));
  assert.equal(moved.prepare('SELECT count(*) AS n FROM task_records').get().n, 1);
  moved.close();
});

test('task defaults stay independent and older tasks do not inherit later image choices', async t => {
  const api = await load(workspace(t, tmpdir()));
  const dir = join(api.archive, id);
  const old = join(api.archive, other);
  const image = { model: 'photo', resolution: '1k', quality: 'auto' };
  const video = { model: 'movie', priceTier: 'economy' };
  api.saveVideoPreference(video);
  api.saveImagePreference(image);
  mkdirSync(dir, { recursive: true });
  mkdirSync(old);
  writeFileSync(join(old, '.quickcut-task.json'), JSON.stringify({ version: 1, videoModel: video, records: [] }));
  assert.throws(() => api.taskModelPreference(old, 'image-model'), /没有记录/);
  assert.deepEqual(api.taskVideoPreference(old), { ...video, resolution: '720P' });
  assert.deepEqual(api.taskModelPreference(dir, 'image-model'), image);
  api.saveImagePreference({ ...image, quality: 'high' });
  api.saveVideoPreference({ ...video, priceTier: 'balanced' });
  assert.deepEqual(api.taskModelPreference(dir, 'image-model'), image);
  assert.deepEqual(api.taskVideoPreference(dir), { ...video, resolution: '720P' });
});
