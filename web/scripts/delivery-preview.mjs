import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { open, stat } from 'node:fs/promises';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import { archivedProject, deliveryVideo, sectionDirectory } from './project-status.mjs';

const run = promisify(execFile);
const durations = new Map();

function findVideo(projectId, fileId) {
  const project = archivedProject(projectId);
  const directory = project && sectionDirectory(project, 'delivery');
  return directory ? deliveryVideo(directory, fileId) : null;
}

export async function deliveryDuration(projectId, fileId) {
  const video = findVideo(projectId, fileId);
  if (!video) return null;
  const info = await stat(video.path).catch(() => null);
  if (!info?.isFile()) return null;
  const revision = `${info.ino}:${info.size}:${info.mtimeMs}:${info.ctimeMs}`;
  const saved = durations.get(video.path);
  if (saved?.revision === revision) return saved.duration;

  const duration = run('ffprobe', [
    '-v', 'error', '-protocol_whitelist', 'file,pipe',
    '-format_whitelist', 'mov,matroska,webm,avi,mpeg,mpegts',
    '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', video.path,
  ], { timeout: 5000, maxBuffer: 64 * 1024 }).then(({ stdout }) => {
    const seconds = Number(stdout.trim());
    return Number.isFinite(seconds) && seconds > 0 ? seconds : null;
  }).catch(() => null);
  const entry = { revision, duration };
  durations.set(video.path, entry);
  if (durations.size > 256) durations.delete(durations.keys().next().value);
  const seconds = await duration;
  if (seconds === null && durations.get(video.path) === entry) durations.delete(video.path);
  return seconds;
}

function byteRange(header, size) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(header);
  if (!match || (!match[1] && !match[2])) return null;
  const start = match[1] ? Number(match[1]) : Math.max(0, size - Number(match[2]));
  const end = match[1] && match[2] ? Math.min(Number(match[2]), size - 1) : size - 1;
  return start <= end ? { start, end } : null;
}

export async function streamDeliveryVideo(req, res, projectId, fileId) {
  const video = findVideo(projectId, fileId);
  if (!video) return false;

  let file;
  try {
    file = await open(video.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
    const info = await file.stat();
    if (!info.isFile()) return false;

    const { size } = info;
    const headers = {
      'Content-Type': video.type,
      'Accept-Ranges': 'bytes',
      'Cross-Origin-Resource-Policy': 'same-origin',
    };
    const range = req.headers.range;
    const bytes = range ? byteRange(range, size) : { start: 0, end: size - 1 };
    if (!bytes) {
      res.writeHead(416, { ...headers, 'Content-Range': `bytes */${size}` });
      res.end();
      return true;
    }
    const { start, end } = bytes;
    if (range) headers['Content-Range'] = `bytes ${start}-${end}/${size}`;
    headers['Content-Length'] = end - start + 1;
    res.writeHead(range ? 206 : 200, headers);
    if (req.method === 'HEAD' || size === 0) {
      res.end();
    } else {
      await pipeline(file.createReadStream({ start, end, autoClose: false }), res);
    }
    return true;
  } catch (error) {
    if (!res.headersSent && ['ENOENT', 'ENOTDIR', 'ELOOP'].includes(error.code)) return false;
    if (!res.destroyed) throw error;
    return true;
  } finally {
    await file?.close();
  }
}
