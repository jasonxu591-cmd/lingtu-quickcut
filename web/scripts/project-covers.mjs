import { lstatSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';

const imageTypes = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp'],
]);
const coverName = /封面|(?:^|[ ._-])(?:cover|poster)/i;
const ratioName = /(?:^|\D)(\d{1,2})\s*[x×_:-]\s*(\d{1,2})(?=\D|$)/i;

export function deliveryCoverFiles(directory) {
  const names = new Set();
  return projectCovers(directory).map(({ path }) => {
    const original = basename(path);
    const filename = coverName.test(original) ? original : `封面-${original}`;
    const extension = extname(filename);
    const stem = basename(filename, extension);
    let name = filename;
    for (let suffix = 2; names.has(name.toLowerCase()); suffix++) {
      name = `${stem}-${suffix}${extension}`;
    }
    names.add(name.toLowerCase());
    return { name, path };
  });
}

export function projectCovers(directory) {
  return ['', 'covers', '封面', '封面备选'].flatMap(folder => {
    const location = join(directory, folder);
    if (!lstatSync(location, { throwIfNoEntry: false })?.isDirectory()) return [];
    let files;
    try {
      files = readdirSync(location, { withFileTypes: true });
    } catch (error) {
      if (['ENOENT', 'ENOTDIR'].includes(error.code)) return [];
      throw error;
    }
    return files.flatMap(file => {
      const type = imageTypes.get(extname(file.name).toLowerCase());
      if (!file.isFile() || !type || (!folder && !coverName.test(file.name))) return [];
      const path = join(location, file.name);
      const info = lstatSync(path, { throwIfNoEntry: false });
      if (!info?.isFile()) return [];
      const ratio = file.name.match(ratioName);
      const label = ratio ? `${ratio[1]}:${ratio[2]}` : file.name.slice(0, -extname(file.name).length);
      return [{
        id: folder ? `${folder}/${file.name}` : file.name,
        label, path, type,
        revision: `${info.mtimeMs}-${info.size}-${info.ino}`,
        portrait: ratio && Number(ratio[1]) < Number(ratio[2]),
      }];
    });
  }).sort((a, b) => Number(Boolean(b.portrait)) - Number(Boolean(a.portrait)) ||
    a.id.localeCompare(b.id, 'zh-CN', { numeric: true }));
}
