import { constants, copyFileSync, existsSync, mkdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { cli, root, webRoot } from './common.mjs';

const library = join(webRoot, 'assets', 'emoji', 'noto-emoji');

export function findEmojiAsset(emoji) {
  const codes = Array.from(emoji.trim(), char => char.codePointAt(0).toString(16).padStart(4, '0'));
  const normalized = codes.filter(code => code !== 'fe0f').join('_');
  const aliases = readFileSync(join(library, 'emoji_aliases.txt'), 'utf8')
    .split('\n')
    .map(line => line.split('#', 1)[0].trim().split(';'));
  const alias = aliases.find(([source]) => source === normalized)?.[1];
  const keys = new Set([codes.join('_'), normalized, alias].filter(Boolean));

  for (const key of keys) {
    const asset = join(library, '3D', 'png', '512', `emoji_u${key}.png`);
    if (existsSync(asset)) return asset;
  }
  throw new Error(`找不到「${emoji}」的 Google Noto 3D 本地图标。获取步骤见 web/assets/emoji/noto-emoji/SOURCE.md`);
}

function copyIfIdenticalOrAbsent(source, destination) {
  try {
    copyFileSync(source, destination, constants.COPYFILE_EXCL);
  } catch (error) {
    if (error.code !== 'EEXIST' || !readFileSync(source).equals(readFileSync(destination))) {
      throw error;
    }
  }
}

export function stageEmojiAsset(emoji, project) {
  const asset = findEmojiAsset(emoji);
  const directory = join(project, 'assets', 'emoji', '3d');
  const filename = basename(asset);
  mkdirSync(directory, { recursive: true });
  copyIfIdenticalOrAbsent(asset, join(directory, filename));
  copyIfIdenticalOrAbsent(join(library, 'LICENSE'), join(directory, 'LICENSE-UPSTREAM'));
  return `assets/emoji/3d/${filename}`;
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  cli(() => {
    const args = process.argv.slice(2);
    if (args[0] === '--3d') args.shift();
    const [emoji, project] = args;
    if (!emoji || args.length > 2) {
      throw new Error('用法：npm --prefix web run emoji -- 表情 [工程目录]');
    }
    console.log(project ? stageEmojiAsset(emoji, resolve(root, project)) : findEmojiAsset(emoji));
  });
}
