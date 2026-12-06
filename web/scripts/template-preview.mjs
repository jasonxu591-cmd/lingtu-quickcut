import { existsSync } from 'node:fs';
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

export function listTemplatePreviews() {
  const templates = readTemplates();
  return templates.map(({ dir, id, name, description }) => {
    const url = file => `/templates/${encodeURIComponent(basename(dir))}/${file}`;
    const thumbnail = ['thumbnail.jpg', 'preview.jpg', 'preview.png', 'preview.webp']
      .find(file => existsSync(join(dir, file)));
    return {
      id, name, description,
      preview: existsSync(join(dir, 'preview.html')) ? url('preview.html') : null,
      thumbnail: thumbnail ? url(thumbnail) : null,
    };
  });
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
