import { reviewFilm } from './edit-review.mjs';
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join, basename } from 'node:path';
import { fileURLToPath } from 'node:url';
import assert from 'node:assert/strict';
import { root, cli, probe, run } from './common.mjs';
import { trackProject } from './project-status.mjs';

export function verifyVideo(file, { width, height, duration }) {
  const info = probe(file);
  const video = info.streams.find(s => s.codec_type === 'video');
  const audio = info.streams.find(s => s.codec_type === 'audio');
  assert(video && audio,'成片必须同时有视频和音轨');
  if (Number.isFinite(width)) assert.equal(video.width, width, '成片宽度不一致');
  if (Number.isFinite(height)) assert.equal(video.height, height, '成片高度不一致');
  if (Number.isFinite(duration)) assert(Math.abs(Number(info.format.duration) - duration) < 0.1, '成片时长不一致');
  assert(Math.abs(Number(video.duration)-Number(audio.duration)) < 0.1,'音画长度不一致');
  run('ffmpeg',['-hide_banner','-v','error','-xerror','-i',file,'-f','null','-']);
  return {checkedAt:new Date().toISOString(),file,width:video.width,height:video.height,fps:video.avg_frame_rate,duration:Number(info.format.duration),videoCodec:video.codec_name,audioCodec:audio.codec_name,fullDecode:'passed',note:'技术检查，不代替完整动态审看与听音'};
}

async function verify(folder) {
  const file = join(folder, `${basename(folder)}.mp4`);
  const manifest = JSON.parse(readFileSync(join(folder, 'manifest.json'), 'utf8'));
  const report = verifyVideo(file, manifest);
  report.review = await reviewFilm(file, report.fps, { folder, duration:report.duration });
  writeFileSync(join(folder,'verification.json'),JSON.stringify(report,null,2));
  console.log(JSON.stringify(report,null,2));
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(() => {
  const folder = resolve(root, process.argv[2] ?? 'web/output/demo');
  return trackProject(folder, '校验成片', () => verify(folder), { activeState: 'exporting', persist: false });
});
