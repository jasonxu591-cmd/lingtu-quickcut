// Keep evidence (stills, text, audio measurements) out of the reusable recipe.
import { createReadStream, existsSync, mkdirSync, readFileSync, writeFileSync, statSync } from 'node:fs';
import { join, extname } from 'node:path';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { readVtt, cuePlain } from 'openfilm/kernel/webvtt';
import { probe } from './common.mjs';

export const round = n=>Math.round(n*1000)/1000;
export async function fingerprint(file) {
  const hash=createHash('sha256');
  for await(const chunk of createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
function ff(file,args,seek=[]) {
  return execFileSync('ffmpeg',['-nostdin','-v','error',...seek,'-i',file,...args],{maxBuffer:128*1024*1024});
}
export function readWords(text) {
  const vtt=text.replace(/^\uFEFF/,'').trim();
  const rows=readVtt(vtt.startsWith('WEBVTT')?vtt:'WEBVTT\n\n'+vtt.replace(/(\d\d:\d\d:\d\d),(\d{3})/g,'$1.$2'),
    (line)=>{throw Error('字幕格式异常，请检查第 '+line+' 行')}).cues;
  return rows.map(({start,end,text})=>({start,end,text:cuePlain(text).trim()})).filter(c=>c.text&&c.end>c.start);
}
function subtitles(file,media,provided) {
  const stem=file.slice(0,-extname(file).length);
  const side=provided??[stem+'.vtt',stem+'.srt'].find(existsSync);
  if (side) return {source:'sidecar',cues:readWords(readFileSync(side,'utf8'))};
  if (media.streams.some(s=>s.codec_type==='subtitle')) {
    try { return {source:'embedded',cues:readWords(ff(file,['-map','0:s:0','-f','webvtt','-']).toString())}; }
    catch { return {source:'unsupported',cues:[]}; }
  }
  return {source:'none',cues:[]};
}
function visual(data,start,end) {
  const bytes=64*36*3, frames=Math.floor(data.length/bytes);
  const lo=Math.min(frames-1,Math.ceil(start*6)), hi=Math.min(frames,Math.max(lo+1,Math.ceil(end*6)));
  const rgb=[0,0,0];
  let motion=0;
  for(let i=lo*bytes;i<hi*bytes;i++) {
    rgb[i%3]+=data[i];
    if(i>=(lo+1)*bytes) motion+=Math.abs(data[i]-data[i-bytes]);
  }
  const [r,g,b]=rgb.map(v=>Math.round(v*3/((hi-lo)*bytes)));
  return {rgb:[r,g,b],luma:round((.2126*r+.7152*g+.0722*b)/255),
    movement:round(motion/(Math.max(1,hi-lo-1)*bytes*255)),tone:r>b+12?'warm':b>r+12?'cool':'neutral'};
}
// Estimate the new source's style on a short sample of its selected interval.
export function sourceStyle(file,start,length) {
  const span=Math.min(6,length);
  const rgb=ff(file,['-t',String(span),'-an','-vf','fps=6:round=up,scale=64:36','-pix_fmt','rgb24','-f','rawvideo','-'],['-ss',String(start)]);
  if (!rgb.length) throw Error('新素材区间无法解码');
  const {movement,tone}=visual(rgb,0,span);
  return {energy:movement>.055?'active':'steady',tone};
}
function audioStats(samples) {
  if(!samples.length)return null;
  let power=0,peak=0;
  for (const v of samples){power+=v*v;peak=Math.max(peak,Math.abs(v));}
  const db=v=>round(20*Math.log10(Math.max(1e-6,v/32768)));
  return {rmsDb:db(Math.sqrt(power/samples.length)),peakDb:db(peak)};
}
function pauses(samples) {
  const spans=[];
  let since=null;
  for(let i=0;i<=samples.length;i+=800) {
    const quiet=i<samples.length&&audioStats(samples.subarray(i,i+800)).rmsDb < -40;
    if(quiet) since??=i;
    if((!quiet||i+800>=samples.length)&&since!==null) {
      const end=quiet?samples.length:i;
      if(end-since>=2400)spans.push([round(since/8000),round(end/8000)]);
      since=null;
    }
  }
  return spans;
}
export async function analyzeReference(file,out,{threshold=.24,cuts,captionFile}={}) {
  if (!statSync(file).isFile() || !(threshold>0&&threshold<=1)) throw Error('需要本地参考视频和 0–1 之间的切镜阈值');
  const media=probe(file), stream=media.streams.find(s=>s.codec_type==='video'&&!s.disposition?.attached_pic);
  const duration=round(Number(stream?.duration??media.format.duration));
  if (!stream || !(duration>=.1&&duration<=1800)) throw Error('请使用时长 0.1 秒到 30 分钟的参考视频');
  const rotation=stream.side_data_list?.find(s=>s.rotation!=null)?.rotation??0;
  const size=Math.abs(rotation)%180?[stream.height,stream.width]:[stream.width,stream.height];
  const captions=subtitles(file,media,captionFile);
  const scores=ff(file,['-an','-vf','scale=256:-2,select=gt(scene\\,'+threshold+'),metadata=print:file=-','-f','null','-']).toString();
  const candidates=[...scores.matchAll(/pts_time:([\d.]+)\s+lavfi.scene_score=([\d.]+)/g)].map(m=>({at:round(+m[1]),score:+m[2]}));
  const starts=[0];
  if(cuts!==undefined) {
    for (const t of cuts) {
      if(!Number.isFinite(t)||round(t)<=starts.at(-1)||round(t)>=duration) throw Error('手动剪点必须在片内严格递增');
      starts.push(round(t));
    }
  } else for(const {at} of candidates) if(at-starts.at(-1)>=.25 && duration-at>=.25) starts.push(at);
  if(starts.length>500)throw Error('镜头超过 500 个，请提高阈值或按段拆解');
  const rgb=ff(file,['-an','-vf','fps=6:round=up,scale=64:36','-pix_fmt','rgb24','-f','rawvideo','-']);
  if(!rgb.length) throw Error('无法读取参考画面');
  const pcm=media.streams.some(s=>s.codec_type==='audio')?
    ff(file,['-vn','-ac','1','-ar','8000','-f','s16le','-']):Buffer.alloc(0);
  const samples=new Int16Array(pcm.buffer,pcm.byteOffset,pcm.length/2);
  const digest=await fingerprint(file);
  const shots=starts.map((start,i)=>{
    const end=starts[i+1]??duration, seconds=round(end-start);
    const slot='shot-'+String(i+1).padStart(3,'0');
    const role=i===0?'opening':i===starts.length-1?'ending':'body';
    return {slot,role,start,end,seconds,frame:slot+'.jpg',at:round((start+end)/2),
      ...visual(rgb,start,end),audio:audioStats(samples.subarray(Math.round(start*8000),Math.round(end*8000))),
      captions:captions.cues.filter(c=>c.start<end&&c.end>start)};
  });
  const rules={schema:'quickcut-rhythm/1',referenceHash:digest,size:size.map(n=>2*Math.round(n/2)),duration,
    slots:shots.map(s=>({id:s.slot,role:s.role,weight:s.seconds,energy:s.movement>.055?'active':'steady',tone:s.tone}))};
  const report={duration,size,threshold,manual:cuts!==undefined,candidates,shots,
    opening:shots.filter(s=>s.start<3).map(s=>s.slot),secondsPerShot:round(duration/shots.length),
    cutsPerMinute:round(60*(shots.length-1)/duration),audio:audioStats(samples),pauses:pauses(samples),
    subtitles:{source:captions.source,count:captions.cues.length,
      meanSeconds:captions.cues.length?round(captions.cues.reduce((n,c)=>n+c.end-c.start,0)/captions.cues.length):null}};
  mkdirSync(out,{recursive:true});
  for (const shot of shots) {
    const grab=t=>ff(file,['-frames:v','1','-vf','scale=480:480:force_original_aspect_ratio=decrease','-c:v','mjpeg','-f','image2pipe','-'],['-ss',String(t)]);
    let jpg=grab(shot.at);
    if(!jpg.length){shot.at=shot.start;jpg=grab(shot.at);}
    if(!jpg.length)throw Error('无法抽取 '+shot.slot+' 的画面');
    writeFileSync(join(out,shot.frame),jpg,{flag:'wx'});
  }
  writeFileSync(join(out,'analysis.json'),JSON.stringify(report,null,2),{flag:'wx'});
  writeFileSync(join(out,'rules.json'),JSON.stringify(rules,null,2),{flag:'wx'});
  const md=['# 参考片拆解','',duration+' 秒 · '+shots.length+' 个镜头 · 平均 '+report.secondsPerShot+' 秒/镜',
    '前 3 秒涉及 '+report.opening.join('、'),samples.length?'声音低于 −40 dBFS 的停顿 '+report.pauses.length+' 段'+
      (report.pauses.length?'（秒）'+report.pauses.map(([a,b])=>a+'–'+b).join('、'):''):'没有音轨',
    captions.cues.length?'可读字幕 '+captions.cues.length+' 条':'未读取到字幕。画面内文字和口播需另行核对。',
    '','镜头边界、色调与运动量是抽样估计。开场和收尾按位置划分，需结合画面复核。'];
  for (const s of shots) md.push('','## '+s.slot+'　'+s.start+' – '+s.end+' 秒','',
    '!['+s.at+' 秒]('+s.frame+')','',s.seconds+' 秒 · 平均 RGB '+s.rgb.join('/')+' · 运动量 '+s.movement+
    (s.audio?' · RMS '+s.audio.rmsDb+' dBFS':''),...s.captions.map(c=>'> '+c.text.replace(/[<>[\]!*_]/g,'').replace(/\s+/g,' ')));
  writeFileSync(join(out,'拆解.md'),md.join('\n\n')+'\n',{flag:'wx'});
  return {out,duration,shots:shots.length,cuts:starts.slice(1),subtitles:report.subtitles,audio:report.audio};
}
