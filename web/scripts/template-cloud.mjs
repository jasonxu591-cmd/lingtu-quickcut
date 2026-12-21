import { createCliKey } from './cli-status.mjs';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import {
  allowed,
  digest,
  limit,
  unpack,
  compareVersions,
  revision,
  splitDownload,
} from './template-package.mjs';
import { readTemplates, templateRoot } from './template-catalog.mjs';

const base = new URL(process.env.QUICKCUT_CREATE_ORIGIN || 'https://create.ailingtu.cn');
if (base.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(base.hostname))
  throw Error('请使用 HTTPS');
export const library = base.origin + '/video-templates';
const endpoint = base.origin + '/api/video-templates';
const workspace = process.env.LINGTU_WORKSPACE_ID;
const fail = (message) => {
  throw new RangeError(message);
};

export function pack(dir) {
  const files = [];
  let size = 0;
  function visit(prefix) {
    for (const item of readdirSync(join(dir, prefix), { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      const path = prefix + item.name;
      if (item.name.startsWith('.') || item.isSymbolicLink()) continue;
      if (item.isDirectory() && (path === 'assets' || prefix.startsWith('assets/'))) {
        visit(path + '/');
      } else if (item.isFile() && allowed(path)) {
        const file = join(dir, path);
        size += statSync(file).size;
        if (size > limit || files.length >= 128) fail('模板包过大');
        const bytes = readFileSync(file);
        if (
          !/\.(jpg|png|gif|webp|jpeg|wav)$/.test(path) &&
          /\/Users\/|\/Volumes\/|\/home\/[^/]+\/|[A-Za-z]:\\Users\\|ltak_[\w-]{43}|-----BEGIN .*PRIVATE KEY-----/.test(
            bytes.toString(),
          )
        )
          fail(path + ' 包含本机路径或凭据，请先移除');
        files.push({ path, base64: bytes.toString('base64') });
      }
    }
  }
  visit('');
  return Buffer.from(JSON.stringify({ format: 'quickcut/1', files }));
}

export function install(pkg, root = templateRoot, catalog = readTemplates(), write = false, previous = null) {
  const { manifest: m, data } = pkg;
  const keys = (t) => [t.id, t.name, ...(t.aliases ?? [])].map((s) => s.normalize().toLowerCase());
  const names = new Set(keys(m));
  const dest = join(root, m.id);
  if (previous) {
    if (previous.dir !== dest || previous.id !== m.id || compareVersions(m.version, previous.version) <= 0)
      fail('更新来源或版本不匹配');
    if (digest(pack(dest)) !== previous.localSha) fail('本地模板有修改，已停止更新，原文件未变');
    for (const file of readdirSync(dest, { recursive: true, withFileTypes: true })) {
      if (file.isDirectory() || file.name === '.DS_Store') continue;
      const path = join(file.parentPath, file.name)
        .slice(dest.length + 1)
        .replaceAll('\\', '/');
      if (!file.isFile() || !allowed(path)) fail('模板目录有额外文件，请先备份并移出后再更新');
    }
  }
  if (
    (!previous && existsSync(dest)) ||
    catalog.some((t) => (!previous || t.dir !== previous.dir) && keys(t).some((k) => names.has(k)))
  )
    fail('已有相同 ID、名称或别名，未覆盖本地模板');
  for (const id of m.dependsOn ?? []) if (!catalog.some((t) => t.id === id)) fail('缺少依赖模板 ' + id);
  for (const [file, bytes] of data) {
    if (!/\.m?js$/.test(file)) continue;
    for (const [, path] of bytes.toString().matchAll(/(?:from\s*|import\s*\(?\s*)['"](\.\.?\/[^'"]+)['"]/g)) {
      if (
        path.startsWith('./')
          ? !data.has(path.slice(2))
          : !/^\.\.\/(?:[\w-]+\.mjs|\.\.\/web\/(?:scripts|assets|node_modules\/openfilm)\/[\w./-]+\.mjs)$/.test(
              path,
            ) ||
            path.slice(10).includes('..') ||
            !existsSync(resolve(dest, path))
      )
        fail('缺少兼容的快剪脚本，请检查模板或升级灵途快剪');
    }
  }
  if (!write) return;
  const temp = mkdtempSync(join(root, '.install-'));
  try {
    for (const [path, bytes] of data) {
      const file = join(temp, path);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, bytes, { flag: 'wx' });
    }
    if (!previous) renameSync(temp, dest);
    else {
      const backups = join(root, '..', '.workflow', 'template-backups');
      mkdirSync(backups, { recursive: true, mode: 0o700 });
      const backup = join(mkdtempSync(join(backups, m.id + '-')), previous.version);
      renameSync(dest, backup);
      try {
        renameSync(temp, dest);
      } catch (error) {
        renameSync(backup, dest);
        throw error;
      }
    }
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

async function remote(mode, headers, body) {
  const res = await fetch(endpoint + '?mode=' + mode, {
    method: body ? 'POST' : 'GET',
    redirect: 'error',
    headers,
    body,
    signal: AbortSignal.timeout(45000),
  });
  if (!res.ok)
    fail(
      {
        401: '请检查 LINGTU_CLI_KEY 或灵途代做授权',
        403: '无权访问该工作区',
        404: '链接已失效或云端尚未开通模板库',
        409: '云端版本已变化，请刷新后重新确认',
        413: '模板包过大',
        429: '操作频繁，请稍后再试',
      }[res.status] || '云端操作失败，请检查服务状态',
    );
  return res;
}
async function read(stream) {
  let size = 0;
  const chunks = [];
  for await (const chunk of stream) {
    size += chunk.length;
    if (size > limit + 100) fail('模板包不能超过 10 MB');
    chunks.push(chunk);
  }
  return Buffer.concat(chunks);
}

const stateDir = join(templateRoot, '..', '.workflow', 'template-updates', digest(base.origin));
const statePath = (id) => join(stateDir, digest(id) + '.json');
function sourceFor(t) {
  if (t.dir !== join(templateRoot, t.id)) return;
  try {
    const record = JSON.parse(readFileSync(statePath(t.id), 'utf8'));
    if (record.version === t.version && /^[a-f0-9]{64}$/.test(record.key)) return record;
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
}
function remember(pkg, key) {
  const { id, version } = pkg.manifest;
  mkdirSync(stateDir, { recursive: true, mode: 0o700 });
  const path = statePath(id);
  writeFileSync(
    path + '.tmp',
    JSON.stringify({ version, key, sha: pkg.sha, localSha: digest(pack(join(templateRoot, id))) }),
    { mode: 0o600 },
  );
  renameSync(path + '.tmp', path);
}
const auth = (key) => ({
  Authorization: 'Bearer ' + key,
  ...(workspace ? { 'X-Organization-Id': workspace } : {}),
});
async function mine(key) {
  if (!key) return [];
  return (await remote('mine', auth(key))).json();
}
async function latest(record) {
  const info = await (await remote('latest', { 'X-Template-Update': record.key })).json();
  if (info.source !== record.sha) fail('更新凭证与原模板不匹配');
  return info.latest;
}
export async function templateUpdates() {
  const catalog = readTemplates(),
    results = [];
  let offline = false;
  const owned = await mine(await createCliKey(base.origin)).catch(() => {
    offline = true;
    return [];
  });
  for (const t of catalog) {
    let record = sourceFor(t);
    // Legacy installations used the manifest id as the folder name.
    if (!record && t.dir === join(templateRoot, t.id)) {
      try {
        const pkg = unpack(pack(t.dir));
        const { key } = await (await remote('recover', { 'X-Template-Digest': pkg.sha })).json();
        if (key) {
          remember(pkg, key);
          record = sourceFor(t);
        }
      } catch {
        offline = true;
      }
    }
    const own = owned.find((row) => row.templateId === t.id);
    const item = { id: t.id, pushed: own?.version };
    if (record) {
      const next = await latest(record).catch(() => {
        offline = true;
      });
      if (next && next.templateId === t.id && compareVersions(next.version, t.version) > 0)
        item.available = next.version;
    }
    if (item.pushed || item.available) results.push(item);
  }
  return { results, offline };
}

export async function transfer(req) {
  const { kind, confirm, id } = req.headers;
  const outbound = kind === 'push' || kind === 'export';
  let key, bytes, source, prior, local, original, previous;
  if (outbound) {
    local = readTemplates().find((t) => t.id === id);
    if (!local) fail('找不到模板');
    original = pack(local.dir);
    if (kind === 'push') {
      key = await createCliKey(base.origin);
      prior = (await mine(key)).find((row) => row.templateId === id);
    }
    bytes = revision(original, prior);
  } else if (kind === 'file') {
    ({ bytes, source } = splitDownload(await read(req)));
  } else if (kind === 'link' || kind === 'upgrade') {
    let res;
    if (kind === 'link') {
      const link = (await read(req)).toString().trim();
      if (!link.startsWith(library + '#') || !/^[a-f0-9]{64}$/.test(link.slice(library.length + 1)))
        fail('请粘贴灵途代做的完整模板分享链接');
      res = await remote('download', { 'X-Template-Share': link.slice(library.length + 1) });
    } else {
      const current = readTemplates().find((t) => t.id === id);
      const record = current && sourceFor(current);
      if (!record) fail('未找到模板更新来源');
      const next = await latest(record);
      if (!next || next.templateId !== id) fail('暂无可用更新');
      previous = { ...current, localSha: record.localSha };
      res = await remote('download&id=' + encodeURIComponent(next.id), { 'X-Template-Update': record.key });
      if (next.sha !== res.headers.get('x-template-sha256')) fail('云端版本发生变化');
    }
    bytes = await read(res.body);
    source = res.headers.get('x-template-update');
    if (digest(bytes) !== res.headers.get('x-template-sha256')) fail('下载校验未通过，未安装模板');
  } else fail('请选择模板包或分享链接');
  let pkg;
  try {
    pkg = unpack(bytes);
  } catch {
    fail('模板包无效，请检查清单、入口、预览图和文件格式');
  }
  const { name, version } = pkg.manifest;
  const unchanged = prior?.sha === pkg.sha;
  if (outbound && confirm && req.headers.base !== (prior?.sha ?? 'first')) fail('云端版本有变化，请重新确认');
  if (confirm && confirm !== pkg.sha) fail('模板内容已变化，请重新确认');
  if (!outbound) {
    const catalog = readTemplates();
    const existing = catalog.find((t) => t.id === pkg.manifest.id);
    const bind =
      source &&
      !previous &&
      existing &&
      existing.dir === join(templateRoot, pkg.manifest.id) &&
      !sourceFor(existing) &&
      digest(pack(existing.dir)) === pkg.sha;
    if (!bind) install(pkg, templateRoot, catalog, !!confirm, previous);
    if (confirm && source) remember(pkg, source);
    else if (confirm && existsSync(statePath(pkg.manifest.id))) rmSync(statePath(pkg.manifest.id));
  } else if (confirm && kind === 'export') return bytes;
  else if (confirm) {
    if (!key) fail('请检查 LINGTU_CLI_KEY 或灵途代做授权后重新推送');
    if (!unchanged) {
      const res = await remote(
        'push',
        {
          ...auth(key),
          'X-Template-Base': prior?.sha ?? 'first',
          'X-Template-Audience': prior && req.headers.audience === 'installed' ? 'installed' : 'private',
        },
        bytes,
      );
      if ((await res.json()).sha !== pkg.sha) fail('请到云端核对推送结果');
    }
    if (local.version !== version) {
      if (digest(pack(local.dir)) !== digest(original)) fail('已推送，本地文件已变化，未改写版本号');
      const path = join(local.dir, 'template.json');
      const temp = path + '.' + process.pid + '.tmp';
      writeFileSync(temp, pkg.data.get('template.json'), { flag: 'wx' });
      renameSync(temp, path);
    }
  }
  return {
    name,
    version,
    base: prior?.sha ?? 'first',
    prior: prior?.version,
    unchanged,
    localVersion: local?.version ?? previous?.version,
    sha: pkg.sha,
    canPush: !!key,
    files: [...pkg.data.keys()],
    workspace: workspace || '账号默认工作区',
  };
}
