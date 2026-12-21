// Build an editable OpenFilm project from a spoken screen recording.
import { reviewProject } from './edit-review.mjs';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, existsSync } from 'node:fs';
import { resolve, dirname, join, relative } from 'node:path';
import { root, cli, probe, run } from './common.mjs';
import { trackProject } from './project-status.mjs';

const esc = s => String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const stamp = n => {const m=Math.round(n*1000);return `${String(Math.floor(m/3600000)).padStart(2,'0')}:${String(Math.floor(m/60000)%60).padStart(2,'0')}:${String(Math.floor(m/1000)%60).padStart(2,'0')}.${String(m%1000).padStart(3,'0')}`;};
const safeJson = v => JSON.stringify(v).replace(/</g,'\\u003c');

function editRecording(configPath, out) {
  const c=JSON.parse(readFileSync(configPath,'utf8'));
  const base=dirname(configPath);
  if(existsSync(join(out,'film.html'))) throw new Error('项目已存在，请使用新目录');
  const source=resolve(base,c.source), media=probe(source);
  const video=media.streams.find(s=>s.codec_type==='video');
  if(!video || !media.streams.some(s=>s.codec_type==='audio')) throw new Error('输入需要视频和原声音轨');
  let cursor=0, previous=0;
  const cuts=c.keep.map(([from,to],i)=>{
    if(!Number.isFinite(from)||!Number.isFinite(to)||from<previous||to<=from||to>Number(media.format.duration)+0.001) throw new Error(`第 ${i+1} 段范围无效`);
    const at=Number(cursor.toFixed(3)), length=Number((to-from).toFixed(3));
    cursor+=length;previous=to;
    return {from,to,at,length};
  });
  if(!cuts.length) throw new Error('至少保留一段');
  const duration=Number(cursor.toFixed(3));
  const rows=JSON.parse(readFileSync(resolve(base,c.captions),'utf8'));
  if(!Array.isArray(rows)||!rows.length) throw new Error('需要字幕数组');
  for(const row of rows) if(!Number.isFinite(row.start)||!Number.isFinite(row.end)||row.end<=row.start||!row.text) throw new Error('字幕数据无效');
  const mapTime=t=>{
    for(const cut of cuts){if(t<cut.from)return cut.at;if(t<=cut.to)return cut.at+t-cut.from;}
    return duration;
  };
  const chapters=c.chapters.map(ch=>({...ch,at:Number(mapTime(ch.sourceAt).toFixed(3))}));
  mkdirSync(join(out,'assets'),{recursive:true});
  copyFileSync(source,join(out,'assets/source.mp4'));
  // Treat the recording once, before applying edits, to preserve speech and consistent level across cuts.
  run('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',source,'-vn','-af','loudnorm=I=-16:TP=-1.5:LRA=11','-ar','48000','-c:a','aac','-b:a','192k',join(out,'assets/speech.m4a')]);
  const vtt='WEBVTT\n\nNOTE Each cue is one subtitle, as cut by hand in OpenFilm Studio.\n\n'+rows.map((r,i)=>`${i+1}\n${stamp(r.start)} --> ${stamp(r.end)}\n${esc(r.text)}\n`).join('\n');
  writeFileSync(join(out,'assets/speech.vtt'),vtt);
  const edited=[];
  for(const cut of cuts) for(const r of rows){const start=Math.max(r.start,cut.from),end=Math.min(r.end,cut.to);if(end>start)edited.push({start:cut.at+start-cut.from,end:cut.at+end-cut.from,text:r.text});}
  writeFileSync(join(out,'subtitles.srt'),edited.map((r,i)=>`${i+1}\n${stamp(r.start).replace('.',',')} --> ${stamp(r.end).replace('.',',')}\n${r.text}\n`).join('\n'));
  writeFileSync(join(out,'background.html'),`<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;background:#101c25}body{background-image:radial-gradient(ellipse at 20% 0%,#203b48,transparent 60%)}</style></head><body><script>window.film={duration:${duration},frame(t){}};</script></body></html>`);
  writeFileSync(join(out,'guide.html'),`<!doctype html><html><head><meta charset="utf-8"><style>
    *{box-sizing:border-box}body{margin:0;color:#f3f7f8;font-family:"PingFang SC",Arial,sans-serif}
    header{position:absolute;left:44px;right:44px;top:23px;height:65px;display:flex;align-items:center;justify-content:space-between}
    .brand{font-size:20px;letter-spacing:2px;color:#98cfc7;margin-right:24px}h1{display:inline;font-size:34px;font-weight:650;letter-spacing:1px}
    #steps{display:flex;gap:12px}.step{font-size:22px;color:#9eb1bc;border:1px solid #3e535e;padding:12px 20px;border-radius:28px}.step.active{background:#c7f0db;color:#12251d;border-color:#c7f0db}
    #progress{position:absolute;left:0;bottom:0;height:5px;background:#a6e3c1}
    </style></head><body><header><div><span class="brand">AI 实操</span><h1>${esc(c.title)}</h1></div><div id="steps">${chapters.map((ch,i)=>`<div class="step" id="s${i}">${String(i+1).padStart(2,'0')} ${esc(ch.label)}</div>`).join('')}</div></header><div id="progress"></div>
    <script>const chapters=${safeJson(chapters)};window.film={duration:${duration},ready:document.fonts.ready,frame(t){const current=chapters.reduce((a,c,i)=>t>=c.at?i:a,0);chapters.forEach((_,i)=>document.querySelector('#s'+i).classList.toggle('active',i===current));document.querySelector('#progress').style.width=(Math.max(0,Math.min(1,t/${duration}))*100)+'%';}};</script></body></html>`);
  const elements=(kind,file,extra)=>cuts.map((cut,i)=>`<${kind} id="${kind}-${i+1}" src="assets/${file}#t=${cut.from},${cut.to}" at="${cut.at}" ${extra}></${kind}>`).join('\n');
  writeFileSync(join(out,'film.html'),`<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=1920, height=1440"></head><body>
    <section><iframe id="guide" src="guide.html#t=0,${duration}"></iframe></section>
    <section>${elements('video','source.mp4','muted style="left: 40px; top: 106px; width: 1840px; border-radius: 16px; object-fit: contain"')}</section>
    <section><iframe id="background" src="background.html#t=0,${duration}"></iframe></section>
    <section>${elements('audio','speech.m4a','volume="1"')}</section>
    </body></html>`);
  writeFileSync(join(out,'manifest.json'),JSON.stringify({createdAt:new Date().toISOString(),source:relative(out,source),sourceDuration:Number(media.format.duration),duration,width:1920,height:1440,cuts,chapters,captionCount:rows.length,originalConfig:c},null,2));
  writeFileSync(join(out,'edit-notes.txt'),`原片：${media.format.duration}s\n成片：${duration}s\n保留原声与全部操作画面，裁减静音间隙；原声响度处理；中文口播字幕；顶部步骤导航；不增加背景音乐。\n\n保留原片区间：\n${cuts.map(c=>`${c.from}–${c.to} → 成片 ${c.at}`).join('\n')}\n`);
  reviewProject(out);
  console.log(`已生成 ${out}\n${media.format.duration}s → ${duration}s；${cuts.length} 个片段；${rows.length} 条字幕`);
}

cli(() => {
  const config = resolve(root, process.argv[2]);
  const output = resolve(root, process.argv[3]);
  trackProject(output, '剪辑录屏并同步字幕', () => editRecording(config, output));
});
