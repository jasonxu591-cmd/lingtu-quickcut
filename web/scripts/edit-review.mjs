import { mkdirSync, mkdtempSync, existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { cli, root } from './common.mjs';

const lib = new URL('./plugins/film/lib/', import.meta.resolve('openfilm/package.json'));
const { readFilmFile, clipSpan, kindOf } = await import(new URL('film-doc.mjs', lib));

// Keep preview checks read-only. A page may contain its own continuous animation.
export function inspectTimeline(folder) {
  const { doc } = readFilmFile(readFileSync(join(folder, 'film.html'), 'utf8'));
  if (!doc) throw new Error('OpenFilm 无法解析时间线，请检查 film.html');
  const clips = doc.tracks.filter(t => !t.hidden).flatMap(t => t.clips).filter(c => !c.disabled);
  const pictures = clips.filter(c => ['page', 'video', 'still'].includes(kindOf(c)));
  const sounds = clips.filter(c => kindOf(c) === 'sound');
  const notes = [];
  if (pictures.length === 1 && kindOf(pictures[0]) === 'page') {
    notes.push('画面集中在单页。需要独立调镜头时按镜头拆分，连续动画可保留。');
  }
  const audible = doc.tracks.filter(t => !t.hidden && !t.muted).flatMap(t => t.clips)
    .filter(c => ['sound', 'video'].includes(kindOf(c)) && !c.disabled && c.volume !== 0 && c.time?.length === 2)
    .sort((a,b) => (a.at ?? 0) - (b.at ?? 0));
  const overlaps = audible.some((c, i) => i > 0 &&
    (audible[i-1].at ?? 0) + clipSpan(audible[i-1]).length > (c.at ?? 0) + 0.001);
  if (overlaps) notes.push('试听音轨交叠处，检查对白、音乐与音效的相对音量。');
  if (!pictures.length) notes.push('未识别到可见画面，请检查隐藏轨。');
  const cuts = [...new Set(pictures.map(c => c.at ?? 0))].sort((a,b) => a-b);
  // Only report uncovered intervals when all visible spans are known.
  if (pictures.length && pictures.every(c => c.time?.length === 2)) {
    let end = 0;
    for (const c of [...pictures].sort((a,b) => (a.at ?? 0)-(b.at ?? 0))) {
      const at = c.at ?? 0;
      if (at - end > 0.001) notes.push(`画面空档 ${end.toFixed(3)}–${at.toFixed(3)} 秒，确认是否留白。`);
      end = Math.max(end, at + clipSpan(c).length);
    }
  }
  return { pictures: pictures.length, audioClips: sounds.length, cuts, notes };
}

const EXTERNAL_SRC = /^(?:https?:|data:|blob:)/i;

function localSrcPath(src) {
  if (typeof src !== 'string') return null;
  const clean = src.split('#')[0].split('?')[0].trim();
  if (!clean || EXTERNAL_SRC.test(clean)) return null;
  return clean;
}

export function findMissingMedia(folder) {
  const { doc } = readFilmFile(readFileSync(join(folder, 'film.html'), 'utf8'));
  if (!doc) throw new Error('OpenFilm 无法解析时间线，请检查 film.html');
  const clips = doc.tracks.filter(t => !t.hidden).flatMap(t => t.clips).filter(c => !c.disabled);
  const missing = [];
  const seen = new Set();
  for (const clip of clips) {
    const rel = localSrcPath(clip.src);
    if (!rel || seen.has(rel)) continue;
    seen.add(rel);
    if (!existsSync(resolve(folder, rel))) missing.push(rel);
  }
  return missing;
}

export function cleanStaleMediaIndex(folder) {
  const mediaFile = join(folder, '.openfilm', 'media.json');
  if (!existsSync(mediaFile)) return 0;
  try {
    const data = JSON.parse(readFileSync(mediaFile, 'utf8'));
    if (!data?.files || typeof data.files !== 'object') return 0;
    const html = existsSync(join(folder, 'film.html')) ? readFileSync(join(folder, 'film.html'), 'utf8') : '';
    let removed = 0;
    for (const [rel, meta] of Object.entries(data.files)) {
      if (meta?.gone && !existsSync(resolve(folder, rel)) && !html.includes(rel)) {
        delete data.files[rel];
        removed += 1;
      }
    }
    if (removed > 0) writeFileSync(mediaFile, JSON.stringify(data, null, 1) + '\n', 'utf8');
    return removed;
  } catch {
    return 0;
  }
}

export function reviewProject(folder, { strict = false } = {}) {
  cleanStaleMediaIndex(folder);
  const missingMedia = findMissingMedia(folder);
  if (missingMedia.length) {
    const message = `工程 film.html 引用了不存在的本地文件：${missingMedia.join('、')}（可能是打开中的 Studio 预览页把旧轨道自动合回了，请关闭旧预览页、清理 .openfilm/history 后重新写入 film.html）`;
    if (strict) throw new Error(message);
    console.error(message);
  }
  try {
    const report = inspectTimeline(folder);
    const { pictures, audioClips, cuts, notes } = report;
    console.error(`剪辑复核 · ${pictures} 个画面片段，${audioClips} 个独立声音片段。核对字幕、遮挡和动作连续性。`);
    if (cuts.length) console.error('画面入点（秒）', cuts.slice(0,8).join(' '), cuts.length > 8 ? '…' : '');
    for (const note of notes.slice(0,6)) console.error(note);
    return { ...report, missingMedia };
  } catch (error) {
    if (strict) throw error;
    console.warn('时间线检查未完成', error.message);
    return null;
  }
}

export async function preflight(folder) {
  const missingMedia = findMissingMedia(folder);
  if (missingMedia.length) throw new Error('缺失本地媒体文件：' + missingMedia.join('、'));
  const { runFilmCommand } = await import(new URL('film-command.mjs', lib));
  const result = await runFilmCommand('look', [], { check:true, noStudio:true }, { cwd:folder });
  if (!result.ok) throw new Error('工程检查失败：' + result.lines.join('\n'));
  const report = inspectTimeline(folder);
  if (!report.pictures) throw new Error('工程没有启用的画面片段');
  return { ...report, missingMedia, checks:result.lines };
}

function measureAudio(file) {
  const result = spawnSync('ffmpeg', ['-hide_banner','-nostats','-nostdin','-i',file,
    '-map','0:a:0','-af','loudnorm=print_format=json','-f','null','-'], { encoding:'utf8' });
  if (result.status !== 0) throw new Error('响度测量失败');
  const data = JSON.parse(result.stderr.slice(result.stderr.lastIndexOf('{'), result.stderr.lastIndexOf('}') + 1));
  if (!data.input_i || !data.input_tp) throw new Error('缺少响度数据');
  return { integratedLUFS: data.input_i, truePeakDBTP: data.input_tp };
}

// Advisory only. Full decode and duration checks in verifyVideo remain mandatory.
export async function reviewFilm(file, fps, options) {
  const report = { checkedAt: new Date().toISOString(), findings: null, audio: null, warnings: [] };
  try {
    const [n, d = 1] = fps.split('/').map(Number);
    if (!Number.isFinite(n/d) || n/d <= 0) throw new Error('无效帧率');
    const { watch } = await import(new URL('watch.mjs', lib));
    let preview;
    if (options) {
      const { reviewFrames } = await import(new URL('samples.mjs', lib));
      const { folder, duration } = options;
      const cache = join(folder,'.openfilm','cache','quickcut-review');
      mkdirSync(cache,{recursive:true});
      const dir = mkdtempSync(join(cache,'frames-'));
      const frames = reviewFrames(0, Math.max(1, Math.round(duration*n/d)), n/d, inspectTimeline(folder).cuts);
      preview = { dir, frames, thumbnail:'scale=480:480:force_original_aspect_ratio=decrease' };
    }
    report.findings = await watch(resolve(file), { fps:n/d, preview, onFrames(checked, decoded) {
      report.checkedFrames = checked;
      report.decodedFrames = decoded;
    } });
    if (preview) {
      report.samples = preview.frames.map((frame,i) => ({ seconds:+(frame*d/n).toFixed(3), file:join(preview.dir,i+'.png') }))
        .filter(sample => existsSync(sample.file));
      if (report.samples.length !== preview.frames.length) report.warnings.push('部分抽帧缺失，请复核成片。');
    }
  } catch {
    report.warnings.push('逐帧检查未完成，请人工复看。');
  }
  try {
    report.audio = measureAudio(file);
  } catch {
    report.warnings.push('响度测量未完成，请人工听音。');
  }
  return report;
}

export function reviewSummary(report) {
  const kinds = { jump:'跳帧', flash:'闪白', dark:'黑场', still:'静止' };
  const points = report.findings?.slice(0,4).map(f => `${f.from}秒${kinds[f.kind] ?? f.kind}`);
  return [
    points && `逐帧检查发现 ${report.findings.length} 处疑点${points.length ? '，请复核 ' + points.join('、') : ''}。`,
    report.audio && `综合响度 ${report.audio.integratedLUFS} LUFS，真峰值 ${report.audio.truePeakDBTP} dBTP。`,
    ...report.warnings,
  ].filter(Boolean).join('');
}

export function saveReview(folder, report) {
  writeFileSync(join(folder, 'film-review.json'), JSON.stringify(report, null, 2) + '\n');
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(async () => {
  if (!process.argv[2]) throw new Error('请指定剪辑工程目录');
  const folder = resolve(root, process.argv[2]);
  if (!existsSync(join(folder,'film.html'))) throw new Error('工程缺少 film.html');
  cleanStaleMediaIndex(folder);
  console.log(JSON.stringify(await preflight(folder), null, 2));
});
