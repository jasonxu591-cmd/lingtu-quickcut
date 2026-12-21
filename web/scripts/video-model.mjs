import { createHash } from 'node:crypto';
import { readVideoCatalog } from './cli-status.mjs';

import { names } from './profile.mjs';

export function publicModel({ model, priceTier }) {
  const id = createHash('sha256').update(JSON.stringify([model, priceTier])).digest('hex');
  return { id, tier: priceTier, name: Object.hasOwn(names, model) ? names[model] : '视频模型 ' + id.slice(0, 6) };
}

export function videoOptions(videos) {
  const options = [];
  for (const item of videos) {
    if (!item.model || !item.resolutions?.includes('720P')) continue;
    for (const price of item.prices ?? []) {
      const { resolution, priceTier, pricePerVideo, pricePerSecond } = price;
      if (resolution !== '720P' || !['economy', 'balanced', 'quality'].includes(priceTier)) continue;
      const credits = Number(pricePerVideo ?? pricePerSecond);
      if (!Number.isFinite(credits) || credits <= 0) continue;
      const spec = { model: item.model, priceTier, resolution };
      const info = {
        ...publicModel(spec), credits, unit: pricePerVideo != null ? '条' : '秒',
        min: item.minDuration, max: item.maxDuration,
        inputs: item.inputTypes, ratios: item.ratios,
        reference: Number(price.referencePricePerSecond) || null,
        variable: !!price.durationPrices,
      };
      options.push({ spec, info });
    }
  }
  return options.sort((a, b) => a.info.unit.localeCompare(b.info.unit, 'zh') || a.info.credits - b.info.credits);
}

let cache;
let pending;
export async function availableVideos() {
  if (cache?.expires > Date.now()) return cache.options;
  pending ??= readVideoCatalog().then(videos => {
    if (!Array.isArray(videos)) throw new Error('无法读取视频模型');
    const options = videoOptions(videos);
    if (options.length) cache = { options, expires: Date.now() + 300_000 };
    return options;
  }).finally(() => { pending = undefined; });
  return pending;
}
