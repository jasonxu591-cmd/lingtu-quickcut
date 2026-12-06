import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { promisify } from 'node:util';
import { requireMediaTools } from './common.mjs';
import { archivedProject, deleteEditTask, deliveryVideo, invalidateProject, openableProject, projectIsBusy, sectionDirectory, watchProjectArchive, webRoot } from './project-status.mjs';
import { projectThumbnail } from './project-thumbnail.mjs';
import { readCliStatus } from './cli-status.mjs';
import { deliveryDuration, streamDeliveryVideo } from './delivery-preview.mjs';
import { listTemplatePreviews, readTemplateAsset } from './template-preview.mjs';
import { readTemplates } from './template-catalog.mjs';

const host = '127.0.0.1';
const port = Number(process.env.WORKFLOW_DASHBOARD_PORT ?? 4318);
const pagePaths = new Set(['/', '/templates', '/tasks', '/delivery']);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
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

const server = createServer(async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Security-Policy', "default-src 'self'; frame-ancestors 'none'; base-uri 'none'");
  const origin = `http://${host}:${server.address().port}`;

  try {
    if (req.headers.host !== new URL(origin).host) return send(res, 403, { error: '请使用面板的本机地址' });
    const url = new URL(req.url, origin);
    const path = url.pathname.replace(/\/$/, '') || '/';
    const asset = assets.get(pagePaths.has(path) ? '/' : url.pathname);
    if (req.method === 'GET' && asset) {
      const [file, type] = asset;
      const body = await readFile(join(webRoot, 'dashboard', file));
      res.writeHead(200, { 'Content-Type': type });
      return res.end(body);
    }
    if (req.method === 'GET' && url.pathname === '/api/projects/events') {
      return streamProjects(res);
    }
    if (req.method === 'GET' && url.pathname === '/api/projects') {
      const data = syncProjects(url.searchParams.get('refresh') === '1');
      return send(res, data.error ? 500 : 200, data);
    }
    if (req.method === 'GET' && req.url === '/api/cli-status') {
      return send(res, 200, await readCliStatus());
    }
    if (req.method === 'GET' && url.pathname === '/api/templates') {
      return send(res, 200, { templates: listTemplatePreviews() });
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
    if (req.method === 'GET' && url.pathname === '/api/thumbnail') {
      const id = url.searchParams.get('project');
      const version = url.searchParams.get('version') ?? undefined;
      const file = url.searchParams.get('file') ?? undefined;
      const body = await projectThumbnail(id, version, url.searchParams.get('section'), file);
      if (!body) return send(res, 404, { error: '暂无预览图' });
      res.writeHead(200, { 'Content-Type': 'image/jpeg', 'Cache-Control': 'private, no-cache' });
      return res.end(body);
    }
    const task = url.pathname.match(/^\/api\/projects\/([^/]+)\/edit\/task$/);
    if (req.method === 'DELETE' && task) {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从任务面板删除任务' });
      const project = archivedProject(decodeURIComponent(task[1]));
      if (!project) return send(res, 404, { error: '项目归档已移走' });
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
      if (trashing.has(id) || opening.has(id) || projectIsBusy(id)) {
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
  console.log(`剪辑任务面板 http://${host}:${server.address().port}`);
});
