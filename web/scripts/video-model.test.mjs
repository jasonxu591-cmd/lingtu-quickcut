import { test } from 'node:test';
import assert from 'node:assert/strict';
import { videoOptions, publicModel } from './video-model.mjs';

const item = {
  model: 'test-private-route',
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
  assert.equal(publicModel(second.spec).id, second.info.id);
  assert.ok(!JSON.stringify(second.info).includes(item.model));
});
