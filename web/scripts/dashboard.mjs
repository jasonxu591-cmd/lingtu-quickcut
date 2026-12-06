import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { join } from 'node:path';
import { requireMediaTools } from './common.mjs';
import { listProjects, openableProject, webRoot } from './project-status.mjs';

const host = '127.0.0.1';
const port = Number(process.env.WORKFLOW_DASHBOARD_PORT ?? 4318);
const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/dashboard.css', ['dashboard.css', 'text/css; charset=utf-8']],
  ['/dashboard.js', ['dashboard.js', 'text/javascript; charset=utf-8']],
]);
const opening = new Set();

function send(res, status, data) {
  res.writeHead(status, { 'Content-Type': 'application/json; charset=utf-8' });
  res.end(JSON.stringify(data));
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
    if (req.method === 'GET' && assets.has(req.url)) {
      const [file, type] = assets.get(req.url);
      const body = await readFile(join(webRoot, 'dashboard', file));
      res.writeHead(200, { 'Content-Type': type });
      return res.end(body);
    }
    if (req.method === 'GET' && req.url === '/api/projects') {
      return send(res, 200, { projects: listProjects() });
    }
    const open = req.url.match(/^\/api\/projects\/([^/]+)\/open(?:\/([^/]+))?$/);
    if (req.method === 'POST' && open) {
      if (req.headers.origin !== origin) return send(res, 403, { error: '请从任务面板打开工程' });
      const path = openableProject(decodeURIComponent(open[1]), open[2] && decodeURIComponent(open[2]));
      if (!path) return send(res, 404, { error: '工程暂未生成或已移走' });
      if (opening.has(path)) return send(res, 409, { error: '工程正在打开' });
      try {
        requireMediaTools();
      } catch (error) {
        return send(res, 503, { error: error.message });
      }
      opening.add(path);
      try {
        await launchProject(path);
        return send(res, 200, {});
      } finally {
        opening.delete(path);
      }
    }
    return send(res, 404, { error: '页面不存在' });
  } catch (error) {
    // Studio command output may include the local sign-in URL.
    if (res.headersSent) return res.destroy();
    return send(res, 500, { error: req.method === 'POST' ? '无法打开 Studio，请重试' : '无法读取项目归档，请检查本机磁盘' });
  }
});

server.listen(port, host, () => console.log(`剪辑任务面板 http://${host}:${server.address().port}`));
