import { copyFileSync, lstatSync, readdirSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { run } from './common.mjs';

const imageTypes = new Map([
  ['.jpg', 'image/jpeg'], ['.jpeg', 'image/jpeg'], ['.png', 'image/png'], ['.webp', 'image/webp'],
]);
const coverName = /封面|(?:^|[ ._-])(?:cover|poster)/i;
const ratioName = /(?:^|\D)(\d{1,2})\s*[x×_:-]\s*(\d{1,2})(?=\D|$)/i;

// Use the actual pixels of the generated image. A 1K request can return 768 × 1024.
export function copyDeliveryCover(source, destination) {
  // Some FFmpeg builds can read WebP but cannot write it. Keep custom WebP assets intact.
  if (/\.webp$/i.test(source)) return copyFileSync(source, destination);
  const input = ['-protocol_whitelist', 'file', '-format_whitelist', 'image2,jpeg_pipe,png_pipe', '-i', source];
  const size = run('ffprobe', ['-v', 'error', ...input, '-select_streams', 'v:0',
    '-show_entries', 'stream=width,height', '-of', 'csv=p=0'], { encoding: 'utf8', stdio: 'pipe' });
  const [width, height] = size.trim().split(',').map(Number);
  const short = Math.min(width, height);
  if (short >= 1080 || short * 4 !== Math.max(width, height) * 3) {
    return copyFileSync(source, destination);
  }
  const scale = width < height ? '1080:1440' : '1440:1080';
  const quality = /\.jpe?g$/i.test(destination) ? ['-pix_fmt', 'yuvj420p', '-q:v', '1'] : [];
  run('ffmpeg', ['-nostdin', '-v', 'error', '-n', ...input, '-frames:v', '1',
    '-vf', `scale=${scale}:flags=lanczos,setsar=1`, ...quality, destination]);
}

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
