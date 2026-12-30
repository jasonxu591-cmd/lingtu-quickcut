import { randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { createCliKey, creationWorkspace } from './cli-status.mjs';

const origin = 'https://create.ailingtu.cn';
const routes = new Map([['economy', 'cost'], ['balanced', 'balanced'], ['quality', 'performance']]);

export function routingTier({ model, priceTier }) {
  const tier = routes.get(priceTier);
  if (tier && model === 'smart-' + tier) return tier;
}

async function client() {
  const [key, workspace] = await Promise.all([createCliKey(origin), creationWorkspace()]);
  if (!key) throw Error('智能路由需要灵途创作授权，请检查 CLI 登录或 LINGTU_CLI_KEY');
  async function request(path, body) {
    const response = await fetch(origin + '/api/agent/creation/' + path, {
      method: body ? 'POST' : 'GET', redirect: 'error', signal: AbortSignal.timeout(body ? 90000 : 12000),
      headers: { Authorization: 'Bearer ' + key, 'X-Organization-Id': workspace, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    const data = await response.json();
    if (!response.ok) {
      if (data.code === 'VIDEO_BUDGET_INSUFFICIENT') throw Error('报价超过算力上限，请重新核价');
      throw Error('灵途创作请求失败（' + response.status + '），请核对授权、规格和素材');
    }
    return data;
  }
  return { request, workspace };
}

async function candidates(request, tiers) {
  const { items } = await request('video-routing/models');
  return Promise.all(tiers.map(async tier => {
    const models = new Set(items.filter(row => row.available && row.tiers.includes(tier)).map(row => row.model));
    const { items: options } = await request('video-routing/options?tier=' + tier);
    return options.filter(row => models.has(row.model) && row.resolutions.includes('720P'));
  }));
}

export async function readRoutes() {
  const { request } = await client();
  const rows = await candidates(request, [...routes.values()]);
  return [...routes].flatMap(([priceTier, tier], i) => rows[i].length
    ? [{ model: 'smart-' + tier, priceTier, resolution: '720P' }] : []);
}

export async function previewRoute(request, spec, fields) {
  const tier = routingTier(spec);
  if (!tier || !fields?.prompt?.trim() || !Number.isSafeInteger(fields.duration) || fields.duration <= 0 ||
      typeof fields.audio !== 'boolean' || (fields.resolution && fields.resolution !== '720P') ||
      ['model', 'routingTier', 'useModelAudio'].some(key => key in fields)) {
    throw Error('请填写提示词、画幅、固定秒数和声音开关，模型和 720P 由任务指定');
  }
  const [options] = await candidates(request, [tier]);
  const images = fields.mediaIds?.length ?? 0;
  const reference = fields.referenceVideoFileIds?.length || fields.referenceAudioFileIds?.length || (images && fields.referenceImages);
  const mode = reference ? 'reference' : images ? 'frames' : 'text';
  const frame = images === 1 ? 'first_frame' : 'first_last_frame';
  const rows = options.filter(row => (!spec.selected || row.model === spec.selected) && row.mode === mode &&
    (mode !== 'frames' || !row.frame_input || row.frame_input === frame) &&
    row.ratios.includes(fields.ratio) && row.duration.values.includes(fields.duration) &&
    (!row.max_prompt_characters || fields.prompt.length <= row.max_prompt_characters));
  if (!rows.length) throw Error('当前档位或已锁定模型不支持这组规格，已暂停');
  const input = { ...fields, resolution: '720P', routingTier: tier, model: spec.selected ?? spec.model };
  const audio = rows.flatMap(row => row.audio_values);
  if (audio.length && !audio.includes(input.audio)) throw Error('该规格不支持所选声音设置');
  if (!spec.selected && !audio.length && input.audio) input.useModelAudio = true;
  const quote = () => request('video-routing/preview', { requestId: randomUUID(), kind: 'video', maxCredits: '0', input: { ...input } });
  if (!spec.selected) {
    const { selected } = await quote();
    if (!rows.some(row => row.model === selected)) throw Error('推荐模型与当前规格不符，已暂停');
    input.model = selected;
    delete input.useModelAudio;
  }
  // Submit only the named model. A second Auto request could pick a different one.
  const { selected, priceCredits } = await quote();
  if (selected !== input.model || selected.startsWith('smart-') || !validPrice(priceCredits)) throw Error('指定模型核价失败，已暂停');
  return { input, priceCredits, requestId: randomUUID() };
}

const validPrice = value => typeof value === 'string' && /^\d{1,12}(\.\d)?$/.test(value) && Number(value) > 0;
const folder = project => join(project, '02-剪辑工程', '.video-routing');

export function routedPreference(project, spec) {
  const tier = routingTier(spec);
  if (!tier) return spec;
  try {
    const pin = JSON.parse(readFileSync(join(folder(project), 'model.json'), 'utf8'));
    if (pin.tier !== tier || !pin.selected || pin.selected.startsWith('smart-')) throw Error('任务模型记录异常');
    return { ...spec, routingTier: tier, selected: pin.selected };
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return { ...spec, routingTier: tier };
  }
}

export async function runRoute(project, spec, command, args, connection) {
  if (!routingTier(spec)) throw Error('当前任务使用手动模型，请沿用原视频流程');
  const { request, workspace } = connection ?? await client();
  const dir = folder(project);
  const [id, limit] = args;
  if (command === 'video-preview' && args.length === 1) {
    const quote = await previewRoute(request, spec, JSON.parse(readFileSync(id, 'utf8')));
    mkdirSync(dir, { recursive: true });
    if (!spec.selected) {
      try {
        writeFileSync(join(dir, 'model.json'), JSON.stringify({ tier: routingTier(spec), selected: quote.input.model }), { flag: 'wx' });
      } catch (error) {
        if (error.code !== 'EEXIST' || routedPreference(project, spec).selected !== quote.input.model) throw error;
      }
    }
    writeFileSync(join(dir, quote.requestId + '.json'), JSON.stringify({ ...quote, workspace }), { flag: 'wx', mode: 0o600 });
    return { requestId: quote.requestId, selected: quote.input.model, priceCredits: quote.priceCredits };
  }
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(id)) throw Error('请提供预估返回的请求编号');
  const saved = JSON.parse(readFileSync(join(dir, id + '.json'), 'utf8'));
  if (saved.workspace !== workspace || saved.requestId !== id) throw Error('工作区或请求编号与预估不一致');
  if (command === 'video-status') return request('tasks/' + id);
  if (command !== 'video-submit' || args.length !== 2 || !validPrice(limit) || !validPrice(saved.priceCredits) ||
      Number(limit) !== Number(saved.priceCredits) || !spec.selected || saved.input.model !== spec.selected ||
      saved.input.routingTier !== routingTier(spec) || saved.input.resolution !== '720P') {
    throw Error('请核对任务模型和已确认的预估算力上限');
  }
  try {
    writeFileSync(join(dir, id + '.submitted'), String(Date.now()), { flag: 'wx' });
  } catch (error) {
    if (error.code === 'EEXIST') throw Error('已尝试提交，请用 video-status 查询原请求');
    throw error;
  }
  try {
    return await request('tasks', { kind: 'video', requestId: id, maxCredits: limit, input: saved.input });
  } catch (error) {
    throw Error(error.message + '。已停止，请用 video-status 核对原请求和扣费状态，勿重复提交');
  }
}
