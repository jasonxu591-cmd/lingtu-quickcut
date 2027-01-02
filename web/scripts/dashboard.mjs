import { existsSync } from 'node:fs';
import { createUpdateCheck } from './release-update.mjs';
import { availableImages, videoCatalog, defaultImage, publicImage, publicModel } from './video-model.mjs';
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readFile, realpath } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join, resolve, sep } from 'node:path';
import { promisify } from 'node:util';
import { requireMediaTools } from './common.mjs';
import { archivedEditNotes, archivedProject, archivedPublicationPlan, deleteEditTask, deliveryVideo, invalidateProject, openableProject, projectExportTarget, projectIsBusy, imagePreference, saveImagePreference, saveVideoPreference, sectionDirectory, setDeliveryNote, videoPreference, watchProjectArchive, webRoot } from './project-status.mjs';
import { projectThumbnail } from './project-thumbnail.mjs';
import { projectCovers } from './project-covers.mjs';
import { readCliAuthorizations, readCliStatus, readLocalCliStatus, readCreatorLevel } from './cli-status.mjs';
import { deliveryDuration, streamDeliveryVideo } from './delivery-preview.mjs';
import { listTemplatePreviews, readTemplateAsset } from './template-preview.mjs';
import { transfer, library, templateUpdates } from './template-cloud.mjs';
import { readTemplates } from './template-catalog.mjs';

const checkUpdate = createUpdateCheck(JSON.parse(await readFile(join(webRoot, 'package.json'), 'utf8')));
const host = '127.0.0.1';
const port = Number(process.env.WORKFLOW_DASHBOARD_PORT ?? 4318);
const projectRoot = await realpath(resolve(webRoot, '..'));
const launcherProject = createHash('sha256')
  .update(process.platform === 'win32' ? projectRoot.replaceAll('\\', '/').toLowerCase() : projectRoot)
  .digest('hex');
const pagePaths = new Set(['/', '/assets', '/templates', '/tasks', '/delivery', '/products', '/authorizations', '/creator-level', '/video-jobs']);
const assets = new Map([
  ['/private-review.js', ['private-review.js','text/javascript; charset=utf-8']],
  ['/frame-feedback.js', ['frame-feedback.js','text/javascript; charset=utf-8']],
  ['/video-jobs.js', ['video-jobs.js', 'text/javascript; charset=utf-8']],
  ['/video-jobs.css', ['video-jobs.css', 'text/css; charset=utf-8']],
  ['/asset-library.js', ['asset-library.js','text/javascript; charset=utf-8']],
  ['/asset-library.css', ['asset-library.css','text/css; charset=utf-8']],
  ['/components/release-update.js', ['components/release-update.js', 'text/javascript; charset=utf-8']],
  ['/components/video-model.js', ['components/video-model.js', 'text/javascript; charset=utf-8']],
  ['/components/video-model.css', ['components/video-model.css', 'text/css; charset=utf-8']],
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/product-model.js', ['product-model.js', 'text/javascript; charset=utf-8']],
  ['/product-library.js', ['product-library.js', 'text/javascript; charset=utf-8']],
  ['/product-library.css', ['product-library.css', 'text/css; charset=utf-8']],
  ['/publication-copy.js', ['publication-copy.js', 'text/javascript; charset=utf-8']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript; charset=utf-8']],
  ['/components/dropdown.js', ['components/dropdown.js', 'text/javascript; charset=utf-8']],
  ['/components/dropdown.css', ['components/dropdown.css', 'text/css; charset=utf-8']],
  ['/components/cli-status.js', ['components/cli-status.js', 'text/javascript; charset=utf-8']],
  ['/components/cli-status.css', ['components/cli-status.css', 'text/css; charset=utf-8']],
  ['/components/confirm-dialog.js', ['components/confirm-dialog.js', 'text/javascript; charset=utf-8']],
  ['/components/confirm-dialog.css', ['components/confirm-dialog.css', 'text/css; charset=utf-8']],
  ['/quickcut-icon.png', ['quickcut-icon.png', 'image/png']],
  ['/web/assets/emoji/noto-emoji/3D/png/512/emoji_u1f62e.png', ['../assets/emoji/noto-emoji/3D/png/512/emoji_u1f62e.png', 'image/png']],
]);
const opening = new Set();
const exporting = new Set();
const trashing = new Set();
const projectStreams = new Set();
let latestProjectEvent;
let syncProjects;
const trashingTemplates = new Set();
const run = promisify(execFile);
const trashScript = `
ObjC.import('Foundation');
function run(argv) {
  const url = $.NSURL.fileURLWithPath(argv[0]);
  if (!$.NSFileManager.defaultManager.trashItemAtURLResultingItemURLError(url, null, null)) {
    throw Error('无法移到废纸篓');
  }
}
`;

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
}

async function saveDeliveryNote(req, res, origin, id, file) {
  if (req.headers.origin !== origin) return send(res, 403, { error: '请从成品库编辑备注' });
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 2048) {
      req.resume();
      return send(res, 413, { error: '备注最多 120 字' });
    }
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return send(res, 400, { error: '无法读取备注' });
  }
  if (typeof body?.note !== 'string' || /[\r\n]/.test(body.note) || body.note.length > 120) {
    return send(res, 400, { error: '备注请填写一行，最多 120 字' });
  }
  const note = body.note.trim();
  if (!setDeliveryNote(id, file, note)) return send(res, 404, { error: '成片未找到或已移走' });
  syncProjects();
  return send(res, 200, { note });
}

function broadcastProjects(data) {
  const event = `data: ${JSON.stringify(data)}\n\n`;
  if (event === latestProjectEvent) return;
  latestProjectEvent = event;
  for (const stream of projectStreams) {
    // A slow client can reconnect and receive the current list as a single snapshot.
    if (stream.writableNeedDrain) stream.destroy();
    else stream.write(event);
  }
}

function streamProjects(res) {
  if (!latestProjectEvent) syncProjects();
  res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8' });
  res.write(latestProjectEvent);
  projectStreams.add(res);
  res.on('close', () => projectStreams.delete(res));
}

function moveToTrash(directory) {
  return run('/usr/bin/osascript', ['-l', 'JavaScript', '-e', trashScript, directory], { timeout: 30_000 });
}

let removingProductImage = false;

async function productLibrary(req, res, origin, url) {
  const action = url.pathname.split('/')[3] ?? 'list';
  const removing = action === 'trash';
  if (removing) {
    if (req.method !== 'POST' || req.headers.origin !== origin) return send(res, 403, { error: '请从产品库操作' });
    if (process.platform !== 'darwin') return send(res, 400, { error: '当前系统不支持移到废纸篓' });
    if (removingProductImage) return send(res, 409, { error: '正在移除参考图，请稍后再试' });
    removingProductImage = true;
  } else if (req.method !== 'GET') return send(res, 405, { error: '请求方式不支持' });

  try {
    const python = join(projectRoot, '.workflow/product-env', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
    const params = Object.fromEntries(url.searchParams);
    const { stdout } = await run(python, ['-B', join(webRoot, 'scripts/product_library.py'), action,
      JSON.stringify(params), ...(removing ? [trashScript] : [])], { cwd: projectRoot, maxBuffer: 16 * 1024 * 1024 });
    const result = JSON.parse(stdout);
    if (result.status) return send(res, result.status, { error: result.error ?? '素材图片暂时无法找到' });
    if (action === 'image') {
      const body = await readFile(result.path);
      res.writeHead(200, { 'Content-Type': result.type, 'Cache-Control': 'private, no-cache' });
      return res.end(body);
    }
    return send(res, 200, result);
  } catch (error) {
    return send(res, 503, { error: error.code === 'ENOENT' ? '请先安装产品库运行环境' :
      removing ? '暂时无法移到废纸篓，请刷新后重试' : '产品素材暂时无法读取' });
  } finally {
    if (removing) removingProductImage = false;
  }
}

async function trashTemplate(req, res, origin, id) {
  if (req.headers.origin !== origin) return send(res, 403, { error: '请从模板库删除模板' });
  const templates = readTemplates();
  const matches = templates.filter(template => template.id === id);
  if (!matches.length) return send(res, 404, { error: '模板已移除，请刷新模板库' });
  if (matches.length > 1) return send(res, 409, { error: '存在重复的模板 ID，请先核对模板库' });
  const [template] = matches;
  const dependents = templates.filter(other => other !== template && other.dependsOn?.includes(id));
  if (dependents.length) {
    const names = dependents.map(other => `「${other.name}」`).join('、');
    return send(res, 409, { error: `${names}仍依赖这个模板，请先移除依赖它的模板` });
  }
  if (process.platform !== 'darwin') return send(res, 503, { error: '此操作需要 macOS' });
  if (trashingTemplates.has(template.dir)) return send(res, 409, { error: '模板正在移除' });

  trashingTemplates.add(template.dir);
  try {
    await moveToTrash(template.dir);
    return send(res, 200, {});
  } catch {
    return send(res, 503, { error: '暂时无法将模板移到废纸篓' });
  } finally {
    trashingTemplates.delete(template.dir);
  }
}

function launchProject(path) {
  return new Promise((resolve, reject) => {
    execFile(process.execPath, [join(webRoot, 'scripts/openfilm.mjs'), 'open', '--browser', path],
      { cwd: webRoot, timeout: 45_000 }, error => error ? reject(error) : resolve());
  });
}

function runTaskExport(id, version, revision) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [join(webRoot, 'scripts/export-task.mjs'), id, version, String(revision)], {
      cwd: webRoot, stdio: ['ignore', 'inherit', 'inherit'],
    });
    child.once('error', reject);
    child.once('exit', code => code === 0 ? resolve() : reject(new Error('导出失败')));
  });
}

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'");
  const origin = `http://${host}:${server.address().port}`;

  try {
    if (req.headers.host !== new URL(origin).host) return send(res, 403, { error: '请使用面板的本机地址' });
    const url = new URL(req.url, origin);
    if (req.method === 'GET' && url.pathname === '/api/launcher-ready') {
      if (req.headers['x-quickcut-project'] !== launcherProject) return send(res, 404, { error: '项目不匹配' });
      res.writeHead(204);
      return res.end();
    }
    if (url.pathname === '/api/private-review') {
      const { reviewRoute } = await import('./private-review.mjs');
      return await reviewRoute(req,res,send,origin,url);
    }
    if (url.pathname === '/api/frame-feedback') {
      const {feedbackRoute}=await import('./frame-feedback.mjs');
      return await feedbackRoute(req,res,send,origin,url);
    }
    if (url.pathname === '/api/video-jobs' && ['GET', 'POST'].includes(req.method)) {
      const { videoJobsRoute } = await import('./video-jobs.mjs');
      return await videoJobsRoute(req, res, send, origin);
    }
    const path = url.pathname.replace(/\/$/, '') || '/';
    if (req.method === 'GET' && path.startsWith('/api/assets/') && existsSync(join(webRoot, 'scripts/shared-assets/routes.mjs'))) {
      const { assetRoute } = await import('./shared-assets/routes.mjs');
      return await assetRoute(req, res, url);
    }
    const asset = assets.get(pagePaths.has(path) ? '/' : url.pathname);
    if (req.method === 'GET' && asset) {
      const [file, type] = asset;
      const body = await readFile(join(webRoot, 'dashboard', file));
      res.writeHead(200, { 'Content-Type': type });
      return res.end(body);
    }
    if (['/api/product-library', '/api/product-library/model', '/api/product-library/image', '/api/product-library/trash'].includes(url.pathname)) {
      return await productLibrary(req, res, origin, url);
    }
    if (req.method === 'GET' && url.pathname === '/api/projects/events') {
      return streamProjects(res);
    }
    if (req.method === 'GET' && url.pathname === '/api/projects') {
      const data = syncProjects(url.searchParams.get('refresh') === '1');
      return send(res, data.error ? 500 : 200, data);
    }
    const deliveryNote = url.pathname.match(/^\/api\/projects\/([^/]+)\/delivery\/note$/);
    if (req.method === 'PUT' && deliveryNote) {
      return await saveDeliveryNote(req, res, origin, decodeURIComponent(deliveryNote[1]), url.searchParams.get('file'));
    }
    if (['/api/video-model', '/api/image-model'].includes(url.pathname) && ['GET', 'PUT'].includes(req.method)) {
      const image = url.pathname === '/api/image-model';
      const save = image ? saveImagePreference : saveVideoPreference;
      const describe = image ? publicImage : publicModel;
      const saving = req.method === 'PUT';
      if (saving && req.headers.origin !== origin) return send(res, 403, { error: '请从工作台切换模型' });
      const result = await (image ? availableImages().then(options => ({ options })) : videoCatalog()).catch(() => null);
      if (!result) return send(res, 503, { error: '无法读取模型，请检查 CLI 版本和授权' });
      const { options: catalog, autoUnavailable, manualUnavailable } = result;
      let selected = image ? imagePreference() : videoPreference();
      if (saving) {
        const option = catalog.find(({ info }) => info.id === url.searchParams.get('id'));
        if (!option) return send(res, 400, { error: '该规格暂不可用，请刷新目录' });
        selected = save(option.spec);
      } else if (!selected) {
        const first = image ? defaultImage(catalog) : catalog.find(({ info }) => info.auto && info.tier === 'economy');
        if (first) selected = save(first.spec, true);
      }
      return send(res, 200, { autoUnavailable, manualUnavailable, current: selected && describe(selected, catalog), options: catalog.map(option => option.info) });
    }
    if (req.method === 'GET' && url.pathname === '/api/release-update') {
      return send(res, 200, { update: await checkUpdate() });
    }
    if (req.method === 'GET' && req.url === '/api/cli-status/local') {
      res.setHeader('Cache-Control', 'no-store');
      return send(res, 200, await readLocalCliStatus());
    }
    if (req.method === 'GET' && req.url === '/api/cli-status') {
      return send(res, 200, await readCliStatus());
    }
    if (req.method === 'GET' && url.pathname === '/api/creator-level') {
      return send(res, 200, await readCreatorLevel());
    }
    if (req.method === 'GET' && url.pathname === '/api/cli-authorizations') {
      return send(res, 200, await readCliAuthorizations());
    }
    if (req.method === 'GET' && url.pathname === '/api/templates') {
      return send(res, 200, { templates: listTemplatePreviews(), library });
    }
    if (req.method === 'POST' && url.pathname === '/api/templates/updates') {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从本地模板库操作' });
      return send(res, 200, await templateUpdates());
    }
    if (req.method === 'POST' && url.pathname === '/api/assets/motion-transfer') {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从本地资产库操作' });
      try {
        const { motionTransfer } = await import('./shared-assets/motion-cloud.mjs');
        return send(res, 200, await motionTransfer(req));
      } catch (error) {
        return send(res, 400, { error: error instanceof RangeError ? error.message : '未能确认同步结果，请检查网络和云端模板' });
      }
    }
    if (req.method === 'POST' && url.pathname === '/api/templates/transfer') {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从本地模板库操作' });
      try {
        const result = await transfer(req);
        if (Buffer.isBuffer(result)) {
          res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Cache-Control': 'no-store' });
          return res.end(result);
        }
        return send(res, 200, result);
      } catch (error) {
        return send(res, 400, { error: error instanceof RangeError ? error.message : '操作失败，请检查网络和模板文件' });
      }
    }
    const templateTrash = url.pathname.match(/^\/api\/templates\/([^/]+)\/trash$/);
    if (req.method === 'POST' && templateTrash) {
      return await trashTemplate(req, res, origin, decodeURIComponent(templateTrash[1]));
    }
    if (['GET', 'HEAD'].includes(req.method) && url.pathname === '/api/delivery-video') {
      if (await streamDeliveryVideo(req, res, url.searchParams.get('project'), url.searchParams.get('file'))) return;
      return send(res, 404, { error: '成片未找到或已移走' });
    }
    if (req.method === 'GET' && url.pathname === '/api/delivery-duration') {
      const duration = await deliveryDuration(url.searchParams.get('project'), url.searchParams.get('file'));
      return send(res, 200, { duration });
    }
    if (req.method === 'GET' && url.pathname.startsWith('/templates/')) {
      const asset = await readTemplateAsset(url.pathname);
      if (!asset) return send(res, 404, { error: '模板预览文件不存在' });
      if (asset.type.startsWith('text/html')) {
        res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'unsafe-inline'; sandbox allow-scripts; frame-ancestors 'self'; base-uri 'none'");
      } else if (url.pathname.endsWith('/assets/lingtu-ai-logo.png')) {
        // The sandboxed previews use template PNGs as CSS masks.
        res.setHeader('Access-Control-Allow-Origin', 'null');
      }
      res.writeHead(200, { 'Content-Type': asset.type });
      return res.end(asset.body);
    }
    if (req.method === 'GET' && url.pathname === '/api/project-cover') {
      const id = url.searchParams.get('project');
      const videoId = url.searchParams.get('video');
      let directory;
      if (videoId !== null) {
        const project = archivedProject(id);
        const delivery = project && sectionDirectory(project, 'delivery');
        const video = delivery && deliveryVideo(delivery, videoId);
        if (video) directory = dirname(video.path);
      } else {
        directory = openableProject(id, url.searchParams.get('version') ?? undefined);
      }
      const cover = directory && projectCovers(directory).find(item => item.id === url.searchParams.get('file'));
      if (cover) {
        try {
          const file = await realpath(cover.path);
          if (file === cover.path && file.startsWith(directory + sep)) {
            const body = await readFile(file);
            res.writeHead(200, { 'Content-Type': cover.type });
            return res.end(body);
          }
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error;
        }
      }
      return send(res, 404, { error: '封面未找到或已移走' });
    }
    if (req.method === 'GET' && url.pathname === '/api/publication-plan') {
      const id = url.searchParams.get('project');
      const file = archivedPublicationPlan(id, url.searchParams.get('version') ?? undefined, url.searchParams.get('video'));
      if (file) {
        try {
          const path = await realpath(file);
          const root = await realpath(archivedProject(id));
          if (path.startsWith(root + sep)) return send(res, 200, { text: await readFile(path, 'utf8') });
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error;
        }
      }
      return send(res, 404, { error: '发布计划未找到或已移走' });
    }
    if (req.method === 'GET' && url.pathname === '/api/edit-notes') {
      const file = archivedEditNotes(url.searchParams.get('project'));
      if (file) {
        try {
          const path = await realpath(file);
          const folder = await realpath(dirname(file));
          if (dirname(path) === folder) return send(res, 200, { text: await readFile(path, 'utf8') });
        } catch (error) {
          if (!['ENOENT', 'ENOTDIR', 'EISDIR'].includes(error.code)) throw error;
        }
      }
      return send(res, 404, { error: '剪辑记录未找到或已移走' });
    }
    if (req.method === 'GET' && url.pathname === '/api/thumbnail') {
      const id = url.searchParams.get('project');
      const version = url.searchParams.get('version') ?? undefined;
      const file = url.searchParams.get('file') ?? undefined;
      const body = await projectThumbnail(id, version, url.searchParams.get('section'), file);
      if (!body) return send(res, 404, { error: '暂无预览图' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-cache' });
      return res.end(body);
    }
    const exportTask = url.pathname.match(/^\/api\/projects\/([^/]+)\/edit\/export$/);
    if (req.method === 'POST' && exportTask) {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从任务面板确认导出' });
      const id = decodeURIComponent(exportTask[1]);
      const version = url.searchParams.get('version');
      const revision = Number(url.searchParams.get('revision'));
      if (exporting.has(id) || opening.has(id) || trashing.has(id)) {
        return send(res, 409, { error: '工程正在处理，请稍后再试' });
      }
      const target = projectExportTarget(id, version, revision);
      if (target.error) return send(res, target.status, { error: target.error });
      try {
        requireMediaTools();
      } catch (error) {
        return send(res, 503, { error: error.message });
      }
      exporting.add(id);
      try {
        await runTaskExport(id, version, revision);
        return send(res, 200, {});
      } catch {
        return send(res, 503, { error: '导出或校验失败，请在「需关注」里重试' });
      } finally {
        exporting.delete(id);
        invalidateProject(target.project);
        syncProjects();
      }
    }
    const task = url.pathname.match(/^\/api\/projects\/([^/]+)\/edit\/task$/);
    if (req.method === 'DELETE' && task) {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从任务面板删除任务' });
      const id = decodeURIComponent(task[1]);
      const project = archivedProject(id);
      if (!project) return send(res, 404, { error: '项目归档已移走' });
      if (exporting.has(id) || projectIsBusy(id)) return send(res, 409, { error: '项目正在处理，请稍后再删除任务' });
      deleteEditTask(project);
      syncProjects();
      return send(res, 200, {});
    }
    const manage = url.pathname.match(/^\/api\/projects\/([^/]+)\/(edit\/folder|delivery\/(?:folder|trash))$/);
    if (req.method === 'POST' && manage) {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从任务面板操作目录' });
      const [, key, operation] = manage;
      const [section, action] = operation.split('/');
      const id = decodeURIComponent(key);
      const project = archivedProject(id);
      const version = url.searchParams.get('version');
      const fileId = url.searchParams.get('file');
      const directory = project && (section === 'edit' && version !== null
        ? openableProject(id, version) : sectionDirectory(project, section));
      if (!directory) return send(res, 404, { error: '目录未创建或已移走' });
      const video = section === 'delivery' && fileId !== null ? deliveryVideo(directory, fileId) : null;
      if (section === 'delivery' && fileId !== null && !video) return send(res, 404, { error: '成片未找到或已移走' });
      if (action === 'trash' && !video) return send(res, 400, { error: '请选择要移除的成片' });
      if (process.platform !== 'darwin') return send(res, 503, { error: '此操作需要 macOS' });
      if (action === 'folder') {
        try {
          await run('/usr/bin/open', [video ? dirname(video.path) : directory], { timeout: 10_000 });
          return send(res, 200, {});
        } catch {
          return send(res, 503, { error: '暂时无法打开目录' });
        }
      }
      if (trashing.has(id) || opening.has(id) || exporting.has(id) || projectIsBusy(id)) {
        return send(res, 409, { error: '项目正在处理，请稍后再移除成片' });
      }
      trashing.add(id);
      try {
        await moveToTrash(video.path);
        invalidateProject(project);
        syncProjects();
        return send(res, 200, {});
      } catch {
        return send(res, 503, { error: '暂时无法将成片移到废纸篓' });
      } finally {
        trashing.delete(id);
      }
    }
    const open = req.url.match(/^\/api\/projects\/([^/]+)\/open(?:\/([^/]+))?$/);
    if (req.method === 'POST' && open) {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从任务面板打开工程' });
      const id = decodeURIComponent(open[1]);
      const path = openableProject(id, open[2] && decodeURIComponent(open[2]));
      if (!path) return send(res, 404, { error: '工程暂未生成或已移走' });
      if (opening.has(id) || trashing.has(id)) return send(res, 409, { error: '工程正在处理' });
      try {
        requireMediaTools();
      } catch (error) {
        return send(res, 503, { error: error.message });
      }
      opening.add(id);
      try {
        await launchProject(path);
        return send(res, 200, {});
      } finally {
        opening.delete(id);
      }
    }
    return send(res, 404, { error: '页面不存在' });
  } catch (error) {
    // Studio command output may include the local sign-in URL.
    if (res.headersSent) return res.destroy();
    return send(res, 500, { error: req.method === 'GET' ? '无法读取项目归档，请检查本机磁盘' : '暂时无法执行操作，请重试' });
  }
});

server.listen(port, host, () => {
  syncProjects = watchProjectArchive(broadcastProjects);
  void import("./private-review.mjs").then(({watchReviews})=>watchReviews()).catch(()=>console.error("无法启动审片同步，请检查依赖"));
  console.log(`剪辑任务面板 http://${host}:${server.address().port}`);
});
