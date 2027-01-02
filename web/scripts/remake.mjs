import { tmpdir } from 'node:os';
import { existsSync, mkdirSync, copyFileSync, readFileSync, realpathSync, renameSync, rmSync, mkdtempSync, writeFileSync } from 'node:fs';
import { join, resolve, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { root, probe, cli } from './common.mjs';
import { preflight } from './edit-review.mjs';
import { trackProject } from './project-status.mjs';
import { analyzeReference, sourceStyle, fingerprint, readWords, round } from './reference-analysis.mjs';
import { vttTime, cueEscape } from 'openfilm/kernel/webvtt';

const json=file=>JSON.parse(readFileSync(file,'utf8'));
const write=(file,value)=>writeFileSync(file,JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const positive=n=>Number.isFinite(n)&&n>0;
const idPattern=/^[a-z][a-z0-9_-]{0,63}$/i;
async function publish(out,build) {
  if(existsSync(out))throw Error('输出目录已存在，已保留原目录');
  mkdirSync(dirname(out),{recursive:true});
  const tmp=mkdtempSync(join(dirname(out),'.remake-'));
  try {
    const result=await build(tmp);
    if(existsSync(out))throw Error('输出目录发生变化');
    renameSync(tmp,out);
    return {...result,out};
  } finally {rmSync(tmp,{recursive:true,force:true});}
}
export async function planRemake(rules,config,base) {
  if(rules.schema!=='quickcut-rhythm/1'||!Array.isArray(rules.slots)||!rules.slots.length||
    !/^[a-f0-9]{64}$/.test(rules.referenceHash)||rules.slots.length>500) throw Error('无法识别剪辑规则');
  const ids=new Set();
  for(const slot of rules.slots) {
    if(typeof slot.id!=='string'||!idPattern.test(slot.id)||ids.has(slot.id)||!positive(slot.weight)) throw Error('镜头编号或时长权重无效');
    ids.add(slot.id);
  }
  const size=config.size??rules.size;
  if(!Array.isArray(size)||size.length!==2||!size.every(n=>Number.isInteger(n)&&n>=64&&n<=8192&&n%2===0))throw Error('画幅需要两个有效偶数');
  if (!Array.isArray(config.sources)||!config.sources.length)throw Error('请指定本片 sources 素材');
  const files=new Map();
  async function load(name,type) {
    if(typeof name!=='string'||!name.trim())throw Error('素材路径为空');
    const file=realpathSync(resolve(base,name));
    if(!files.has(file)) {
      const hash=await fingerprint(file);
      if(hash===rules.referenceHash) throw Error('参考片不能用作新工程素材');
      const media=probe(file);
      const ext=extname(file).toLowerCase();
      if(!/^\.[a-z0-9]{1,8}$/.test(ext))throw Error('请检查素材扩展名');
      files.set(file,{file,hash,media,src:'assets/source-'+(files.size+1)+ext});
    }
    const item=files.get(file);
    const stream=item.media.streams.find(s=>s.codec_type===type&&!s.disposition?.attached_pic);
    const duration=Number(stream?.duration??item.media.format.duration);
    if(!stream||!positive(duration))throw Error('素材缺少可用的'+(type==='video'?'画面':'声音')+'：'+name);
    return {...item,duration};
  }
  const voice=config.voiceover?await load(config.voiceover,'audio'):null;
  const duration=round(config.duration??voice?.duration??rules.duration);
  if(!positive(duration)||duration>1800||voice&&Math.abs(voice.duration-duration)>.04)throw Error('请检查目标时长，旁白需与目标时长一致');
  const pool=[];
  for (const row of config.sources) {
    const s=typeof row==='string'?{file:row}:row;
    if(s.slot&&!ids.has(s.slot)) throw Error('不存在指定镜头 '+s.slot);
    const media=await load(s.file,'video');
    const from=s.in??0,to=s.out??media.duration;
    if(!Number.isFinite(from)||from<0||!positive(to)||to<=from||to>media.duration+.001)throw Error('素材入出点无效：'+s.file);
    if(s.slot&&pool.some(row=>row.slot===s.slot)) throw Error('重复指定镜头 '+s.slot);
    const style=sourceStyle(media.file,from,to-from);
    pool.push({media,from,to,slot:s.slot,role:s.role,energy:s.energy??style.energy,tone:s.tone??style.tone,uses:0});
  }
  const total=rules.slots.reduce((a,s)=>a+s.weight,0);
  const shots=[],used=new Map(),reserved=new Map();
  let weight=0,at=0;
  for (const source of pool.filter(s=>s.slot)) {
    const length=rules.slots.find(s=>s.id===source.slot).weight*duration/total;
    reserved.set(source.slot,{hash:source.media.hash,range:[source.from,round(source.from+length)]});
  }
  for(const slot of rules.slots) {
    weight+=slot.weight;
    const end=round(duration*weight/total),length=round(end-at);
    if(length<.04)throw Error('目标时长过短：'+slot.id);
    const named=pool.some(s=>s.slot===slot.id);
    const choices=[];
    for(const s of pool.filter(s=>named?s.slot===slot.id:!s.slot)) {
      const ranges=[...(used.get(s.media.hash)??[])];
      for (const [id,r] of reserved) if(id!==slot.id && s.media.hash===r.hash)ranges.push(r.range);
      ranges.sort((a,b)=>a[0]-b[0]);
      let from=s.from;
      for(const [a,b] of ranges) if(from<b&&from+length>a+.00001)from=b;
      if((named&&from!==s.from)||from+length>s.to+.001)continue;
      const score=(s.role&&s.role===slot.role?10:0)+(s.energy&&s.energy===slot.energy?3:0)+(s.tone&&s.tone===slot.tone?1:0);
      choices.push({s,from,score});
    }
    const selected=choices.sort((a,b)=>b.score-a.score||a.s.uses-b.s.uses)[0];
    if(!selected)throw Error(slot.id+' 需要 '+length+' 秒未使用的连续素材，请补充片段或调整镜头权重');
    const {s,from}=selected;
    const to=round(from+length);
    s.uses++;
    reserved.delete(slot.id);
    used.set(s.media.hash,[...(used.get(s.media.hash)??[]),[from,to]].sort((a,b)=>a[0]-b[0]));
    shots.push({id:slot.id,role:slot.role,src:s.media.src,at,end,from,to,seconds:length,
      selection:{pinned:named,role:s.role,energy:s.energy,tone:s.tone,score:selected.score},
      muted:!!voice||config.mute===true||!s.media.media.streams.some(t=>t.codec_type==='audio')});
    at=end;
  }
  if(config.lines&&config.captions)throw Error('请选用逐镜文案或本片字幕文件');
  let cues=[];
  if(config.lines) {
    if(!Array.isArray(config.lines)||config.lines.length!==shots.length||config.lines.some(s=>typeof s!=='string'))throw Error('逐镜文案数量应与镜头数相同');
    cues=shots.map((s,i)=>({start:s.at,end:s.end,text:config.lines[i].trim()})).filter(c=>c.text);
  } else if(config.captions) cues=readWords(readFileSync(resolve(base,config.captions),'utf8'));
  if (cues.some((c,i)=>c.start<0||c.end>duration+.001||c.start<(cues[i-1]?.end??0)||/\n\s*\n/.test(c.text)))throw Error('本片字幕重叠、包含空行或超出时长');
  if(config.captions&&!cues.length)throw Error('本片字幕文件没有有效内容');
  const finish=config.finish??rules.finish;
  if(finish && !existsSync(new URL('./shared-assets/index.mjs',import.meta.url))) throw Error('此安装未包含精剪预设');
  const selectedFiles=[...files.values()].filter(f=>f.src===voice?.src||shots.some(s=>s.src===f.src))
    .map(({file,src,hash})=>({file,src,hash}));
  return {schema:rules.schema,size,duration,shots,cues,voiceover:voice?.src,files:selectedFiles,finish,
    warnings:[...(!cues.length?['尚未提供新字幕']:[]),...(!voice&&shots.every(s=>s.muted)?['工程没有声音']:[])]};
}
export async function createRemake(plan,out) {
  return publish(out,async dir=>{
    mkdirSync(join(dir,'assets'));
    for(const {file,src,hash} of plan.files) {
      copyFileSync(file,join(dir,src));
      if(await fingerprint(join(dir,src))!==hash)throw Error('素材发生变化，请重新分析');
    }
    const html=['<!doctype html><meta charset="utf-8"><meta name="viewport" content="width='+plan.size[0]+',height='+plan.size[1]+'"><body>'];
    if(plan.cues.length) {
      writeFileSync(join(dir,'assets/current.vtt'),'WEBVTT\n\n'+plan.cues.map(c=>vttTime(c.start)+' --> '+vttTime(c.end)+'\n'+cueEscape(c.text)).join('\n\n')+'\n');
      html.push('<section><track kind="captions" src="assets/current.vtt" label="本片字幕"></section>');
    }
    html.push('<section>');
    for(const s of plan.shots)html.push('<video id="'+s.id+'" src="'+s.src+'#t='+s.from+','+s.to+'" at="'+s.at+'"'+(s.muted?' muted':'')+' style="object-fit: cover"></video>');
    html.push('</section>');
    if(plan.voiceover)html.push('<section><audio id="voice" src="'+plan.voiceover+'#t=0,'+plan.duration+'"></audio></section>');
    writeFileSync(join(dir,'film.html'),html.join('\n')+'\n</body>');
    if(plan.finish) {
      const {applyAssets}=await import('./shared-assets/index.mjs');
      write(join(dir,'shared-assets.json'),applyAssets(dir,{finish:plan.finish}));
    }
    const {files,...edit}=plan;
    write(join(dir,'remake.json'),{...edit,files:files.map(({src,hash})=>({src,hash}))});
    write(join(dir,'manifest.json'),{width:plan.size[0],height:plan.size[1],duration:plan.duration});
    return {shots:plan.shots.length,duration:plan.duration,review:await preflight(dir),warnings:plan.warnings};
  });
}
async function run() {
  const [cmd,source,arg,...opts]=process.argv.slice(2);
  if(!source||!arg) throw Error('用法：remake analyze 参考片 新目录 | plan 规则 新素材配置 | apply 规则 新素材配置 新工程 | batch 规则 批量清单');
  const file=resolve(root,source),target=resolve(root,arg);
  if(cmd==='analyze') {
    const options={};
    for(const option of opts) {
      if(option.startsWith('--cuts='))options.cuts=option.slice(7)?option.slice(7).split(',').map(Number):[];
      else if(option.startsWith('--threshold='))options.threshold=Number(option.slice(12));
      else if(option.startsWith('--captions='))options.captionFile=resolve(root,option.slice(11));
      else throw Error('未知选项 '+option);
    }
    return publish(target,dir=>analyzeReference(file,dir,options));
  }
  const rules=json(file);
  const prepare=path=>planRemake(rules,json(path),dirname(path));
  const apply=(plan,out)=>{
    if(existsSync(out))throw Error('输出目录已存在，已保留原目录');
    return trackProject(out,'套用参考剪辑规则',()=>createRemake(plan,out));
  };
  if(cmd==='plan') {
    const plan=await prepare(target);
    if(plan.finish) {
      const scratch=mkdtempSync(join(tmpdir(),'quickcut-plan-'));
      try {
        const preview=join(scratch,'check');
        await createRemake(plan,preview);
        plan.effects=json(join(preview,'shared-assets.json')).finish;
      } finally {rmSync(scratch,{recursive:true,force:true});}
    }
    return plan;
  }
  if(cmd==='apply'&&opts.length===1)return apply(await prepare(target),resolve(root,opts[0]));
  if(cmd==='batch') {
    const jobs=json(target);
    if(!Array.isArray(jobs)||!jobs.length)throw Error('请提供批量清单');
    const results=[];
    for(const [i,job] of jobs.entries()) {
      try {
        const out=resolve(dirname(target),job.out);
        if(existsSync(out))throw Error('输出目录已存在');
        results.push({index:i,ok:true,...await apply(await prepare(resolve(dirname(target),job.input)),out)});
      } catch(error) { results.push({index:i,ok:false,error:error.message});process.exitCode=1; }
    }
    return results;
  }
  throw Error('请检查操作和参数');
}
if(process.argv[1]===fileURLToPath(import.meta.url))cli(async()=>console.log(JSON.stringify(await run(),null,2)));
