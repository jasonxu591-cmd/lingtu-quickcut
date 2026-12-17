import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile, realpath } from 'node:fs/promises';
import { basename, extname, isAbsolute, join, relative, sep } from 'node:path';
import { readTemplates, templateRoot } from './template-catalog.mjs';

const types = new Map([
  ['.html', 'text/html; charset=utf-8'],
  ['.css', 'text/css; charset=utf-8'],
  ['.png', 'image/png'],
  ['.jpg', 'image/jpeg'],
  ['.jpeg', 'image/jpeg'],
  ['.webp', 'image/webp'],
  ['.gif', 'image/gif'],
]);

function templateChanges(dir, changes, inAssets = false) {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = entry.name;
    if (name.startsWith('.')) continue;
    const path = join(dir, name);
    if (entry.isDirectory() && (inAssets || name === 'assets')) {
      templateChanges(path, changes, true);
    } else if (entry.isFile() && !/^(preview|thumbnail|test)\.|\.test\./i.test(name) &&
               (inAssets || /\.(json|m?js|py|css|html)$/i.test(name))) {
      const stat = statSync(path, { throwIfNoEntry: false });
      if (!stat) continue;
      if (!inAssets && name === 'template.json') changes.createdAt = stat.birthtimeMs;
      changes.times.push(stat.mtimeMs);
    }
  }
}

// 同一次批量写入会给多个模板留下相差几毫秒的时间。只用独立写入排序。
export function templateUpdateTimes(changes) {
  const writes = changes.flatMap((change, index) => change.times.map(time => ({ index, time })))
    .sort((a, b) => a.time - b.time);
  const result = changes.map(({ createdAt }) => ({ updatedAt: Math.floor(createdAt), createdOnly: true }));
  for (let start = 0; start < writes.length;) {
    const { index, time } = writes[start];
    let end = start + 1;
    while (end < writes.length && writes[end].time - time < 100) end++;
    if (writes[end - 1].time >= changes[index].createdAt &&
        writes.slice(start, end).every(write => write.index === index)) {
      result[index] = { updatedAt: Math.floor(writes[end - 1].time), createdOnly: false };
    }
    start = end;
  }
  return result;
}

export function listTemplatePreviews() {
  const templates = readTemplates();
  const updates = templateUpdateTimes(templates.map(({ dir }) => {
    const changes = { times: [], createdAt: 0 };
    templateChanges(dir, changes);
    return changes;
  }));
  return templates.map(({ dir, id, name, description, version }, index) => {
    const url = file => `/templates/${encodeURIComponent(basename(dir))}/${file}`;
    const thumbnail = ['thumbnail.jpg', 'preview.jpg', 'preview.png', 'preview.webp']
      .find(file => existsSync(join(dir, file)));
    return {
      id, name, description, version, ...updates[index],
      preview: existsSync(join(dir, 'preview.html')) ? url('preview.html') : null,
      thumbnail: thumbnail ? url(thumbnail) : null,
    };
  }).sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name, 'zh-CN'));
}

export async function readTemplateAsset(pathname) {
  const [folder, ...parts] = pathname.slice('/templates/'.length).split('/').map(decodeURIComponent);
  if ([folder, ...parts].some(part => !part || part.startsWith('.') || /[\\/\0]/.test(part))) return null;
  const file = parts.join('/');
  const ext = extname(file).toLowerCase();
  if (!/^(preview\.html|style\.css|(?:thumbnail|preview)\.(?:jpe?g|png|webp|gif))$/i.test(file) &&
      !(parts[0] === 'assets' && types.get(ext)?.startsWith('image/'))) return null;

  const dir = join(templateRoot, folder);
  if (!existsSync(join(dir, 'template.json'))) return null;
  try {
    const path = await realpath(join(dir, ...parts));
    const child = relative(await realpath(templateRoot), path);
    if (isAbsolute(child) || !child.startsWith(`${folder}${sep}`)) return null;
    return { body: await readFile(path), type: types.get(ext) };
  } catch (error) {
    if (error.code === 'ENOENT' || error.code === 'EISDIR') return null;
    throw error;
  }
}
