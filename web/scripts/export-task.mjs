import { preflight, reviewFilm, reviewSummary, saveReview } from './edit-review.mjs';
import { copyFileSync, linkSync, lstatSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join, relative, sep } from 'node:path';
import { cli, requireMediaTools } from './common.mjs';
import { copyDeliveryCover, deliveryCoverFiles } from './project-covers.mjs';
import { archivedEditNotes, markProject, projectExportTarget, trackProject } from './project-status.mjs';
import { verifyVideo } from './verify.mjs';

const filmPlugin = new URL('./plugins/film/', import.meta.resolve('openfilm/package.json'));
const [{ readFilmFile }, { subtitlesForExport }, { filmSubtitleSrt }, { runFilmCommand }] = await Promise.all([
  import(new URL('lib/film-doc.mjs', filmPlugin)),
  import(new URL('server/captions.mjs', filmPlugin)),
  import(new URL('server/film-subtitle.mjs', filmPlugin)),
  import(new URL('lib/film-command.mjs', filmPlugin)),
]);

class TaskExportError extends Error {}

const frameCount = new Intl.NumberFormat('zh-CN');
const renderPhases = {
  audio: '处理音轨',
  loudness: '处理音轨',
  encoding: '编码成片',
  muxing: '合成音画',
  saving: '写入成片',
  finishing: '整理成片',
};

async function renderVideo(path, output, reportStage) {
  requireMediaTools();
  process.chdir(path);
  process.env.OPENFILM_NO_BROWSER = '1';
  let lastFrameUpdate = 0;
  const result = await runFilmCommand('render', [], {
    noStudio: true,
    subtitles: true,
    out: output,
    onProgress(done, total) {
      const now = Date.now();
      if (done !== total && now - lastFrameUpdate < 1000) return;
      lastFrameUpdate = now;
      const percent = Math.floor(done * 100 / total);
      reportStage(`渲染画面 ${percent}% · ${frameCount.format(done)} / ${frameCount.format(total)} 帧`);
    },
    onPhase(phase) {
      const label = renderPhases[phase];
      if (label) reportStage(label);
    },
  }, { cwd: path });
  if (result.ok === false) throw new Error(result.lines.join('\n'));
  for (const line of result.lines) console.log(line);
  return { elapsedMs:result.elapsedMs, attempts:result.renderAttempts, encoder:result.encoder };
}

function ensureDeliveryDirectory(project, delivery) {
  let folder = project;
  for (const part of relative(project, delivery).split(sep)) {
    folder = join(folder, part);
    if (!lstatSync(folder, { throwIfNoEntry: false })) mkdirSync(folder);
    if (!lstatSync(folder).isDirectory()) throw new TaskExportError('请检查交付目录的位置');
  }
}

function publishFiles(staging, delivery, files, recordExport) {
  const changes = [];
  try {
    for (const { name, remove = false } of files) {
      const destination = join(delivery, name);
      const previous = lstatSync(destination, { throwIfNoEntry: false });
      const backup = previous && join(staging, 'backup', name);
      if (previous) {
        if (!previous.isFile()) throw new TaskExportError('交付位置已有同名目录或链接');
        mkdirSync(dirname(backup), { recursive: true });
        linkSync(destination, backup);
      }
      if (remove) rmSync(destination);
      else renameSync(join(staging, name), destination);
      changes.push({ destination, backup });
    }
    recordExport();
  } catch (error) {
    for (const { destination, backup } of changes.reverse()) {
      if (backup) renameSync(backup, destination);
      else rmSync(destination, { force: true });
    }
    throw error;
  }
}

async function exportFilm({ project, path, delivery, plan, revision, duration, previous, group }, reportStage) {
  reportStage('准备素材和字幕');
  await preflight(path);
  const film = join(path, 'film.html');
  const timeline = readFileSync(film, 'utf8');
  const { doc } = readFilmFile(timeline);
  if (!doc) throw new TaskExportError('工程画面设置无法读取');
  const timelineOnly = doc.tracks.some(track => track.captions);
  const captions = async () => filmSubtitleSrt((await subtitlesForExport(path, { timelineOnly })).cues);
  const srt = await captions();
  if (!srt) throw new TaskExportError('当前工程没有可导出的字幕');
  const stem = previous ? basename(previous, extname(previous)) : group || basename(project).slice(9);
  const video = `${stem}.mp4`;
  const subtitle = `${stem}.srt`;
  const planName = '发布方案.md';
  const staging = mkdtempSync(join(project, '.export-'));
  try {
    const output = join(staging, video);
    const timing = await renderVideo(path, output, reportStage);
    reportStage('校验成片 · 完整解码');
    const verified = verifyVideo(output, { width: doc.stage.w, height: doc.stage.h, duration });
    reportStage('逐帧检查与响度测量');
    const review = await reviewFilm(output, verified.fps, { folder:path, duration:verified.duration });
    review.render = timing;
    const latestSrt = await captions();
    if (srt !== latestSrt || statSync(film).mtimeMs !== revision || readFileSync(film, 'utf8') !== timeline) {
      throw new TaskExportError('导出期间工程或字幕有更新，请确认当前工程后重试');
    }

    reportStage('归档成片');
    ensureDeliveryDirectory(project, delivery);
    writeFileSync(join(staging, subtitle), srt, 'utf8');
    const files = [{ name: subtitle }];
    if (plan !== join(delivery, planName)) {
      copyFileSync(plan, join(staging, planName));
      files.push({ name: planName });
    }
    for (const { name, path: cover } of deliveryCoverFiles(path)) {
      copyDeliveryCover(cover, join(staging, name));
      files.push({ name });
    }
    if (previous && basename(previous) !== video) files.push({ name: basename(previous), remove: true });
    files.push({ name: video });
    const notes = !group && archivedEditNotes(basename(project));
    const lastPreview = notes && [...readFileSync(notes, 'utf8').matchAll(/^- 第 *(\d+) *版(?=[：:\s])/gm)].at(-1);
    const confirmed = group ? `「${group}」已确认` : lastPreview ? `第 ${lastPreview[1]} 版确认` : '当前版本已确认';
    publishFiles(staging, delivery, files, () => markProject(project, 'exported', '成片已核验并归档', {
      note: `${confirmed}，已导出带字幕成片 ${video} 并通过完整解码。${reviewSummary(review)}`,
    }));
    try { saveReview(path, review); }
    catch { console.warn('审片报告未保存，摘要见剪辑记录。'); }
  } finally {
    rmSync(staging, { recursive: true, force: true });
  }
}

cli(() => {
  const [, , id, version, revision] = process.argv;
  const target = projectExportTarget(id, version, Number(revision));
  if (target.error) throw new Error(target.error);
  return trackProject(target.trackingPath, target.stage, reportStage => exportFilm(target, reportStage), {
    activeState: 'exporting', exclusive: true, persist: false,
    failureStage: error => error instanceof TaskExportError ? `${target.stage}失败 · ${error.message}` : undefined,
  });
});
