import { existsSync, readFileSync, writeFileSync } from 'node:fs';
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

export function reviewProject(folder) {
  try {
    const report = inspectTimeline(folder);
    const { pictures, audioClips, cuts, notes } = report;
    console.log(`剪辑复核 · ${pictures} 个画面片段，${audioClips} 个独立声音片段。核对字幕、遮挡和动作连续性。`);
    if (cuts.length) console.log('画面入点（秒）', cuts.slice(0,8).join(' '), cuts.length > 8 ? '…' : '');
    for (const note of notes.slice(0,6)) console.log(note);
    return report;
  } catch (error) {
    console.warn('时间线检查未完成', error.message);
    return null;
  }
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
export async function reviewFilm(file, fps) {
  const report = { checkedAt: new Date().toISOString(), findings: null, audio: null, warnings: [] };
  try {
    const [n, d = 1] = fps.split('/').map(Number);
    if (!Number.isFinite(n/d) || n/d <= 0) throw new Error('无效帧率');
    const { watch } = await import(new URL('watch.mjs', lib));
    report.findings = await watch(file, { fps:n/d });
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

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(() => {
  if (!process.argv[2]) throw new Error('请指定剪辑工程目录');
  const folder = resolve(root, process.argv[2]);
  if (!existsSync(join(folder,'film.html'))) throw new Error('工程缺少 film.html');
  console.log(JSON.stringify(inspectTimeline(folder), null, 2));
});
