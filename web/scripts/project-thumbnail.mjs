import { execFile } from 'node:child_process';
import { readFileSync, readdirSync, realpathSync, statSync } from 'node:fs';
import { basename, dirname, isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { archivedProject, deliveryFolders, deliveryVideo, deliveryVideos, openableProject, sectionDirectory } from './project-status.mjs';
import { projectCovers } from './project-covers.mjs';

const run = promisify(execFile);
const video = /\.(mp4|mov|m4v|webm|mkv|avi|mpeg|mpg)$/i;
const cover = /(?:封面|(?:^|[ ._-])(?:cover|poster)).*\.(jpg|jpeg|png|webp)$/i;
const portraitCover = /3\s*[x×_:-]\s*4(?=\D|$)/i;
const frames = new Map();

function mediaIn(folder, pattern) {
  try {
    return readdirSync(folder, { withFileTypes: true })
      .filter(entry => entry.isFile() && pattern.test(entry.name))
      .map(entry => join(folder, entry.name))
      .sort((a, b) => a.localeCompare(b, 'zh-CN', { numeric: true }));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
}

function firstClips(film) {
  const html = readFileSync(film, 'utf8');
  const clips = [];
  for (const [tag] of html.matchAll(/<video\b[^>]*>/gi)) {
    const source = tag.match(/\ssrc\s*=\s*(["'])(.*?)\1/i)?.[2]?.replaceAll('&amp;', '&');
    if (!source) continue;
    try {
      const url = new URL(source, pathToFileURL(film));
      const [from, to] = url.hash.match(/^#t=([\d.]+)(?:,([\d.]+))?$/)?.slice(1).map(Number) ?? [];
      clips.push({
        path: fileURLToPath(url),
        time: Number.isFinite(from) ? from + (to > from ? Math.min(1, (to - from) / 2) : 0) : 0,
        at: Number(tag.match(/\sat\s*=\s*["']([\d.]+)/i)?.[1]) || 0,
      });
    } catch {
      // A non-local or malformed media reference cannot supply a thumbnail.
    }
  }
  return clips.sort((a, b) => a.at - b.at);
}

function candidates(project, edit, section, fileId) {
  if (section === 'delivery') {
    const directory = sectionDirectory(project, 'delivery');
    if (!directory) return [];
    const files = deliveryVideos(directory);
    const selected = fileId === undefined ? null : deliveryVideo(directory, fileId);
    if (fileId !== undefined && !selected) return [];
    let folders = deliveryFolders(directory);
    if (selected) {
      const folder = dirname(selected.id);
      const shared = files.some(file => file.id !== selected.id && dirname(file.id) === folder);
      folders = shared ? [] : [dirname(selected.path)];
    }
    const covers = folders.flatMap(folder => projectCovers(folder)
      .sort((a, b) => Number(portraitCover.test(b.id)) - Number(portraitCover.test(a.id)))
      .map(({ path }) => ({ path, time: 0, image: true })));
    return [...covers, ...(selected ? [selected] : files).map(file => ({ path: file.path, time: 0 }))];
  }
  const originals = mediaIn(join(project, '01-原素材'), video);
  if (!edit) return originals;

  const film = join(edit, 'film.html');
  const filmTime = statSync(film, { throwIfNoEntry: false })?.mtimeMs;
  if (filmTime === undefined) return originals;
  const render = mediaIn(edit, video).sort((a, b) =>
    Number(basename(b) === 'latest.mp4') - Number(basename(a) === 'latest.mp4'));
  return [...projectCovers(edit).map(({ path }) => ({ path, time: 0, image: true })),
    ...render.filter(path => statSync(path, { throwIfNoEntry: false })?.mtimeMs >= filmTime),
    ...firstClips(film), ...render, ...originals];
}

async function extract(path, time, size) {
  const frame = async seek => {
    const { stdout } = await run('ffmpeg', [
      '-hide_banner', '-loglevel', 'error', '-nostdin', '-protocol_whitelist', 'file,pipe',
      '-format_whitelist', 'mov,matroska,webm,avi,mpeg,mpegts,image2,jpeg_pipe,png_pipe,webp_pipe',
      '-threads', '1', ...(seek ? ['-ss', String(seek)] : []), '-i', path,
      '-map', video.test(path) ? '0:V:0' : '0:v:0',
      '-filter_threads', '1', '-vf', `scale=${size}:${size}:force_original_aspect_ratio=decrease:force_divisible_by=2`,
      '-frames:v', '1', '-threads', '1', '-q:v', '3', '-f', 'image2pipe', '-vcodec', 'mjpeg', 'pipe:1',
    ], { encoding: 'buffer', timeout: 8_000, maxBuffer: 1024 * 1024 });
    return stdout.length ? stdout : null;
  };
  try {
    return await frame(time) ?? (time ? await frame(0) : null);
  } catch {
    return null;
  }
}

export async function projectThumbnail(id, version, section, file) {
  const project = archivedProject(id);
  if (!project) return null;
  const edit = section === 'delivery' ? null : openableProject(id, version);
  if (version !== undefined && !edit) return null;
  const root = realpathSync(project);
  const size = section === 'delivery' ? 768 : 384;
  const seen = new Set();
  for (const source of candidates(project, edit, section, file)) {
    const path = typeof source === 'string' ? source : source.path;
    if (!source.image && !video.test(path) && !cover.test(basename(path))) continue;
    const time = typeof source === 'string' ? (video.test(path) ? 1.5 : 0) : source.time;
    let file;
    try {
      file = realpathSync(path);
    } catch (error) {
      if (error.code === 'ENOENT') continue;
      throw error;
    }
    const child = relative(root, file);
    if (isAbsolute(child) || child === '..' || child.startsWith(`..${sep}`)) continue;
    const info = statSync(file, { throwIfNoEntry: false });
    if (!info?.isFile()) continue;
    const key = JSON.stringify([file, info.ino, info.mtimeMs, info.size, time, size]);
    if (seen.has(key)) continue;
    seen.add(key);
    const cached = frames.get(key);
    if (cached) frames.delete(key);
    const frame = cached ?? extract(file, time, size);
    frames.set(key, frame);
    if (frames.size > 48) frames.delete(frames.keys().next().value);
    const result = await frame;
    if (result) return result;
    if (frames.get(key) === frame) frames.delete(key);
  }
  return null;
}
