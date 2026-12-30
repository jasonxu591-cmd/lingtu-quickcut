import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { previewRoute, routedPreference, runRoute } from './video-routing.mjs';

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoOptions, publicModel, imageOptions, publicImage, defaultImage } from './video-model.mjs';

const item = {
  model: 'test-private-route',
  displayName: '示例视频 惠享版',
  resolutions: ['720P', '1080P'],
  prices: [
    { resolution: '1080P', priceTier: 'quality', pricePerSecond: '99' },
    { resolution: '720P', priceTier: 'economy', pricePerSecond: '8.1', referencePricePerSecond: '5' },
    { resolution: '720P', priceTier: 'balanced', pricePerVideo: '70' },
  ],
};

test('only priced 720P specifications are selectable', () => {
  const options = videoOptions([item, { ...item, resolutions: ['1080P'] },
    { ...item, prices: [{ resolution: '720P', priceTier: 'quality' }] }]);
  assert.equal(options.length, 2);
  const second = options.find(option => option.info.unit === '秒');
  const video = options.find(option => option.info.unit === '条');
  assert.equal(second.info.credits, 8.1);
  assert.equal(second.info.reference, 5);
  assert.equal(video.info.credits, 70);
  assert.notEqual(second.info.id, video.info.id);
  assert.equal(publicModel(second.spec, options).id, second.info.id);
  assert.ok(!JSON.stringify(second.info).includes(item.model));
});

test('video names come exclusively from the catalog and never enter saved generation parameters', () => {
  const options = videoOptions([item]);
  const renamed = videoOptions([{ ...item, displayName: '新版视频' }]);
  for (const { spec, info } of options) {
    assert.equal(info.name, item.displayName);
    assert.equal(publicModel(spec, options).name, item.displayName);
    assert.equal(publicModel(spec, renamed).name, '新版视频');
    assert.equal(publicModel(spec, []).name, '已不可用');
    assert.deepEqual(Object.keys(spec).sort(), ['model', 'priceTier', 'resolution']);
    assert.equal(spec.model, item.model);
  }
  for (const displayName of [undefined, null, '  ', 5, item.model]) {
    assert.deepEqual(videoOptions([{ ...item, displayName }]), []);
  }
});

test('1K image choices preserve quality and combine prices across ratios without exposing routes', () => {
  const price = { resolution: '1K', quality: 'auto', size: '3:4', priceCreditsPerImage: '8' };
  const options = imageOptions([{ model: item.model, priced_combinations: [
    price, { ...price, resolution: '1k', size: '4:3', priceCreditsPerImage: '12' },
    { ...price, quality: 'high' }, { ...price, resolution: '2K' },
    { ...price, quality: 'low', priceCreditsPerImage: '0' },
  ] }]);
  assert.equal(options.length, 2);
  const [auto, high] = options;
  assert.equal(auto.info.credits, 8);
  assert.equal(auto.info.maxCredits, 12);
  assert.deepEqual(auto.info.ratios, ['3:4', '4:3']);
  assert.equal(auto.spec.resolution, '1K');
  assert.equal(auto.info.id, publicImage({ ...auto.spec, resolution: '1k' }).id);
  assert.notEqual(auto.info.id, high.info.id);
  assert.ok(!JSON.stringify(auto.info).includes(item.model));
  assert.equal(defaultImage(options), undefined);
});

const auto = { model: 'smart-cost', priceTier: 'economy', resolution: '720P' };
const fields = { prompt: '海浪', ratio: '9:16', duration: 5, audio: true };

function service() {
  const calls = [];
  const request = async (path, body) => {
    calls.push({ path, body });
    if (path === 'video-routing/models') return { items: [{ model: 'alpha', available: true, tiers: ['cost'] }] };
    if (path === 'video-routing/options?tier=cost') return { items: [
      { model: 'alpha', mode: 'text', resolutions: ['720P'], ratios: ['9:16'], duration: { values: [5] }, audio_values: [] },
      { model: 'alpha', mode: 'text', resolutions: ['1080P'], ratios: ['9:16'], duration: { values: [8] }, audio_values: [true] },
    ] };
    if (path === 'video-routing/preview') return { selected: 'alpha', priceCredits: '12.5' };
    if (path === 'tasks') return { id: body.requestId };
    if (path.startsWith('tasks/')) return { state: 'completed' };
    throw Error(path);
  };
  return { calls, request, workspace: 'example' };
}

test('Auto matches one complete specification, then quotes and submits only the pinned model', async t => {
  const dir = mkdtempSync(join(tmpdir(), 'quickcut-route-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const path = join(dir, 'input.json');
  writeFileSync(path, JSON.stringify(fields));
  const api = service();
  assert.equal(publicModel(auto).auto, true);
  assert.equal(publicModel(item, []).auto, undefined);
  await assert.rejects(previewRoute(api.request, auto, { ...fields, duration: 8 }), /不支持/);
  assert.ok(!api.calls.some(c => c.body));
  const { requestId } = await runRoute(dir, auto, 'video-preview', [path], api);
  const [first, pinned] = api.calls.filter(c => c.body);
  assert.equal(first.body.input.model, 'smart-cost');
  assert.equal(first.body.input.useModelAudio, true);
  assert.equal(pinned.body.input.model, 'alpha');
  assert.equal(pinned.body.input.useModelAudio, undefined);
  assert.equal(pinned.body.maxCredits, '0');
  const spec = routedPreference(dir, auto);
  assert.equal(spec.selected, 'alpha');
  await previewRoute(api.request, spec, fields);
  assert.equal(api.calls.filter(c => c.body?.input.model === 'smart-cost').length, 1);
  const submit = (limit, client = api) => runRoute(dir, spec, 'video-submit', [requestId, limit], client);
  await assert.rejects(submit('12.4'), /上限/);
  await assert.rejects(submit('12.5', { ...api, workspace: 'other' }), /工作区/);
  await submit('12.5');
  assert.deepEqual(api.calls.at(-1).body.input, pinned.body.input);
  await assert.rejects(submit('12.5'), /原请求/);
  assert.equal((await runRoute(dir, spec, 'video-status', [requestId], api)).state, 'completed');
  assert.equal(api.calls.filter(c => c.path === 'tasks').length, 1);
});

test('unavailable pinned model stops without asking Auto for a replacement', async () => {
  const api = service();
  await assert.rejects(previewRoute(api.request, { ...auto, selected: 'removed' }, fields), /已暂停/);
  assert.ok(!api.calls.some(c => c.body));
});
