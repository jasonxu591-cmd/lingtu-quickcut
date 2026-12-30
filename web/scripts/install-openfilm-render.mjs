// Local fixes for the pinned engine. Keep all three entry points (Studio,
// dashboard and CLI) on the same implementation until upstream incorporates them.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const lib = 'plugins/film/lib/';
const clock = "Symbol.for('quickcut.render.clock')";

// Use the banner from the existing encoder probe. No new subprocess or
// persistent cache, and no decision based on a generic pipe failure.
export function hasAppleTimingConflict(banner, platform = process.platform, arch = process.arch) {
  return platform === 'darwin' && arch === 'arm64' && /^ffmpeg version 9\.0\.1\s/.test(banner);
}

// A command may retry after an encoder or browser failure. A single render
// may also recurse for subtitles or restart after a failed surface. Object
// spreads carry this per-job clock through both without serializing it.
const fixes = {
  'src/encoders.mjs': [
    ['let encoderList = null;', `let encoderList = null;
export let appleTimingConflict = false;
${hasAppleTimingConflict}`],
    ["['-hide_banner', '-encoders']", "['-encoders']"],
    ['(error, stdout) => {\n      if (error) encoderList = null;',
      `(error, stdout, stderr) => {
      appleTimingConflict = !error && hasAppleTimingConflict(stderr);
      if (error) encoderList = null;`],
  ],
  [lib + 'surface-encoder.mjs']: [
    ['import { acquireNvencSlot, mp4ChipDelivery }', 'import { appleTimingConflict, acquireNvencSlot, mp4ChipDelivery }'],
    // A low-delay Apple SPS cannot also claim fixed_frame_rate_flag=1.
    // Keep the original flag, the exact tick rate and the MP4 sample clock.
    // Match the ordinary path's BT.709 interpretation of canvas code values
    // in both the SPS and the container. checkSurface still checks every PTS,
    // all colour tags and the reference frames before accepting the chunk.
    ["ffmpegRate(rate, 2) + ':fixed_frame_rate_flag=1',",
      `ffmpegRate(rate, 2) +
        (appleTimingConflict ? ':transfer_characteristics=1' : ':fixed_frame_rate_flag=1'),
      ...(appleTimingConflict ? ['-color_trc', 'bt709'] : []),`],
  ],
  [lib + 'film-command.mjs']: [
    ['  const { lookProject } =',
      `  if (cmd === 'render') opts = { ...opts, [${clock}]: { start: performance.now(), attempts: 0 } };
  const { lookProject } =`],
    ['  const answer = await answerOf(cmd, args, opts, { run, say });',
      `  const answer = await answerOf(cmd, args, opts, { run, say });
  if (cmd === 'render' && answer.ok === false) {
    const { start, attempts } = opts[${clock}];
    say('渲染失败，已尝试 ' + attempts + ' 次，耗时 ' + ((performance.now() - start) / 1000).toFixed(1) + ' 秒');
  }`],
  ],
  [lib + 'render.mjs']: [
    ['import { acquireNvencSlot, alphaCompositeFilter,', 'import { appleTimingConflict, acquireNvencSlot, alphaCompositeFilter,'],
    // The ordinary browser path defines the existing decoded output on
    // affected hosts. Do not silently substitute a different lossy encoder.
    // Keep the original page analysis and video indexing before deciding.
    // Reopening the film matters. Reusing the WebCodecs probe can change
    // rasterized subtitle pixels even when the encoder stays the same.
    ['    if (!supported) surface = null;',
      `    if (supported && appleTimingConflict) {
      await probe.close();
      throw new SurfaceError('incompatible Apple H.264 timing flags');
    }
    if (!supported) surface = null;`],
    ['{ surface: 2, config: surface,', '{ surface: appleTimingConflict ? 3 : 2, config: surface,'],
    // Finalize once, after the subtitle wrapper has removed its temporary
    // project as well as after any fallback. Recursive calls share the clock.
    ['  const mode = process.env.OPENFILM_GPU_FRAMES;',
      `  const timer = opts[${clock}] ?? { start: performance.now(), attempts: 0 };
  const result = await renderWithFallbacks(args, { ...opts, [${clock}]: timer });
  const elapsedMs = performance.now() - timer.start;
  result.lines[1] += ' · ' + (elapsedMs / 1000).toFixed(1) + ' s';
  return { ...result, elapsedMs, renderAttempts: timer.attempts };
}

async function renderWithFallbacks(args, opts) {
  const mode = process.env.OPENFILM_GPU_FRAMES;`],
    ['return await render(args, { ...opts, subtitles: false });',
      'return await renderWithFallbacks(args, { ...opts, subtitles: false });'],
    ['return await render([burn.dir,', 'return await renderWithFallbacks([burn.dir,'],
    ['  const started = Date.now();', `  const timingClock = opts[${clock}];`],
    ['  const videos = new Set();', `  timingClock.attempts++;
  const videos = new Set();`],
    ['  const seconds = (Date.now() - started) / 1000;', '  // Timed by the outer render call.'],
    [" : encoder} · ${seconds.toFixed(1)} s`,", " : encoder}`,"],
    ['      ...(straightFrames ? [', `      ...(timingClock.attempts > 1 ? ['  渲染共尝试 ' + timingClock.attempts + ' 次，耗时已包含回退和重试'] : []),
      ...(straightFrames ? [`],
  ],
};

export function installRenderFixes(packageUrl) {
  const { version } = JSON.parse(readFileSync(packageUrl, 'utf8'));
  if (version !== '0.5.8') throw new Error('OpenFilm 版本变化，请复核渲染兼容性修复');
  // Check every anchor before writing anything. Never silently edit an
  // unfamiliar engine or apply the same replacement twice.
  const pending = [];
  for (const [file, edits] of Object.entries(fixes)) {
    const url = new URL(file, packageUrl);
    const original = readFileSync(url, 'utf8');
    let source = original;
    for (const [before, after] of edits) {
      if (source.includes(after)) continue;
      if (!source.includes(before) || source.indexOf(before) !== source.lastIndexOf(before)) {
        throw new Error(`OpenFilm 渲染实现变化，请复核 ${file}`);
      }
      source = source.replace(before, () => after);
    }
    if (original !== source) pending.push([url, source]);
  }
  for (const [url, source] of pending) {
    const temp = new URL(url.href + '.' + process.pid + '.tmp');
    try {
      writeFileSync(temp, source, { flag: 'wx' });
      renameSync(temp, url);
    } finally {
      rmSync(temp, { force: true });
    }
  }
}
