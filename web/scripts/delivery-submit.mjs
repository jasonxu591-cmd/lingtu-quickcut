import { createHash } from 'node:crypto';
import { publicationCopies } from '../dashboard/publication-copy.js';
import { projectCovers } from './project-covers.mjs';
import { openAsBlob } from 'node:fs';
import { readFile, stat } from 'node:fs/promises';
import { basename, dirname } from 'node:path';
import { archivedProject, deliveryVideo, projectIsBusy, publicationPlan, sectionDirectory } from './project-status.mjs';

const pending = new Set();
const uncertain = '提交结果未确认，请先打开交付页核对，避免重复提交。';

function archivePath({ project, file }) {
  const root = archivedProject(project);
  const directory = root && sectionDirectory(root, 'delivery');
  if (!directory || projectIsBusy(project)) return null;
  return deliveryVideo(directory, file)?.path;
}

export async function prepareDelivery(entries, { ratio, platform } = {}, resolveVideo = archivePath) {
  if (!Array.isArray(entries) || !entries.length || entries.length > 100) throw new RangeError('每批请选择 1–100 条成片');
  const videos = [];
  for (const { project, file, revision } of entries) {
    const path = resolveVideo({ project, file });
    if (!path || (await stat(path)).mtimeMs !== revision) throw new RangeError(`${file} 已变动或正在处理，请重新复制`);
    const directory = dirname(path);
    const covers = projectCovers(directory);
    const cover = ratio ? covers.find(item => item.label === ratio)
      : covers.find(item => item.label === '3:4') ?? covers[0];
    if (!cover) throw new RangeError(`${file} 缺少对应封面`);
    const plan = publicationPlan(directory);
    const copies = plan ? publicationCopies(await readFile(plan, 'utf8')) : [];
    const selected = platform ? copies.find(item => item.platform === platform) : copies[0];
    if (!selected) throw new RangeError(`${file} 缺少对应发布文案`);
    videos.push({ project, file, revision, cover: cover.id, coverRevision: cover.revision, ...selected });
  }
  return videos;
}

export async function deliveryFiles(videos, resolveVideo = archivePath) {
  const files = new Map();
  for (const video of videos) {
    const path = video && resolveVideo(video);
    if (!path || files.has(path)) return { error: '成片重复、已移走或正在处理，请刷新后重新选择' };
    const name = basename(path);
    if (!/\.mp4$/i.test(name) || name.length > 200) return { error: '仅支持文件名不超过 200 字符的 MP4 成片' };
    const info = await stat(path);
    if (!info.size || info.size > 100 * 1024 ** 2) return { error: `${name} 为空或超过 100 MiB` };
    if (info.mtimeMs !== video.revision) return { error: '成片已更新，请重新选择' };
    const directory = dirname(path);
    const cover = projectCovers(directory).find(item => item.id === video.cover && item.revision === video.coverRevision);
    if (!cover) return { error: `${name} 的封面缺失或已更新，请重新选择` };
    const image = await openAsBlob(cover.path, { type: cover.type });
    if (!image.size || image.size > 10 * 1024 ** 2 || basename(cover.path).length > 200) {
      return { error: `${name} 的封面须为非空图片，最多 10 MiB，文件名最多 200 字符` };
    }
    const plan = publicationPlan(directory);
    const copies = plan && publicationCopies(await readFile(plan, 'utf8'));
    const selected = copies?.find(item => item.platform === video.platform && item.copy === video.copy);
    if (!selected) return { error: `${name} 的发布文案缺失或已更新，请重新选择` };
    if (selected.copy.length > 5000) return { error: `${name} 的文案超过 5000 字，请更换文案` };
    files.set(path, {
      copy: selected.copy,
      media: [
        { name, blob: await openAsBlob(path, { type: 'video/mp4' }) },
        { name: basename(cover.path), blob: image },
      ],
    });
  }
  return { candidates: [...files.values()] };
}

export async function deliveryFingerprints(candidates) {
  const fingerprints = [];
  const seen = new Set();
  for (const { media: [{ blob }] } of candidates) {
    const hash = createHash('sha256');
    for await (const chunk of blob.stream()) hash.update(chunk);
    const sha256 = hash.digest('hex');
    if (seen.has(sha256)) return { error: '本批有内容相同的视频，请去重后提交' };
    seen.add(sha256);
    fingerprints.push({ size: blob.size, sha256 });
  }
  return { fingerprints };
}

export async function submitDelivery(input, resolveVideo = archivePath, request = fetch) {
  const { target, videos, key, workspace } = input ?? {};
  const id = typeof target === 'string' && target.trim().match(/^(?:https:\/\/create\.ailingtu\.cn\/delivery\/project\/)?([a-z0-9]{12})(?:\/?(?:[?#].*)?)$/)?.[1];
  if (!id) return { error: '请填写灵途创作交付链接或 12 位任务编号' };
  if (input.recall === undefined && (!Array.isArray(videos) || !videos.length || videos.length > 100)) return { error: '每批请选择 1–100 条成片' };
  const token = key || process.env.LINGTU_CLI_KEY;
  if (typeof token !== 'string' || !/^[!-~]+$/.test(token)) return { error: '请在本机环境中配置 LINGTU_CLI_KEY' };
  const headers = { Authorization: `Bearer ${token}` };
  if (workspace) {
    if (typeof workspace !== 'string' || !/^[a-zA-Z0-9_-]{1,128}$/.test(workspace)) return { error: '工作区 ID 格式有误' };
    headers['X-Organization-Id'] = workspace;
  }
  if (input.checkOnly && (input.recall !== undefined || input.update !== undefined))
    return { error: '只读查重不能修改作品' };
  if (pending.has(id)) return { error: '该任务正在提交，请稍后核对交付页' };
  pending.add(id);
  let submitting = false;
  try {
    const post = (route, body, extra = {}) => request(route === 'reviews' ? 'https://create.ailingtu.cn/api/agent/reviews' : `https://create.ailingtu.cn/api/agent/delivery/${route}`, {
      method: 'POST', headers: { ...headers, ...extra }, body, redirect: 'error', signal: AbortSignal.timeout(180_000),
    });
    if (input.recall !== undefined) {
      const { no, file } = input.recall ?? {};
      if (videos || input.update || !Number.isSafeInteger(no) || no < 1 ||
          typeof file !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(file))
        return { error: '撤回须单独指定作品序号和当前文件 ID' };
      submitting = true;
      const response = await post('recall', JSON.stringify({ id, no, file }), { 'Content-Type': 'application/json' });
      if (response.status >= 400 && response.status < 500 && response.status !== 408)
        return { error: `撤回失败（HTTP ${response.status}），请核对权限和版本` };
      const result = response.ok && await response.json();
      if (result?.ok === true && result.no === no) return { ok: true, no, remaining: result.remaining };
      return { error: '撤回结果未确认，请核对交付页', uncertain: true };
    }
    const { candidates, error } = await deliveryFiles(videos, resolveVideo);
    if (error) return { error };
    if (input.update !== undefined) {
      const { no, file, previousCopy } = input.update ?? {};
      if (videos.length !== 1 || !Number.isSafeInteger(no) || no < 1 ||
          typeof file !== 'string' || !/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i.test(file) ||
          typeof previousCopy !== 'string' || previousCopy.length > 5000) {
        return { error: '修改文案须指定一条成片、作品序号、原视频文件 ID 和原文案' };
      }
      const body = JSON.stringify({ id, no, file, previousCopy, copy: videos[0].copy });
      submitting = true;
      const response = await post('copy', body, { 'Content-Type': 'application/json' });
      if (response.status === 409) return { error: '任务或文案已变动，请核对交付页' };
      if (response.status >= 400 && response.status < 500 && response.status !== 408)
        return { error: `文案修改失败（HTTP ${response.status}），请检查原作品和上传账号` };
      const result = response.ok && await response.json();
      if (result?.ok === true && typeof result.changed === 'boolean') return { ok: true, changed: result.changed };
      return { error: uncertain, uncertain: true };
    }
    const hashes = await deliveryFingerprints(candidates);
    if (hashes.error) return hashes;
    const { fingerprints } = hashes;
    if (input.review && (fingerprints.length !== 1 || input.review.sha256 !== fingerprints[0].sha256))
      return { error: '成片与审片确认版不一致，未提交' };
    const check = await post('check', JSON.stringify({ id, videos: fingerprints }), { 'Content-Type': 'application/json' });
    if (!check.ok) return { error: `查重失败（HTTP ${check.status}），未上传，请核对任务和服务版本` };
    const { matches } = await check.json();
    if (!Array.isArray(matches) || matches.some(m => !Number.isSafeInteger(m?.index) || !candidates[m.index] ||
        !Number.isSafeInteger(m.no) || m.no < 1 || !Number.isFinite(Date.parse(m.time)) || typeof m.file !== 'string'))
      return { error: '查重结果无效，未上传' };
    const skipped = matches.map(({ index, no, time, file }) => ({
      video: candidates[index].media[0].name, no, time, file,
      message: `已交付为 #${no}，本次跳过。如需更换封面或文案，请核对原作品。`,
    }));
    const skip = new Set(matches.map(m => m.index));
    if (input.checkOnly) return { ok: true, submitted: 0, matches, newVideos: candidates.length - skip.size };
    if (skip.size === candidates.length) return { ok: true, submitted: 0, skipped };
    const items = [];
    const ids = new Set();
    for (const [index, { media: attachments, copy }] of candidates.entries()) {
      if (skip.has(index)) continue;
      const uploaded = [];
      for (const { name, blob } of input.review ? attachments.slice(1) : attachments) {
        const form = new FormData();
        form.append('file', blob, name);
        const response = await post('media', form);
        if ([401, 403].includes(response.status)) return { error: '请检查用户 API Key 和工作区权限' };
        if (!response.ok) return { error: `${name} 上传失败（HTTP ${response.status}），未提交批次` };
        const media = await response.json();
        if (typeof media?.id !== 'string' || !media.id || ids.has(media.id)) return { error: '上传返回的文件编号无效，未提交批次' };
        ids.add(media.id);
        uploaded.push(media.id);
      }
      items.push({ kind: 'video', files: uploaded, copy });
    }
    const body = JSON.stringify(input.review ? {
      action: 'deliver', id: input.review.id, revision: input.review.revision,
      target: id, cover: items[0].files[0], copy: items[0].copy,
    } : { id, items });
    if (Buffer.byteLength(body) > 2_000_000) return { error: '批次文案总量过大，请分批提交' };
    submitting = true;
    const response = await post(input.review ? 'reviews' : 'batches', body, { 'Content-Type': 'application/json' });
    if (response.ok && (await response.json())?.ok === true)
      return skipped.length ? { ok: true, submitted: items.length, skipped } : { ok: true };
    if (response.status === 409 && (await response.json().catch(() => null))?.code === 'DUPLICATE_VIDEO')
      return { error: '任务中已有相同视频，整批未提交，请重新查重' };
    if (response.status >= 400 && response.status < 500 && ![408, 409].includes(response.status)) {
      return { error: `提交失败（HTTP ${response.status}），请检查任务编号、任务状态和工作区权限` };
    }
    return { error: uncertain, uncertain: true };
  } catch {
    if (input.recall !== undefined) return { error: '撤回结果未确认，请核对交付页', uncertain: true };
    return submitting ? { error: uncertain, uncertain: true } : { error: '读取或上传成片失败，未提交批次，请检查文件和网络' };
  } finally {
    pending.delete(id);
  }
}
