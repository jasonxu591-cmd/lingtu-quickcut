import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';

const root = mkdtempSync(join(tmpdir(), 'quickcut-video-hall-'));
process.env.WORKFLOW_ARCHIVE = root;
process.env.QUICKCUT_VIDEO_JOBS_ORIGIN = 'http://127.0.0.1:4567';
after(() => rmSync(root, { recursive: true, force: true }));
const { videoJobs, videoJobsRoute } = await import('./video-jobs.mjs');

test('only the Agent can submit, and a local browser action requires the correct origin', async () => {
  const local = 'http://127.0.0.1:4318';
  for (const [origin, status] of [[local, 400], ['https://example.org', 403]]) {
    const request = Object.assign([Buffer.from('{"op":"submit"}')], { method: 'POST', headers: { origin } });
    assert.equal(await videoJobsRoute(request, {}, (_, code) => code, local), status);
  }
});

test('accept, interrupted import, account isolation, preview, a lost response and same-number revision', async () => {
  const id = randomUUID();
  const asset = { id: randomUUID(), name: '../../原片.mp4', size: 3, mime: 'video/mp4',
    sha256: createHash('sha256').update('abc').digest('hex') };
  const job = { id, title: '测试/一', version: 1, state: 'available', platform: 'TikTok US', assets: [asset] };
  let accountId = 101;
  let downloads = 0, writes = 0, uploads = 0;
  const receipts = new Map();
  const run = videoJobs({ credential: () => 'fixture', request: async (address, init) => {
    const url = new URL(address);
    assert.equal(url.origin, process.env.QUICKCUT_VIDEO_JOBS_ORIGIN);
    assert.equal(init.redirect, 'error');
    if (url.searchParams.has('file')) return new Response(++downloads === 1 ? 'bad' : 'abc');
    if (init.method === 'GET') return Response.json({ state: 'enabled', accountId, jobs: [job], job });
    if (url.searchParams.has('upload')) {
      uploads++;
      return Response.json({ id: randomUUID(), size: init.body.size });
    }
    const data = JSON.parse(init.body);
    assert.equal(data.accountId, accountId);
    const key = { id, requestId: data.requestId };
    if (data.op === 'accept') {
      job.version++;
      job.state = 'working';
      return Response.json({ job });
    }
    if (data.op === 'check') return Response.json({ duplicate: false });
    if (data.op === 'receipt') return Response.json(receipts.get(data.requestId) ?? { ...key, found: false });
    assert.equal(data.op, 'deliver');
    receipts.set(data.requestId, { ...key, found: true, no: 12, workVersion: ++writes, files: data.files });
    Object.assign(job, { version: job.version + 1, state: 'submitted', no: 12, workVersion: writes });
    throw new Error('lost response');
  } });
  const doJob = (op, requestId) => run({ op, accountId: 101, id, version: job.version, requestId });
  await doJob('accept');
  await assert.rejects(doJob('import'), /下载不完整/);
  assert.deepEqual(readdirSync(root), []);
  const { job: local } = await doJob('import');
  assert.equal(readdirSync(join(root, local.archive, '01-原素材')).length, 1);
  accountId = 102;
  assert.equal((await run()).jobs[0].archive, undefined);
  await assert.rejects(doJob('inspect'), /账号/);
  accountId = 101;
  const dir = join(root, local.archive, '03-交付', 'latest');
  mkdirSync(dir);
  writeFileSync(join(dir, 'a.mp4'), 'preview');
  writeFileSync(join(dir, '封面-3x4.jpg'), 'cover');
  const copy = value => writeFileSync(join(dir, '发布方案.md'), '## TikTok US\n```text\n' + value + '\n```');
  copy('preview');
  const preview = await doJob('preview');
  copy('updated');
  await assert.rejects(doJob('submit', preview.requestId), /已变化/);
  assert.equal(uploads, 0);
  const { requestId } = await doJob('preview');
  assert.equal((await doJob('submit', requestId)).no, 12);
  assert.equal((await doJob('submit', requestId)).existing, true);
  assert.equal(writes, 1);
  Object.assign(job, { version: job.version + 1, state: 'revision', feedback: '修改标题' });
  assert.equal((await doJob('import')).job.archive, local.archive);
  await assert.rejects(doJob('preview'), /尚未更新/);
  copy('revision');
  const updated = await doJob('submit', (await doJob('preview')).requestId);
  assert.equal(updated.no, 12);
  assert.equal(updated.workVersion, 2);
  assert.equal(downloads, 2);
});

test('Agent and dashboard distinguish current cuts, stale exports, and deleted tasks', async () => {
  const { editTaskEntries } = await import('../dashboard/video-jobs.js');
  const project = {
    title: '实拍', state: 'ready',
    versions: [{ id: 'latest', updatedAt: 20 }],
    delivery: { files: ['latest/test.mp4'], fileTimes: { 'latest/test.mp4': 21 } },
  };
  const entries = editTaskEntries([
    project, { ...project, editTaskDeleted: true },
    { ...project, versions: [{ id: 'latest', updatedAt: 22 }] },
    { ...project, state: 'exporting', exportProgress: { version: 'latest' } },
  ]);
  assert.deepEqual(entries.map(item => item.state), ['exported', 'ready', 'exporting']);
  assert.equal(entries[0].exportedFile, 'latest/test.mp4');
  assert.equal(entries[1].exportedFile, undefined);
});
