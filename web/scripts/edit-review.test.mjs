import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { execFileSync } from 'node:child_process';
import { cleanStaleMediaIndex, findMissingMedia, inspectTimeline, reviewFilm, reviewSummary } from './edit-review.mjs';

function temp(t) {
  const folder = mkdtempSync(join(tmpdir(), 'quickcut-review-'));
  t.after(() => rmSync(folder, { recursive:true, force:true }));
  return folder;
}

test('变速剪口、停用片段和相邻音轨，保留工程原文', t => {
  const folder = temp(t);
  const file = join(folder, 'film.html');
  const html = `<!doctype html><html><head><meta name="viewport" content="width=640, height=360"></head><body>
    <section><video id="a" src="a.mp4#t=0,4" speed="2" muted></video>
    <video id="b" src="b.mp4#t=0,2" at="2" muted></video>
    <video id="off" src="a.mp4#t=0,1" at="5" disabled></video></section>
    <section><audio id="v1" src="v.wav#t=0,2"></audio><audio id="v2" src="v.wav#t=2,4" at="2"></audio></section>
    </body></html>`;
  writeFileSync(file, html);
  assert.deepEqual(inspectTimeline(folder), {pictures:2, audioClips:2, cuts:[0,2], notes:[]});
  assert.equal(readFileSync(file,'utf8'), html);
  writeFileSync(file, html.replace('at="2" muted', 'at="3" muted'));
  assert.match(inspectTimeline(folder).notes.join(''), /2\.000–3\.000/);
});

test('逐帧识别黑场并测量音轨，检测失败不能报零疑点', async t => {
  const file = join(temp(t), 'black.mp4');
  execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','color=black:s=320x240:r=24',
    '-f','lavfi','-i','sine=frequency=440:sample_rate=48000','-t','2','-c:v','libx264','-c:a','aac',file]);
  const result = await reviewFilm(file, '24/1');
  assert.deepEqual(result.warnings, []);
  assert.ok(result.findings.some(f => f.kind === 'dark' && f.from === 0 && f.to >= 1.9));
  assert.ok(Number(result.audio.integratedLUFS) < 0 && Number(result.audio.truePeakDBTP) < 0);
  const failed = await reviewFilm(file, '0/0');
  assert.equal(failed.findings, null);
  assert.match(reviewSummary(failed), /未完成/);
});

test('缺失本地媒体拦截与清理过期 media.json 记录', t => {
  const folder = temp(t);
  mkdirSync(join(folder, 'assets'), { recursive: true });
  mkdirSync(join(folder, '.openfilm'), { recursive: true });
  writeFileSync(join(folder, 'assets', 'ok.mp4'), '');
  writeFileSync(join(folder, 'film.html'), `<!doctype html><html><head><meta name="viewport" content="width=640, height=360"></head><body>
    <section><iframe id="hook" src="hook-intro.html#t=0,3"></iframe></section>
    <section><video id="v1" src="assets/ok.mp4#t=0,2" muted></video></section>
    <section><audio id="a0" src="assets/hook-vo.wav#t=0,3"></audio></section>
    <section><audio id="off" src="assets/ignored.wav#t=0,1" disabled></audio></section>
  </body></html>`);
  assert.deepEqual(findMissingMedia(folder), ['hook-intro.html', 'assets/hook-vo.wav']);

  writeFileSync(join(folder, '.openfilm', 'media.json'), JSON.stringify({
    version: 1,
    files: {
      'assets/ok.mp4': { fp: '1', size: 0, kind: 'video' },
      'assets/old-deleted.wav': { fp: '2', size: 10, kind: 'audio', gone: 12345 },
      'assets/hook-vo.wav': { fp: '3', size: 10, kind: 'audio', gone: 12345 },
    },
  }));
  assert.equal(cleanStaleMediaIndex(folder), 1);
  const after = JSON.parse(readFileSync(join(folder, '.openfilm', 'media.json'), 'utf8'));
  assert.ok('assets/ok.mp4' in after.files);
  assert.ok(!('assets/old-deleted.wav' in after.files));
  assert.ok('assets/hook-vo.wav' in after.files);
});
