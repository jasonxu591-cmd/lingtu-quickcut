import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import test from 'node:test';
import { quickcutStudio } from './quickcut-studio.mjs';

const pkg = new URL(import.meta.resolve('openfilm/package.json'));
const { version } = JSON.parse(readFileSync(pkg, 'utf8'));
const studio = { version, origin: 'http://localhost' };

test('switch from stock Studio of the same version to the local installation once', async () => {
  const local = { ...studio };
  const start = async (_, options) => options?.fresh ? local : studio;
  assert.equal(await quickcutStudio(start, async () => new Response('<title>OpenFilm Studio</title>')), local);
  const html = readFileSync(new URL('./studio/ui/dist/index.html', pkg), 'utf8');
  assert.match(html, /<title>灵途快剪<\/title>/);
  assert.equal(await quickcutStudio(start, async () => new Response(html)), studio);
});

test('leave desktop, other versions and unreachable instances running', async () => {
  for (const current of [studio, { ...studio, app: true }, { ...studio, version: '99.0.0' }]) {
    const result = await quickcutStudio(async (_, options) => {
      assert.equal(options, undefined);
      return current;
    }, async () => {
      if (current === studio) throw new Error('timeout');
      return new Response('stock');
    });
    assert.equal(result, current);
  }
});
