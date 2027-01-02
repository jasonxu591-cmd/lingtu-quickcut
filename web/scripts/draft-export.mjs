import { readFileSync, statSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { randomUUID } from 'node:crypto';

const server = new URL('./plugins/film/server/', import.meta.resolve('openfilm/package.json'));

export async function exportDraft(path, folder, name, format, progress = () => {}) {
  if (!['jianying','capcut'].includes(format)) throw Error('请选择 jianying 或 capcut');
  const { createExports } = await import(new URL('exports.mjs', server));
  const { draftFile, JIANYING_DRAFT_PATH } = await import(new URL('jianying.mjs', server));
  const job = await new Promise((resolve, reject) => {
    // Keep absolute media references at their final location in this archive.
    const queue = createExports({ drafts:() => null, onChange(item) {
      if (item.status === 'done') resolve(item);
      else if (['failed','cancelled'].includes(item.status)) reject(Error(item.error || '草稿导出未完成'));
      else if (item.phase) progress(item.phase);
    } });
    queue.start({ id:randomUUID(), name, path }, { kind:'nle', format, media:'copy', footage:'source', audio:'clips' }, { folder });
  });
  const dir = statSync(job.out).isDirectory() ? job.out : dirname(job.out);
  const draft = JSON.parse(readFileSync(join(dir,draftFile())));
  if (!draft.tracks?.some(t => t.type === 'video' && t.segments.length)) throw Error('草稿没有可用视频轨');
  const media = [...draft.materials.videos, ...draft.materials.audios];
  for (const item of media) {
    if (!item.path) continue;
    const file = item.path.replace(JIANYING_DRAFT_PATH, () => dir);
    if (!statSync(file).size) throw Error('草稿媒体文件为空');
  }
  return { format, dir, media:media.length, tracks:draft.tracks.map(t => ({ type:t.type, segments:t.segments.length })), duration:draft.duration/1e6 };
}
