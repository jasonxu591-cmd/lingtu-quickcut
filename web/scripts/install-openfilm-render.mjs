// Local fixes for the pinned engine. Keep all three entry points (Studio,
// dashboard and CLI) on the same implementation until upstream incorporates them.
import { readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';

const lib = 'plugins/film/lib/';
const clock = "Symbol.for('quickcut.render.clock')";

// A command may retry after an encoder or browser failure. A single render
// may also recurse for subtitles or restart after a failed surface. Object
// spreads carry this per-job clock through both without serializing it.
const fixes = {
  [lib + 'film-command.mjs']: [
    ['  const { lookProject } =',
      `  if (cmd === 'render') opts = { ...opts, [${clock}]: { start: performance.now(), attempts: 0 } };
  const { lookProject } =`],
    ['  const answer = await answerOf(cmd, args, opts, { run, say, signal });',
      `  const answer = await answerOf(cmd, args, opts, { run, say, signal });
  if (cmd === 'render' && answer.ok === false) {
    const { start, attempts } = opts[${clock}];
    say('渲染失败，已尝试 ' + attempts + ' 次，耗时 ' + ((performance.now() - start) / 1000).toFixed(1) + ' 秒');
  }`],
  ],
  [lib + 'render.mjs']: [
    ['await render(args, { ...opts, cudaComposite: false })',
      'await renderWithFallbacks(args, { ...opts, cudaComposite: false })'],
    // Finalize once, after the subtitle wrapper has removed its temporary
    // project as well as after any fallback. Recursive calls share the clock.
    ['export async function render(args, opts = {}) {',
      `export async function render(args, opts = {}) {
  const timer = opts[${clock}] ?? { start: performance.now(), attempts: 0 };
  const result = await renderWithFallbacks(args, { ...opts, [${clock}]: timer });
  const elapsedMs = performance.now() - timer.start;
  result.lines[1] = result.lines[1].replace(/[0-9.]+ s$/, (elapsedMs / 1000).toFixed(1) + ' s');
  return { ...result, elapsedMs, renderAttempts: timer.attempts };
}

async function renderWithFallbacks(args, opts) {`],
    ['return await render(args, { ...opts, subtitles: false });',
      'return await renderWithFallbacks(args, { ...opts, subtitles: false });'],
    ['return await render([burn.dir,', 'return await renderWithFallbacks([burn.dir,'],
    ['  const videos = new Set();', `  const timingClock = opts[${clock}];
  timingClock.attempts++;
  const videos = new Set();`],
    ['      ...(straightFrames ? [', `      ...(timingClock.attempts > 1 ? ['  渲染共尝试 ' + timingClock.attempts + ' 次，耗时已包含回退和重试'] : []),
      ...(straightFrames ? [`],
  ],
};

export function installRenderFixes(packageUrl) {
  const { version } = JSON.parse(readFileSync(packageUrl, 'utf8'));
  if (version !== '1.0.0') throw new Error('OpenFilm 版本变化，请复核渲染兼容性修复');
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
