import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { mkdtempSync, mkdirSync, writeFileSync, cpSync, rmSync, symlinkSync, existsSync } from 'node:fs';
import { pathToFileURL, fileURLToPath } from 'node:url';

test('审片邀请、同步去重、旧版意见、确认锁定、交付回执与撤销', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'qc-screen-'));
  t.after(() => rmSync(root, { force: true, recursive: true }));
  const web = fileURLToPath(new URL('../', import.meta.url));
  cpSync(join(web, 'scripts'), join(root, 'web/scripts'), { recursive: true });
  for (const name of ['dashboard', 'node_modules'])
    symlinkSync(join(web, name), join(root, 'web', name), 'junction');
  const id = '20270102_审片用例',
    project = join(root, '交付目录', id),
    film = join(project, '02-剪辑工程/latest'),
    out = join(project, '03-交付/latest');
  for (const dir of [film, out]) mkdirSync(dir, { recursive: true });
  const movie = join(out, 'test.mp4');
  const make = (color) =>
    execFileSync('ffmpeg', [
      '-y',
      '-v',
      'error',
      '-f',
      'lavfi',
      '-i',
      'color=' + color + ':s=320x240:d=2',
      '-c:v',
      'libx264',
      movie,
    ]);
  const timeline = join(film, 'film.html');
  const html =
    '<!doctype html><meta name="viewport" content="width=320,height=240"><body><section><video id="a" src="a.mp4#t=0,2"></video></section></body>';
  writeFileSync(timeline, html);
  make('blue');
  cpSync(movie, join(film, 'a.mp4'));
  make('red');
  writeFileSync(join(out, '封面.png'), 'test');
  writeFileSync(join(out, '发布方案.md'), '## 抖音\n```text\n验收\n```\n');
  process.env.WORKFLOW_ARCHIVE = join(root, '交付目录');
  process.env.QUICKCUT_REVIEW_ORIGIN = 'http://127.0.0.1:40123';
  process.env.QUICKCUT_REVIEW_TEST_KEY = 'test';
  const load = (name) => import(pathToFileURL(join(root, 'web/scripts', name + '.mjs')));
  const { review, reviewSummary } = await load('private-review');
  const { feedbackCommand } = await load('frame-feedback');
  const call = (action, args = {}) => review(id, 'latest', { ...args, action });
  let row,
    tokenHash,
    sent = 0;
  t.mock.method(globalThis, 'fetch', async (url, { body, headers }) => {
    assert.ok(url.startsWith(process.env.QUICKCUT_REVIEW_ORIGIN + '/api/agent/'));
    assert.equal(headers.Authorization, 'Bearer test');
    if (url.endsWith('/media')) return Response.json({ id: randomUUID() });
    if (url.endsWith('/check')) return Response.json({ matches: [] });
    const input = JSON.parse(body);
    if (input.action === 'create') {
      tokenHash = input.tokenHash;
      row = {
        id: input.id,
        round: 1,
        revision: 1,
        comments: [],
        state: 'review',
        rounds: [{ ...input.source, comments: [] }],
      };
    }
    if (input.action === 'revise') {
      row.rounds.push({ ...input.source, comments: [] });
      row.revision++;
      row.round++;
      row.comments = [];
      row.state = 'review';
    }
    if (input.action === 'deliver') {
      sent++;
      row.state = 'delivered';
      row.revision++;
      row.delivery = { target: input.target };
      return Response.json({ ok: true });
    }
    if (input.action === 'revoke') {
      row.state = 'revoked';
      row.revision++;
    }
    return Response.json(row);
  });
  const first = await call('create', { ...(await call('plan')), days: 7, qr: true });
  assert.match(first.qr, /^data:image\/png/);
  assert.equal(createHash('sha256').update(first.link.split('#')[1]).digest('hex'), tokenHash);
  row.state = 'changes';
  row.revision++;
  row.comments = row.rounds[0].comments = [
    {
      id: randomUUID(),
      note: '上移',
      time: 0.5,
      created: new Date().toISOString(),
      box: { x: 0.1, y: 0.4, w: 0.4, h: 0.1 },
    },
  ];
  await call('sync');
  await call('sync');
  const list = () => feedbackCommand(project, film, 'latest').items;
  assert.equal(list().length, 1);
  assert(existsSync(list()[0].image));
  assert.equal(list()[0].pixels.w, 128);
  const target = 'review000001';
  await assert.rejects(call('preview', { target }), /客户确认/);
  writeFileSync(timeline, html + '\n');
  make('green');
  const update = await call('revise', { ...(await call('plan')), id: row.id, revision: row.revision });
  assert.equal(update.link, first.link);
  assert(list()[0].stale);
  row.state = 'approved';
  row.revision++;
  const preview = await call('preview', { target });
  await assert.rejects(call('deliver', { ...preview, target: 'review000002' }), /重新预览/);
  assert.equal(sent, 0);
  const done = await call('deliver', preview);
  assert.equal(done.state, 'delivered');
  assert.equal(sent, 1);
  await assert.rejects(call('deliver', preview), /客户确认/);
  await call('revoke', { id: row.id });
  assert.equal(reviewSummary(id, 'latest').state, 'revoked');
  assert.equal((await call('sync')).link, undefined);
});
