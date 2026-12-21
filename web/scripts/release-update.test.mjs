import test from 'node:test';
import assert from 'node:assert/strict';
import { createUpdateCheck } from './release-update.mjs';

const pkg = { quickcutChannel: 'lingtu', version: '0.9.0' };
const url = 'https://github.com/jasonxu591-cmd/lingtu-quickcut/releases/tag/V0.10';

test('only Lingtu public builds contact GitHub', async () => {
  let calls = 0;
  for (const quickcutChannel of ['development', 'linktimes', undefined]) {
    assert.equal(await createUpdateCheck({ ...pkg, quickcutChannel }, () => calls++)(), null);
  }
  assert.equal(calls, 0);
});

test('numeric comparison, plain release notes and shared six-hour cache', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: 10 });
  let calls = 0;
  const check = createUpdateCheck(pkg, async () => {
    calls++;
    return Response.json({ tag_name: 'V0.10', body: '## 这次更新\n\n- **剪辑**\n- 管理\n## 安装\n- 忽略' });
  });
  const [first, second] = await Promise.all([check(), check()]);
  assert.deepEqual(first, { current: 'V0.9', tag: 'V0.10', notes: ['剪辑', '管理'], url });
  assert.deepEqual(first, second);
  t.mock.timers.tick(21600000 - 1);
  await check();
  assert.equal(calls, 1);
  t.mock.timers.tick(1);
  await check();
  assert.equal(calls, 2);
});

test('hide equal, older, malformed and non-final releases', async () => {
  for (const data of [{ draft: true }, { prerelease: true }, ...['V0.9', 'V0.8.9', 'V0.10-beta', 'V1.0\ncommand'].map(tag_name => ({ tag_name }))]) {
    assert.equal(await createUpdateCheck(pkg, async () => Response.json({ tag_name: 'V1.0', ...data }))(), null);
  }
});

test('rate limit fallback accepts only the official release URL, offline stays silent', async () => {
  for (const location of [url, url.replace('github.com', 'example.com'), url + '?extra']) {
    const update = await createUpdateCheck(pkg, async (_, options) => options.method === 'HEAD'
      ? Response.redirect(location) : new Response('', { status: 403 }), async () => null)();
    assert.deepEqual(update, location === url ? { current: 'V0.9', tag: 'V0.10', notes: [], url } : null);
  }
  assert.equal(await createUpdateCheck(pkg, async () => { throw Error('offline'); }, async () => null)(), null);
});

test('optional GitHub CLI recovers release notes after anonymous rate limit', async () => {
  const check = createUpdateCheck(pkg, async () => new Response('', { status: 403 }),
    async () => ({ tag_name: 'V0.10', body: '- 新功能' }));
  assert.deepEqual((await check()).notes, ['新功能']);
});
