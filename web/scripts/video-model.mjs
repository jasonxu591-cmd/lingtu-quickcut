import { readRoutes, routingTier } from './video-routing.mjs';
import { createHash } from 'node:crypto';
import { readImageCatalog, readVideoCatalog } from './cli-status.mjs';

import { modelName, isDefaultImageModel } from './profile.mjs';

function videoIdentity({ model, priceTier }) {
  const id = createHash('sha256').update(JSON.stringify([model, priceTier])).digest('hex');
  return { id, tier: priceTier };
}

// Preferences store only the generation parameters. Resolve names from this response's catalog.
export function publicModel(spec, catalog = []) {
  const identity = videoIdentity(spec);
  if (routingTier(spec)) return { ...identity, name: '智能路由 · Auto', auto: true };
  const match = catalog.find(({ info }) => info.id === identity.id);
  return { ...identity, name: match?.info.name ?? '已不可用' };
}

function displayName(item) {
  if (typeof item.displayName !== 'string') return;
  const name = item.displayName.trim();
  if (name && name !== item.model) return name;
}

export function videoOptions(videos) {
  const options = [];
  for (const item of videos) {
    const name = displayName(item);
    if (!name || !item.model || !item.resolutions?.includes('720P')) continue;
    for (const price of item.prices ?? []) {
      const { resolution, priceTier, pricePerVideo, pricePerSecond } = price;
      if (resolution !== '720P' || !['economy', 'balanced', 'quality'].includes(priceTier)) continue;
      const credits = Number(pricePerVideo ?? pricePerSecond);
      if (!Number.isFinite(credits) || credits <= 0) continue;
      const spec = { model: item.model, priceTier, resolution };
      const info = {
        ...videoIdentity(spec), name, credits, unit: pricePerVideo != null ? '条' : '秒',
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

export function publicImage({ model, quality, resolution }) {
  const id = createHash('sha256').update(JSON.stringify([model, quality, resolution.toLowerCase()])).digest('hex');
  return { id, quality, name: modelName(model) ?? '图片模型 ' + id.slice(0, 6) };
}

// The same quality can have different prices and tiers across aspect ratios.
export function imageOptions(images) {
  const options = new Map();
  for (const { model, priced_combinations: prices } of images) {
    if (!model) continue;
    for (const { resolution, quality, size, priceCreditsPerImage } of prices ?? []) {
      const credits = Number(priceCreditsPerImage);
      if (resolution?.toLowerCase() !== '1k' || !quality || !size || !Number.isFinite(credits) || credits <= 0) continue;
      const spec = { model, quality, resolution };
      const key = JSON.stringify([model, quality]);
      if (!options.has(key)) {
        options.set(key, { spec, info: { ...publicImage(spec), credits, maxCredits: credits, unit: '张', ratios: [] } });
      }
      const { info } = options.get(key);
      info.credits = Math.min(info.credits, credits);
      info.maxCredits = Math.max(info.maxCredits, credits);
      if (!info.ratios.includes(size)) info.ratios.push(size);
    }
  }
  return [...options.values()].sort((a, b) => a.info.credits - b.info.credits);
}

export function defaultImage(options) {
  return options.find(({ spec }) => spec.quality === 'auto' && isDefaultImageModel(spec.model));
}

function cachedCatalog(read, parse, cacheable = options => options.length > 0) {
  let cache;
  let pending;
  return async () => {
    if (cache?.expires > Date.now()) return cache.options;
    pending ??= read().then(items => {
      if (!Array.isArray(items)) throw new Error('无法读取模型目录');
      const options = parse(items);
      if (cacheable(options)) cache = { options, expires: Date.now() + 300_000 };
      return options;
    }).finally(() => { pending = undefined; });
    return pending;
  };
}

const availableVideos = cachedCatalog(readVideoCatalog, videos => {
  const missingNames = videos.some(item => item.resolutions?.includes('720P') && !displayName(item));
  return { options: videoOptions(videos), missingNames };
}, result => result.options.length > 0 && !result.missingNames);
export const availableImages = cachedCatalog(readImageCatalog, imageOptions);

const availableRoutes = cachedCatalog(readRoutes, specs => specs.map(spec => ({ spec, info: publicModel(spec) })));

export async function videoCatalog() {
  const [manual, auto] = await Promise.all([availableVideos().catch(() => null), availableRoutes().catch(() => null)]);
  if (!manual && !auto) throw Error('无法读取视频模型');
  return { options: [...(auto ?? []), ...(manual?.options ?? [])], autoUnavailable: !auto, manualUnavailable: !manual || manual.missingNames };
}
