import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { join, relative, sep } from 'node:path';
import {
  constants,
  copyFileSync,
  existsSync,
  readFileSync,
  writeFileSync,
  renameSync,
  openAsBlob,
  statSync,
  readdirSync,
  rmSync,
  realpathSync,
} from 'node:fs';
import QRCode from 'qrcode';
import { createCliKey } from './cli-status.mjs';
import {
  archive,
  archivedProject,
  deliveryVideo,
  listProjects,
  openableProject,
  sectionDirectory,
} from './project-status.mjs';
import { directory, revision } from './edit-versions.mjs';
import { probe, root } from './common.mjs';
import { editTaskEntries } from '../dashboard/video-jobs.js';
import { feedbackCommand, importReviewMark } from './frame-feedback.mjs';
import { prepareDelivery, submitDelivery } from './delivery-submit.mjs';

const production = 'https://create.ailingtu.cn';
const origin = process.env.QUICKCUT_REVIEW_ORIGIN || production;
if (origin !== production && !/^http:\/\/127\.0\.0\.1:\d{1,5}$/.test(origin))
  throw Error('审片仅支持正式站或本机测试');
const hash = (data) => createHash('sha256').update(data).digest('hex');
const store = () =>
  directory(join(directory(join(directory(join(root, '.workflow')), 'reviews')), hash(archive + origin)));
// Dashboard polling and Agent commands can run in different processes.
function claim(file) {
  const lock = file + '.lock';
  try {
    writeFileSync(lock, String(process.pid), { mode: 0o600, flag: 'wx' });
  } catch (e) {
    if (e.code !== 'EEXIST') throw e;
    const pid = Number(readFileSync(lock, 'utf8'));
    if (Number.isSafeInteger(pid) && pid > 0) {
      try {
        process.kill(pid, 0);
      } catch (error) {
        if (error.code === 'ESRCH') {
          rmSync(lock);
          return claim(file);
        }
      }
    }
    throw problem('正在同步审片，请稍后再试');
  }
  return () => rmSync(lock, { force: true });
}
const problem = (message) => Object.assign(Error(message), { publicMessage: message });
const active = (s) => ['review', 'changes', 'approved'].includes(s);
const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
function save(file, data) {
  const tmp = file + '.' + randomUUID();
  writeFileSync(tmp, JSON.stringify(data), { mode: 0o600, flag: 'wx' });
  renameSync(tmp, file);
}
function current(id, version) {
  const entry = editTaskEntries(listProjects({ refresh: true })).find(
    (e) => e.project.id === id && e.version?.id === version,
  );
  if (!entry || entry.project.busy || !entry.exportedFile || !entry.exportedFile.endsWith('.mp4'))
    throw problem('请先预览、确认并导出当前工程的 MP4 成片');
  const file = entry.exportedFile;
  const video = deliveryVideo(sectionDirectory(archivedProject(id), 'delivery'), file);
  if (!video) throw problem('成片已移走');
  const info = statSync(video.path);
  if (info.size > 100 * 1024 ** 2 || info.size === 0) throw problem('请使用不超过 100 MiB 的 MP4');
  return {
    entry: { project: id, file, revision: info.mtimeMs },
    movie: video.path,
    title: entry.title,
    sha256: hash(readFileSync(video.path)),
  };
}
async function client(workspace) {
  const key = origin === production ? await createCliKey(origin) : process.env.QUICKCUT_REVIEW_TEST_KEY;
  if (!key) throw problem('请先在本机授权灵途创作');
  if (workspace && !/^[\w-]{1,128}$/.test(workspace)) throw problem('请检查工作区编号');
  const headers = { Authorization: 'Bearer ' + key, ...(workspace ? { 'X-Organization-Id': workspace } : {}) };
  async function post(input) {
    const media = input instanceof FormData;
    const response = await fetch(origin + '/api/agent/' + (media ? 'delivery/media' : 'reviews'), {
      method: 'POST',
      redirect: 'error',
      headers: media ? headers : { ...headers, 'Content-Type': 'application/json' },
      body: media ? input : JSON.stringify(input),
      signal: AbortSignal.timeout(media ? 180000 : 20000),
    }).catch(() => {
      throw problem('连接中断，操作结果未知，请先同步核对');
    });
    const result = await response.json().catch(() => null);
    if (!response.ok || !result)
      throw Object.assign(
        problem(result?.error || '审片请求失败，请检查账号和服务版本（' + response.status + '）'),
        { status: response.status },
      );
    return result;
  }
  return { key, post };
}
async function upload(post, movie) {
  const body = new FormData();
  body.append('file', await openAsBlob(movie, { type: 'video/mp4' }), 'review.mp4');
  return (await post(body)).id;
}
function localTarget(id, version) {
  const project = archivedProject(id),
    path = project && openableProject(id, version);
  const edit = project && sectionDirectory(project, 'edit');
  if (
    !path ||
    !edit ||
    relative(realpathSync(edit), path) !== version ||
    !(version === 'latest' || version.startsWith('latest' + sep))
  )
    throw problem('请选择当前工程');
  return { project, path };
}
const fileFor = (id, version) => join(store(), hash(JSON.stringify([id, version])) + '.json');
function snapshot(session, sha) {
  if (!/^[0-9a-f]{64}$/.test(sha)) throw problem('审片视频标识无效');
  return join(store(), session.id + '-' + sha + '.mp4');
}
export function reviewSummary(id, version) {
  if (!version) return;
  try {
    const { state, round, comments, checkedAt } = read(fileFor(id, version));
    return { state, round, comments, checkedAt };
  } catch {
    return undefined;
  }
}
export async function review(id, version, options = {}) {
  const { project, path } = localTarget(id, version);
  const file = fileFor(id, version);
  const release = claim(file);
  try {
    let session = existsSync(file) ? read(file) : null;
    const { action = 'sync' } = options;
    if (session && (!/^[a-f0-9-]{36}$/.test(session.id) || session.project !== id || session.version !== version))
      throw problem('审片记录与工程不匹配');
    if (action === 'plan') {
      const { entry, sha256, title } = current(id, version);
      return { entry, sha256, title, edit: revision(path), review: session?.id };
    }
    if (!session && action === 'sync') return { state: 'none' };
    if (!session && action !== 'create') throw problem('请先创建邀请');
    const workspace = action === 'create' ? options.workspace : session.workspace;
    if (options.workspace && options.workspace !== workspace) throw problem('请沿用送审工作区');
    const { post, key } = await client(workspace);
    let data;
    async function sync() {
      data = await post({ action: 'status', id: session.id });
      if (session.state !== data.state || session.revision !== data.revision) {
        session.state = data.state;
        session.revision = data.revision;
        Object.assign(session, {
          round: data.round,
          comments: data.comments.length,
          checkedAt: new Date().toISOString(),
        });
        save(file, session);
      }
      if (data.state === 'revoked') return;
      if (session.imported === data.revision) return;
      const items = feedbackCommand(project, path, version).items;
      for (const [i, round] of data.rounds.entries()) {
        const pending = round.comments.filter((c) => !items.some((item) => item.id === c.id));
        if (!pending.length) continue;
        const movie = snapshot(session, round.sha256);
        if (!existsSync(movie) || hash(readFileSync(movie)) !== round.sha256)
          throw problem('本机缺少本轮审片副本，请恢复后同步');
        const meta = probe(movie).streams.find((s) => s.codec_type === 'video');
        for (const comment of pending)
          await importReviewMark(project, path, version, round, i + 1, comment, movie, meta);
      }
      session.imported = data.revision;
    }
    if (action === 'create') {
      if (session && !['revoked', 'expired'].includes(session.state)) throw problem('已有邀请，请先同步或撤销');
      if (
        !Number.isInteger(options.days) ||
        options.days < 1 ||
        options.days > 30 ||
        (options.password !== undefined &&
          (typeof options.password !== 'string' || options.password.length < 6 || options.password.length > 80))
      )
        throw problem('有效期 1–30 天，密码可留空或设为 6–80 位');
    } else if (action === 'revoke') {
      if (session.id !== options.id) throw problem('邀请已变化，请重新确认');
      data = await post({ action: 'status', id: session.id });
      if (data.state !== 'revoked')
        data = await post({ action: 'revoke', id: session.id, revision: data.revision });
    } else {
      try {
        await sync();
      } catch (error) {
        if (session.state === 'pending' && error.status === 404) {
          throw problem('尚未找到刚创建的邀请，请用原账号同步核实后再操作');
        }
        throw error;
      }
    }
    if (['create', 'revise'].includes(action)) {
      const { movie, title, sha256 } = current(id, version);
      const edit = revision(path);
      if (sha256 !== options.sha256 || edit !== options.edit) throw problem('工程或成片已变化，请重新核对');
      if (
        action === 'revise' &&
        (session.id !== options.id ||
          data.revision !== options.revision ||
          !['review', 'changes'].includes(data.state) ||
          data.rounds.at(-1).sha256 === sha256)
      )
        throw problem('请同步反馈后核对改稿和版本');
      const summary = options.summary?.trim() || '';
      if (summary.length > 500) throw problem('改稿说明最多 500 字');
      if (action === 'create')
        session = {
          id: randomUUID(),
          token: randomBytes(32).toString('hex'),
          project: id,
          version,
          workspace,
          state: 'pending',
        };
      const copy = snapshot(session, sha256);
      if (existsSync(copy) && hash(readFileSync(copy)) !== sha256) throw problem('本地审片副本已变更');
      if (!existsSync(copy)) copyFileSync(movie, copy, constants.COPYFILE_FICLONE | constants.COPYFILE_EXCL);
      const duration = Number(probe(copy).format.duration);
      if (!Number.isFinite(duration) || duration <= 0 || duration > 86400 || hash(readFileSync(copy)) !== sha256)
        throw problem('成片无法读取或已变化');
      let media;
      try {
        media = await upload(post, copy);
      } catch (error) {
        if (action === 'create') rmSync(copy, { force: true });
        throw error;
      }
      if (revision(path) !== edit || current(id, version).sha256 !== sha256)
        throw problem('上传期间版本发生变化，未发出邀请');
      const source = { file: media, sha256, edit, duration, summary };
      if (action === 'create') {
        save(file, session);
        try {
          data = await post({
            action,
            id: session.id,
            title: title.slice(0, 120),
            tokenHash: hash(session.token),
            days: options.days,
            password: options.password,
            source,
          });
        } catch (error) {
          if ([400, 401, 403, 413, 422, 429].includes(error.status)) {
            rmSync(file, { force: true });
            rmSync(copy, { force: true });
          }
          throw error;
        }
      } else data = await post({ action, id: session.id, revision: data.revision, source });
    }
    if (['preview', 'deliver'].includes(action)) {
      const round = data.rounds.at(-1);
      const { entry, sha256 } = current(id, version);
      if (data.state !== 'approved' || round.sha256 !== sha256 || round.edit !== revision(path))
        throw problem('只有客户确认且未变更的当前版本能交付');
      const videos = await prepareDelivery([entry], options);
      if (
        typeof options.target !== 'string' ||
        !/^(?:https:\/\/create\.ailingtu\.cn\/delivery\/project\/)?[a-z0-9]{12}\/?$/.test(options.target)
      )
        throw problem('请提供交付链接或 12 位任务编号');
      const confirmation = hash(
        JSON.stringify([session.id, data.revision, videos, options.target, workspace, sha256]),
      );
      if (action === 'preview')
        return {
          videos,
          confirmation,
          workspace,
          target: options.target,
          platform: options.platform,
          ratio: options.ratio,
          round: data.round,
        };
      if (!options.target || options.confirmation !== confirmation)
        throw problem('请按当前目标与文案重新预览后确认');
      const request = (url, args) => fetch(url.replace(production, origin), args);
      const receipt = await submitDelivery(
        {
          target: options.target,
          videos,
          workspace,
          key,
          review: { id: session.id, revision: data.revision, sha256 },
        },
        undefined,
        request,
      );
      if (receipt.error || receipt.skipped) return receipt;
      try {
        await sync();
      } catch {
        return {
          receipt,
          state: 'delivered',
          target: options.target,
          warning: '交付已成功，状态待同步，请勿重复提交',
        };
      }
      for (const round of data.rounds) rmSync(snapshot(session, round.sha256), { force: true });
      return { receipt, state: data.state, delivery: data.delivery };
    }
    if (session.revision !== data.revision || session.state !== data.state || !session.round) {
      Object.assign(session, {
        state: data.state,
        revision: data.revision,
        round: data.round,
        comments: data.comments.length,
        checkedAt: new Date().toISOString(),
      });
    }
    if (!existsSync(file) || JSON.stringify(read(file)) !== JSON.stringify(session)) save(file, session);
    if (['expired', 'revoked', 'delivered'].includes(data.state)) {
      for (const round of data.rounds) rmSync(snapshot(session, round.sha256), { force: true });
    }
    const link = active(data.state) ? origin + '/review/' + session.id + '#' + session.token : undefined;
    const currentRound = data.rounds.at(-1);
    return {
      sha256: currentRound.sha256,
      id: session.id,
      link,
      workspace,
      revision: data.revision,
      round: data.round,
      state: data.state,
      protected: data.protected,
      expiresAt: data.expiresAt,
      delivery: data.delivery,
      approved: data.approved,
      comments: data.comments,
      stale: currentRound.edit !== revision(path),
      qr: link && options.qr ? await QRCode.toDataURL(link, { width: 240, margin: 2 }) : undefined,
    };
  } finally {
    release();
  }
}

export async function reviewRoute(req, res, send, origin, url) {
  if (
    req.method !== 'POST' ||
    req.headers.origin !== origin ||
    !req.headers['content-type']?.startsWith('application/json')
  )
    return send(res, 403, { error: '请从本机任务面板操作' });
  try {
    const chunks = [];
    let size = 0;
    for await (const chunk of req.iterator({ destroyOnReturn: false })) {
      if ((size += chunk.length) > 8192) {
        req.resume();
        throw problem('请求过长');
      }
      chunks.push(chunk);
    }
    const options = JSON.parse(Buffer.concat(chunks).toString());
    if (!['sync', 'plan', 'create', 'revoke', 'revise'].includes(options.action)) throw problem('不支持此操作');
    const data = await review(url.searchParams.get('project'), url.searchParams.get('version'), {
      ...options,
      qr: true,
    });
    return send(res, 200, data);
  } catch (e) {
    return send(res, 400, { error: e.publicMessage || '审片操作未完成，请同步核对成片和账号' });
  }
}

// Poll only previously created invitations, staggered across active projects.
export function watchReviews() {
  let cursor = 0,
    busy = false;
  const timer = setInterval(async () => {
    if (busy) return;
    busy = true;
    try {
      const sessions = readdirSync(store())
        .filter((f) => /^[a-f0-9]{64}\.json$/.test(f))
        .flatMap((f) => {
          try {
            return [read(join(store(), f))];
          } catch {
            return [];
          }
        })
        .filter((s) => active(s.state));
      const session = sessions[cursor++ % sessions.length];
      if (session) await review(session.project, session.version);
    } catch {
      /* The interactive sync reports account and connection errors. */
    } finally {
      busy = false;
    }
  }, 15000);
  timer.unref();
}
