import assert from 'node:assert/strict';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';
import { hasAppleTimingConflict, installRenderFixes } from './install-openfilm-render.mjs';

const pkg = new URL(import.meta.resolve('openfilm/package.json'));
const lib = 'plugins/film/lib/';

test('只识别已验证的 Apple Silicon 与 FFmpeg 组合', () => {
  const banner = 'ffmpeg version 9.0.1 Copyright (c)';
  assert.ok(hasAppleTimingConflict(banner, 'darwin', 'arm64'));
  for (const text of ['', 'write EPIPE', 'ffmpeg version 9.0.10 ', 'ffmpeg version 9.1 ']) {
    assert.equal(hasAppleTimingConflict(text, 'darwin', 'arm64'), false);
  }
  assert.equal(hasAppleTimingConflict(banner, 'win32', 'arm64'), false);
  assert.equal(hasAppleTimingConflict(banner, 'darwin', 'x64'), false);
});

test('重复安装不改动已修复文件，拒绝未知版本和不匹配的实现', t => {
  const dir = mkdtempSync(join(tmpdir(), 'quickcut-install-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const fixture = pathToFileURL(join(dir, 'package.json'));
  const files = ['package.json', 'src/encoders.mjs', lib + 'render.mjs',
    lib + 'surface-encoder.mjs', lib + 'film-command.mjs'];
  for (const file of files) {
    mkdirSync(new URL('.', new URL(file, fixture)), { recursive: true });
    copyFileSync(new URL(file, pkg), new URL(file, fixture));
  }
  const contents = () => files.map(file => readFileSync(new URL(file, fixture), 'utf8'));
  const installed = contents();
  installRenderFixes(fixture);
  assert.deepEqual(contents(), installed);
  writeFileSync(new URL(lib + 'render.mjs', fixture), 'unexpected');
  assert.throws(() => installRenderFixes(fixture), /渲染实现变化/);
  writeFileSync(fixture, '{"version":"different"}');
  assert.throws(() => installRenderFixes(fixture), /版本变化/);
});

// Opt in on a machine with the rendering browser and FFmpeg installed.
// This exercises the actual pinned engine, never an archive or the task index.
const integration = { skip: process.env.QUICKCUT_RENDER_TEST !== '1' };
function makeFilm(t, duration = 2) {
  const folder = mkdtempSync(join(tmpdir(), 'quickcut-render-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  const header = '<!doctype html><meta name="viewport" content="width=1440,height=1080">';
  writeFileSync(join(folder, 'film.html'), header +
    `<body><section><iframe id="page" src="card.html#t=0,${duration}"></iframe></section></body>`);
  writeFileSync(join(folder, 'card.html'), header + `
    <body style="margin:0;background:#222"><canvas width="1440" height="1080"></canvas>
    <script>
    const ctx = document.querySelector('canvas').getContext('2d');
    window.film = {duration:${duration}, frame(t) {
      ctx.fillStyle='#404040'; ctx.fillRect(0,0,1440,1080);
      ctx.fillStyle='#eee'; ctx.fillRect(100+Math.floor(t*12)*16,240,480,640);
    }};
    </script>`);
  return folder;
}

test('强制一次表面回退，摘要和机器计时均覆盖两次尝试', integration, async t => {
  const { render } = await import(new URL(lib + 'render.mjs', pkg));
  const { SurfaceError } = await import(new URL(lib + 'surface-encoder.mjs', pkg));
  const folder = makeFilm(t);
  let failed = false;
  const start = performance.now();
  const result = await render([folder], {
    workers: 1, fps: 24, gpuFrames: true, out: join(folder, 'fallback.mp4'),
    onChunkRoute(route) {
      if (!failed && route?.state === 'started') {
        failed = true;
        throw new SurfaceError('test fallback');
      }
    },
  });
  const elapsed = performance.now() - start;
  assert.equal(result.renderAttempts, 2);
  assert.equal(result.drawing.surfaceFallbacks, 1);
  assert.ok(Math.abs(elapsed - result.elapsedMs) < 100);
  assert.ok(result.lines.some(line => line.endsWith('· ' + (result.elapsedMs / 1000).toFixed(1) + ' s')));
});

test('Apple WebCodecs 输出完整的 BT.709 帧序列', integration, async t => {
  if (!hasAppleTimingConflict(execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }))) {
    return t.skip('本机不属于本次修复的组合');
  }
  const { render } = await import(new URL(lib + 'render.mjs', pkg));
  const folder = makeFilm(t);
  const out = join(folder, 'surface.mp4');
  const result = await render([folder], { workers: 1, fps: 24, gpuFrames: true, out });
  assert.equal(result.encoder, 'h264_webcodecs');
  assert.equal(result.renderAttempts, 1);
  assert.equal(result.drawing.surfaceFrames, 48);
  const info = JSON.parse(execFileSync('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', out]));
  const video = info.streams.find(s => s.codec_type === 'video');
  assert.equal(video.color_transfer, 'bt709');
  assert.equal(video.nb_frames, '48');
  assert.equal(video.avg_frame_rate, '24/1');
  execFileSync('ffmpeg', ['-v', 'error', '-xerror', '-i', out, '-f', 'null', '-']);
});

test('自动模式在编码前退出冲突路径，使用新的兼容页面', integration, async t => {
  if (!hasAppleTimingConflict(execFileSync('ffmpeg', ['-version'], { encoding: 'utf8' }))) {
    return t.skip('本机不属于本次修复的组合');
  }
  const { render } = await import(new URL(lib + 'render.mjs', pkg));
  const folder = makeFilm(t, 5);
  const encoders = [];
  const result = await render([folder], {
    workers: 1, fps: 24, gpuFrames: 'auto', out: join(folder, 'auto.mp4'),
    onEncoder: encoder => encoders.push(encoder),
  });
  assert.equal(result.renderAttempts, 2);
  assert.equal(result.drawing.surfaceFallbacks, 1);
  assert.deepEqual(encoders, ['h264_videotoolbox']);
  assert.equal(result.lines.filter(line => line.includes('共尝试 2 次')).length, 1);
});

test('旧字幕工程计时包含临时页面清理，递归只生成一次摘要', integration, async t => {
  const { render } = await import(new URL(lib + 'render.mjs', pkg));
  const folder = makeFilm(t);
  const film = join(folder, 'film.html');
  writeFileSync(film, readFileSync(film, 'utf8').replace('</body>',
    '<section><audio id="voice" src="voice.wav#t=0,2"></audio></section></body>'));
  execFileSync('ffmpeg', ['-v', 'error', '-f', 'lavfi', '-i', 'sine=duration=2', join(folder, 'voice.wav')]);
  writeFileSync(join(folder, 'voice.vtt'), 'WEBVTT\n\n00:00:00.100 --> 00:00:01.900\n字幕计时测试\n');

  // Record the actual end of cleanup without adding artificial delays.
  const { default: fs } = await import('node:fs/promises');
  const { syncBuiltinESMExports } = await import('node:module');
  const remove = fs.rm;
  let cleanedAt;
  const hook = t.mock.method(fs, 'rm', async (path, options) => {
    await remove(path, options);
    if (String(path).startsWith(join(folder, '.openfilm', 'cache', 'export', 'burn-'))) {
      cleanedAt = performance.now();
    }
  });
  syncBuiltinESMExports();
  t.after(() => { hook.mock.restore(); syncBuiltinESMExports(); });
  const start = performance.now();
  const result = await render([folder], {
    workers: 1, fps: 24, subtitles: true, out: join(folder, 'caption.mp4'),
  });
  assert.ok(cleanedAt > start);
  assert.ok(start + result.elapsedMs >= cleanedAt - 1);
  assert.equal(result.renderAttempts, 1);
  assert.equal(result.lines[1].split(' s · ').length, 1);
  assert.ok(result.lines[1].endsWith('· ' + (result.elapsedMs / 1000).toFixed(1) + ' s'));
});

test('命令行重试包含失败准备和等待，不污染下一次计时', integration, async t => {
  const { runFilmCommand } = await import(new URL(lib + 'film-command.mjs', pkg));
  const folder = makeFilm(t);
  mkdirSync(join(folder, '.openfilm'), { recursive: true });
  writeFileSync(join(folder, '.openfilm', 'opened'), '');
  const logs = [];
  const host = { cwd: folder, say: line => logs.push(line) };
  let interrupted = false;
  const options = {
    workers: 1, fps: 24, gpuFrames: false, out: join(folder, 'retry.mp4'),
    onChunkRoute(route) {
      if (route?.state === 'started' && !interrupted) {
        interrupted = true;
        throw Object.assign(new Error('test interrupt'), { failure: 'passing' });
      }
    },
  };
  const start = performance.now();
  const result = await runFilmCommand('render', [folder], options, host);
  assert.ok(logs.some(line => line.includes('test interrupt')));
  assert.equal(result.renderAttempts, 2);
  assert.ok(result.elapsedMs >= 1000);
  assert.ok(Math.abs(performance.now() - start - result.elapsedMs) < 250);
  const next = await runFilmCommand('render', [folder], options, host);
  assert.equal(next.renderAttempts, 1);
  assert.equal(Object.getOwnPropertySymbols(options).length, 0);
});
