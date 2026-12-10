import { spawnSync } from 'node:child_process';
import { dirname, resolve, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { outerProject, projectAround, PROJECT_DIR } from 'openfilm/kernel/project-folder';
import { mkdirSync, writeFileSync } from 'node:fs';

export const webRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
export const root = dirname(webRoot);
const mediaTools = ['ffmpeg', 'ffprobe'];
const installCommands = { darwin: 'brew install ffmpeg', win32: 'winget install --id Gyan.FFmpeg -e' };

export function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: 'inherit', ...options });
  if (result.error?.code === 'ENOENT' && mediaTools.includes(command)) {
    const install = installCommands[process.platform] ?? '通过系统包管理器安装 ffmpeg（Debian/Ubuntu：sudo apt install ffmpeg）';
    throw new Error(`系统 PATH 中找不到 ${command}。请先安装 FFmpeg（包含 ffprobe）：${install}。安装后重新打开终端，确认 ffmpeg -version 和 ffprobe -version 均可运行。安装说明：https://ffmpeg.org/download.html`);
  }
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${command} 执行失败 (${result.status})`);
  return result.stdout;
}
export function requireMediaTools() {
  for (const command of mediaTools) run(command, ['-version'], { stdio: 'ignore' });
}
export function probe(path) {
  return JSON.parse(run('ffprobe', ['-v', 'error', '-show_format', '-show_streams', '-of', 'json', path], { encoding: 'utf8', stdio: 'pipe' }));
}
export function prepareOpenfilmProject(cwd) {
  requireMediaTools();
  const project = projectAround(cwd);
  if (project) {
    // OpenFilm uses this marker to skip its first-run Studio navigation.
    const state = join(outerProject(project), PROJECT_DIR);
    mkdirSync(state, { recursive: true });
    writeFileSync(join(state, 'opened'), '', { flag: 'a' });
  }
}
export function openfilm(args, cwd) {
  const filmCommand = ['look', 'render'].includes(args[0]);
  if (filmCommand && !args.some(arg => ['-h', '--help'].includes(arg))) {
    prepareOpenfilmProject(cwd);
  }
  const command = filmCommand ? ['film', ...args] : args;
  run(process.execPath, [join(webRoot, 'node_modules/openfilm/bin/openfilm.mjs'), ...command], {
    cwd,
    env: { ...process.env, OPENFILM_NO_BROWSER: '1' },
  });
}
export function cli(main) {
  Promise.resolve().then(main).catch(error => { console.error(`\n错误：${error.message}`); process.exitCode = 1; });
}
