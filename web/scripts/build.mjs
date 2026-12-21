import { reviewProject } from './edit-review.mjs';
import { readFileSync, mkdirSync, copyFileSync, writeFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join, extname, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import openfilmPackage from 'openfilm/package.json' with { type: 'json' };
import { cli, root, probe } from './common.mjs';
import { trackProject } from './project-status.mjs';

const escape = value => String(value).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const json = value => JSON.stringify(value).replace(/</g, '\\u003c');
const time = n => {
  const ms = Math.round(n * 1000);
  return `${String(Math.floor(ms / 3600000)).padStart(2,'0')}:${String(Math.floor(ms / 60000) % 60).padStart(2,'0')}:${String(Math.floor(ms / 1000) % 60).padStart(2,'0')}.${String(ms % 1000).padStart(3,'0')}`;
};
const positive = n => Number.isFinite(n) && n > 0;

export function build(configPath, outputPath) {
  const source = resolve(configPath);
  const config = JSON.parse(readFileSync(source, 'utf8'));
  const base = dirname(source);
  const out = resolve(outputPath);
  // Never overwrite a project edited in Studio. Build to a new directory for each revision.
  if (existsSync(join(out, 'film.html'))) throw new Error('输出项目已存在。请指定新的输出目录，保留 Studio 的手动修改。');
  if (!Array.isArray(config.segments) || !config.segments.length) throw new Error('segments 不能为空');
  const width = config.width ?? 1080, height = config.height ?? 1920;
  if (![width,height].every(n => Number.isInteger(n) && n > 0 && n % 2 === 0)) throw new Error('画面尺寸必须为正偶数');
  const voicePath = resolve(base, config.voiceover);
  const voice = probe(voicePath);
  if (!voice.streams.some(s => s.codec_type === 'audio')) throw new Error('配音文件没有音轨');
  const duration = Number(voice.format.duration);
  if (!positive(duration)) throw new Error('配音时长无效');
  let end = 0;
  const shots = config.segments.map((s, i) => {
    if (typeof s.text !== 'string' || !s.text.trim()) throw new Error(`第 ${i+1} 段文案为空`);
    if (!Number.isFinite(s.start) || !Number.isFinite(s.end) || Math.abs(s.start-end) > 0.001 || s.end <= s.start) throw new Error(`第 ${i+1} 段时间必须连续且递增`);
    const file = resolve(base, s.file);
    const media = probe(file);
    if (!media.streams.some(stream => stream.codec_type === 'video')) throw new Error(`第 ${i+1} 段素材没有视频流`);
    const input = s.in ?? 0;
    const length = s.end-s.start;
    if (!Number.isFinite(input) || input < 0 || input+length > Number(media.format.duration)+0.04) throw new Error(`第 ${i+1} 段原素材长度不足或入点无效`);
    if (s.position && !/^\d+(?:\.\d+)?% \d+(?:\.\d+)?%$/.test(s.position)) throw new Error('position 请使用 50% 50% 格式');
    end = s.end;
    return { ...s, file, in: input, length, asset: `assets/shot-${i+1}${extname(file)}` };
  });
  if (Math.abs(end-duration) > 0.08) throw new Error(`字幕/镜头结束 ${end}s 与配音 ${duration}s 不一致（容差 0.08s）`);
  const finalDuration = end;
  mkdirSync(join(out, 'assets'), { recursive: true });
  const voiceAsset = `assets/voiceover${extname(voicePath)}`;
  copyFileSync(voicePath, join(out,voiceAsset));
  for (const s of shots) copyFileSync(s.file, join(out,s.asset));
  const vtt = 'WEBVTT\n\nNOTE Each cue is one subtitle, as cut by hand in OpenFilm Studio.\n\n' + shots.map((s,i) => `${i+1}\n${time(s.start)} --> ${time(s.end)}\n${s.text}\n`).join('\n');
  writeFileSync(join(out,voiceAsset.replace(/\.[^.]+$/,'.vtt')), vtt);
  writeFileSync(join(out,'subtitles.srt'), shots.map((s,i) => `${i+1}\n${time(s.start).replace('.',',')} --> ${time(s.end).replace('.',',')}\n${s.text}\n`).join('\n'));
  let musicTrack = '';
  if (config.music) {
    const musicPath = resolve(base,config.music);
    const musicInfo = probe(musicPath);
    if (!musicInfo.streams.some(s => s.codec_type === 'audio') || Number(musicInfo.format.duration) < finalDuration) throw new Error('背景音乐必须包含音轨且长度不短于成片');
    const asset = `assets/music${extname(musicPath)}`;
    copyFileSync(musicPath,join(out,asset));
    musicTrack = `<section><audio id="music" src="${asset}#t=0,${finalDuration}" volume="0.08" overrides='[{"fade":[0.4,0.8]}]'></audio></section>`;
  }
  // VTT remains the source of truth. Studio's native subtitles are exported with --subtitles.
  writeFileSync(join(out,'overlay.html'), `<!doctype html><html><head><meta charset="utf-8"><style>
  *{box-sizing:border-box}body{margin:0;font-family:"PingFang SC",Arial,sans-serif;color:white}
  #badge{position:absolute;top:100px;left:64px;font-size:26px;letter-spacing:3px;background:#152c39cc;padding:16px 24px;border-radius:30px}
  #title{position:absolute;top:180px;left:64px;right:64px;font-size:64px;font-weight:800;text-shadow:0 3px 16px #0009;line-height:1.2}
  #cta{position:absolute;bottom:360px;left:64px;right:64px;background:#d7ff63;color:#172422;border-radius:28px;padding:36px;font-size:48px;font-weight:800;text-align:center}
  #note{position:absolute;bottom:60px;left:64px;font-size:23px;color:#fff9}
  </style></head><body><div id="badge">${escape(config.badge ?? 'PRODUCT FILM')}</div><div id="title">${escape(config.title ?? '产品演示')}</div><div id="cta">${escape(config.cta ?? '了解更多 →')}</div><div id="note">${escape(config.disclaimer ?? '')}</div>
  <script>window.film={duration:${finalDuration},frame(t){document.querySelector('#cta').style.opacity=t>=${Math.max(0,finalDuration-3)}?'1':'0';document.querySelector('#title').style.opacity=t<3?'1':'0'},ready:document.fonts.ready};</script></body></html>`);
  writeFileSync(join(out,'film.html'), `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=${width}, height=${height}"><style>.footage{object-fit:cover}</style></head><body>
  <section><iframe id="overlay" src="overlay.html#t=0,${finalDuration}"></iframe></section>
  <section>${shots.map((s,i) => `<video id="shot-${i+1}" src="${s.asset}#t=${s.in},${Number((s.in+s.length).toFixed(3))}" at="${s.start}" muted class="footage" style="object-position:${s.position ?? '50% 50%'}"></video>`).join('\n')}</section>
  <section><audio id="voiceover" src="${voiceAsset}#t=0,${finalDuration}" volume="1"></audio></section>
  ${musicTrack}</body></html>`);
  writeFileSync(join(out,'manifest.json'), JSON.stringify({ createdAt:new Date().toISOString(), config:relative(root,source), openfilm:openfilmPackage.version, subtitleAlignment:'manual', width,height,duration:finalDuration,segments:shots.map(({file,...s})=>({...s,source:relative(out,file)})), originalConfig:config },null,2));
  reviewProject(out);
  console.log(`已生成 OpenFilm 项目：${out}\n时长：${finalDuration}s / 镜头：${shots.length}\n预览：npm --prefix web run preview -- "${relative(root,out)}"\n导出：npm --prefix web run render -- "${relative(root,out)}" --subtitles`);
  return out;
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) cli(() => {
  const [, ,config = 'demo/project.json', output = `output/build-${Date.now()}`] = process.argv;
  const out = resolve(root, output);
  trackProject(out, '生成剪辑工程', () => build(resolve(root, config), out));
});
