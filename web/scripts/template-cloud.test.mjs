import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, symlinkSync, writeFileSync, rmSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pack, install } from './template-cloud.mjs';
import { unpack } from './template-package.mjs';

function fixture(t) {
  const dir = mkdtempSync(join(tmpdir(), 'quickcut-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const files = {
    'template.json': JSON.stringify({
      id: 'test',
      version: '1.0.0',
      name: '示例',
      aliases: ['样片'],
      entry: 'apply.mjs',
      description: '',
    }),
    'apply.mjs': 'throw Error("do not execute")',
    'preview.html': '<p>preview</p>',
    'README.md': 'example',
    'thumbnail.jpg': Buffer.from([255, 216, 255, 217]),
  };
  for (const [path, body] of Object.entries(files)) writeFileSync(join(dir, path), body);
  return dir;
}
test('package excludes project data and links, installs without executing code or overwriting', (t) => {
  const dir = fixture(t);
  mkdirSync(join(dir, '本地参考素材'));
  writeFileSync(join(dir, '本地参考素材', 'private.jpg'), 'private');
  writeFileSync(join(dir, '.env'), 'secret');
  symlinkSync(join(dir, '.env'), join(dir, 'secret.js'));
  const pkg = unpack(pack(dir));
  assert.equal(pkg.data.size, 5);
  assert.throws(() => install(pkg, dir, [{ id: 'other', name: '样片' }], true), /别名/);
  install(pkg, dir, [], true);
  assert.equal(unpack(pack(join(dir, 'test'))).sha, pkg.sha);
  assert.throws(() => install(pkg, dir, [], true), /未覆盖/);
});
test('rejects escaped, duplicate, missing and incompatible entries', (t) => {
  const dir = fixture(t);
  const raw = JSON.parse(pack(dir));
  for (const path of ['assets/../../x.jpg', 'assets/..\\escape.jpg', 'apply.mjs', '../../x.js']) {
    assert.throws(() =>
      unpack(Buffer.from(JSON.stringify({ ...raw, files: [...raw.files, { path, base64: 'YQ==' }] }))),
    );
  }
  writeFileSync(join(dir, 'apply.mjs'), "import '../missing.mjs'");
  assert.throws(() => install(unpack(pack(dir)), dir, [], true), /缺少/);
  assert.equal(existsSync(join(dir, 'test')), false);
  writeFileSync(join(dir, 'README.md'), ['', 'Users', 'example', 'file'].join('/'));
  assert.throws(() => pack(dir), /本机路径/);
});

test('revision compares numeric versions, keeps an existing release and increments changed packages', async (t) => {
  const { revision, compareVersions, splitDownload } = await import('./template-package.mjs');
  const dir = fixture(t);
  const bytes = pack(dir);
  const latest = { version: '1.0.0', sha: unpack(bytes).sha };
  assert.deepEqual(revision(bytes, latest), bytes);
  writeFileSync(join(dir, 'README.md'), 'edited');
  const next = revision(pack(dir), { ...latest, version: '1.0.9' });
  assert.equal(unpack(next).manifest.version, '1.0.10');
  assert.equal(compareVersions('1.0.10', '1.0.9'), 1);
  assert.deepEqual(revision(pack(dir), { version: '1.0.10', sha: unpack(next).sha }), next);
  const receipt = 'a'.repeat(64);
  const download = Buffer.from(bytes.toString().slice(0, -1) + ',"quickcutSource":"' + receipt + '"}');
  assert.deepEqual(splitDownload(download), { bytes, source: receipt });
});

test('upgrade preserves old files, refuses local edits, extra files, and downgrades', async (t) => {
  const { revision } = await import('./template-package.mjs');
  const dir = fixture(t);
  const root = join(dir, 'templates');
  mkdirSync(root);
  const pkg = unpack(pack(dir));
  install(pkg, root, [], true);
  const target = join(root, 'test');
  const previous = { ...pkg.manifest, localSha: pkg.sha, dir: target };
  writeFileSync(join(dir, 'README.md'), 'new');
  const next = unpack(revision(pack(dir), { version: '1.0.0', sha: pkg.sha }));
  const apply = () => install(next, root, [previous], true, previous);
  assert.throws(() => install(pkg, root, [previous], true, previous), /版本不匹配/);
  writeFileSync(join(target, 'README.md'), 'mine');
  assert.throws(apply, /本地模板有修改/);
  writeFileSync(join(target, 'README.md'), 'example');
  writeFileSync(join(target, '.local'), 'secret');
  assert.throws(apply, /额外文件/);
  rmSync(join(target, '.local'));
  apply();
  assert.equal(unpack(pack(target)).sha, next.sha);
  assert.ok(existsSync(join(dir, '.workflow', 'template-backups')));
});
