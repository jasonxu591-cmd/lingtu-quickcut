// QuickCut v1 wire contract. Keep identical in both applications.
import { createHash } from 'node:crypto';

export const limit = 10 * 1024 * 1024;
export const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
export function allowed(path) {
  if (
    typeof path !== 'string' ||
    path.length > 180 ||
    path
      .split('/')
      .some(
        (p) =>
          !/^[\p{L}\p{M}\d_-][\p{L}\p{M}\d_ .-]*$/u.test(p) ||
          /[. ]$|^(con|prn|aux|nul|com\d|lpt\d)\./i.test(p),
      )
  )
    return false;
  return (
    (/^(template\.json|README\.md|preview\.html|(?:preview|thumbnail)\.jpg|narration\.json|legacy\.md|脚本与配音复刻\.md|[\w-]+\.(?:m?js|css|py))$/.test(
      path,
    ) &&
      path !== 'test.mjs') ||
    /^assets\/.+\.(?:jpg|jpeg|png|webp|gif|wav|css|html|txt|md)$/.test(path)
  );
}

export function unpack(bytes) {
  if (bytes.length > limit) throw Error('模板包不能超过 10 MB');
  const { format, files } = JSON.parse(bytes.toString('utf8'));
  if (format !== 'quickcut/1' || !Array.isArray(files) || files.length > 128) throw Error('模板包格式不支持');
  const data = new Map(),
    names = new Set();
  for (const { path, base64 } of files) {
    if (typeof base64 !== 'string' || !allowed(path) || names.has(path.normalize().toLowerCase()))
      throw Error('模板文件名不合法或重复');
    names.add(path.normalize().toLowerCase());
    const buffer = Buffer.from(base64, 'base64');
    if (buffer.toString('base64') !== base64) throw Error('文件编码无效');
    data.set(path, buffer);
  }
  const m = JSON.parse(data.get('template.json').toString());
  const label = (s) => typeof s === 'string' && s.trim() && s.length <= 100 && !/[\p{Cc}\p{Cf}]/u.test(s);
  const ids = (a) => Array.isArray(a) && a.length <= 40 && a.every(label);
  if (
    !label(m.id) ||
    !/^[a-z0-9][a-z0-9_-]{0,79}$/.test(m.id) ||
    !label(m.name) ||
    !label(m.version) ||
    !/^\d+\.\d+\.\d+$/.test(m.version) ||
    !ids(m.aliases ?? []) ||
    !ids(m.dependsOn ?? []) ||
    typeof m.description !== 'string' ||
    m.description.length > 2000 ||
    m.entry !== 'apply.mjs' ||
    !data.get(m.entry)?.length ||
    !data.has('README.md') ||
    !data.get('preview.html')?.length ||
    data.get('preview.html').length > 512 * 1024
  )
    throw Error('模板清单、预览或入口不完整');
  const cover = data.get('thumbnail.jpg') ?? data.get('preview.jpg');
  if (!cover || cover[0] !== 255 || cover[1] !== 216) throw Error('需要 JPG 预览封面');
  return { manifest: m, data, cover, sha: digest(bytes) };
}

// Compare decimal components without lexicographic ordering or integer rounding.
export function compareVersions(a, b) {
  const right = b.split('.');
  for (const [index, part] of a.split('.').entries()) {
    const delta = BigInt(part) - BigInt(right[index]);
    if (delta) return delta > 0 ? 1 : -1;
  }
  return 0;
}

export function atVersion(bytes, version) {
  const raw = JSON.parse(bytes.toString());
  const entry = raw.files.find((file) => file.path === 'template.json');
  const text = Buffer.from(entry.base64, 'base64').toString();
  const old = JSON.parse(text);
  if (old.version === version) return bytes;
  const updated = text.replace(/("version"\s*:\s*")[\d.]+"/, (_, prefix) => prefix + version + '"');
  if (JSON.stringify(JSON.parse(updated)) !== JSON.stringify({ ...old, version }))
    throw Error('模板版本字段无效');
  entry.base64 = Buffer.from(updated).toString('base64');
  return Buffer.from(JSON.stringify(raw));
}

export function revision(bytes, latest) {
  const pkg = unpack(bytes);
  if (!latest) return bytes;
  const same = atVersion(bytes, latest.version);
  if (digest(same) === latest.sha) return same;
  if (compareVersions(pkg.manifest.version, latest.version) > 0) return bytes;
  const [major, minor, patch] = latest.version.split('.');
  return atVersion(bytes, [major, minor, BigInt(patch) + 1n].join('.'));
}

// Web downloads carry a receipt outside the signed-off file list. Never republish it.
export function splitDownload(bytes) {
  const suffix = bytes
    .subarray(-100)
    .toString('ascii')
    .match(/,"quickcutSource":"([a-f0-9]{64})"}$/);
  if (!suffix) return { bytes, source: null };
  return {
    bytes: Buffer.concat([bytes.subarray(0, -suffix[0].length), Buffer.from('}')]),
    source: suffix[1],
  };
}
