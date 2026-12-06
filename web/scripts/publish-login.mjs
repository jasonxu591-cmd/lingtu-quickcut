import { execFileSync } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

const platforms = new Map([
  ['小红书', 'https://creator.xiaohongshu.com/'],
  ['视频号', 'https://channels.weixin.qq.com/login'],
  ['抖音', 'https://creator.douyin.com/'],
]);

const requestedPlatforms = process.argv.slice(2);
const names = requestedPlatforms.length ? [...new Set(requestedPlatforms)] : [...platforms.keys()];

try {
  const unknownPlatform = names.find(name => !platforms.has(name));
  if (unknownPlatform) {
    throw new Error(`不支持的平台「${unknownPlatform}」。可选平台：${[...platforms.keys()].join('、')}`);
  }
  if (process.platform !== 'darwin') throw new Error('发布浏览器入口需要 macOS 和 Google Chrome。');

  const profile = join(homedir(), 'Library', 'Application Support', 'Lingtu Video Publisher', 'Chrome');
  mkdirSync(profile, { recursive: true, mode: 0o700 });
  execFileSync('open', [
    '-na', 'Google Chrome', '--args',
    `--user-data-dir=${profile}`,
    '--no-first-run',
    ...names.map(name => platforms.get(name)),
  ], { stdio: 'inherit' });
  console.log(`已请求 Chrome 打开${names.join('、')}创作后台。请在该窗口登录。`);
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
