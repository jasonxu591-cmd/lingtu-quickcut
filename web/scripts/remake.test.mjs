import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, copyFileSync, symlinkSync, cpSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { analyzeReference } from './reference-analysis.mjs';
import { planRemake, createRemake } from './remake.mjs';

const web=fileURLToPath(new URL('../',import.meta.url));
const read=file=>JSON.parse(readFileSync(file));
function fixture(t) {
  const dir=mkdtempSync(join(tmpdir(),'quickcut-remake-'));
  t.after(()=>rmSync(dir,{recursive:true,force:true}));
  const ref=join(dir,'ref.mp4'),source=join(dir,'new.mp4');
  const inputs=['red','blue','yellow'].flatMap(c=>['-f','lavfi','-i','color='+c+':s=320x240:r=24:d=1']);
  execFileSync('ffmpeg',['-v','error',...inputs,'-filter_complex','[0][1][2]concat=n=3:v=1:a=0[v]','-map','[v]','-c:v','libx264',ref]);
  writeFileSync(join(dir,'ref.srt'),'1\n00:00:00,020 --> 00:00:00,900\n样片原文\n');
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=320x240:r=24:d=6',
    '-f','lavfi','-i','sine=duration=6','-c:v','libx264',source]);
  return {dir,ref,source};
}
test('实际切镜、字幕、停顿与规则分离，生成独立时间线，绑定区间不可重复',async t=>{
  const {dir,ref,source}=fixture(t);
  const out=join(dir,'report');
  const info=await analyzeReference(ref,out);
  assert.deepEqual(info.cuts,[1,2]);
  assert.equal(info.subtitles.count,1);
  assert.equal(info.audio,null);
  const rules=read(join(out,'rules.json'));
  assert.ok(!JSON.stringify(rules).includes('样片原文'));
  const report=read(join(out,'analysis.json'));
  assert.equal(report.shots[0].tone,'warm');
  assert.equal(report.shots[1].tone,'cool');
  for (const shot of report.shots) assert.ok(existsSync(join(out,shot.frame)));
  const config={duration:4.5,sources:['new.mp4',{file:'new.mp4',slot:'shot-003',in:0}],lines:['开场','一键收纳','收尾']};
  const plan=await planRemake(rules,config,dir);
  assert.deepEqual(plan.shots.map(s=>s.from),[1.5,3,0]);
  assert.deepEqual(plan.shots.map(s=>s.end),[1.5,3,4.5]);
  const edit=join(dir,'edit');
  const result=await createRemake(plan,edit);
  assert.equal(result.review.pictures,3);
  assert.equal(readFileSync(join(edit,'assets/source-1.mp4')).compare(readFileSync(source)),0);
  assert.doesNotMatch(readFileSync(join(edit,'assets/current.vtt'),'utf8'),/样片原文/);
  await assert.rejects(createRemake(plan,edit),/已存在/);
  copyFileSync(ref,join(dir,'renamed.mp4'));
  await assert.rejects(planRemake(rules,{sources:['renamed.mp4']},dir),/参考片/);
  await assert.rejects(planRemake(rules,{sources:[{file:'new.mp4',out:.8}]},dir),/连续素材/);
  const audio=await analyzeReference(source,join(dir,'manual'),{cuts:[.6,1.5]});
  assert.ok(audio.audio.peakDb<0);
  assert.equal(audio.shots,3);
  await assert.rejects(analyzeReference(source,join(dir,'bad'),{cuts:[2,1]}),/递增/);
  writeFileSync(join(dir,'input.json'),JSON.stringify(config));
  writeFileSync(join(dir,'batch.json'),JSON.stringify([{input:'input.json',out:'edit'},{input:'input.json',out:'other'}]));
  const batch=spawnSync(process.execPath,[join(web,'scripts/remake.mjs'),'batch',join(out,'rules.json'),join(dir,'batch.json')],{encoding:'utf8'});
  assert.equal(batch.status,1);
  assert.deepEqual(JSON.parse(batch.stdout).map(row=>row.ok),[false,true]);
});

test('圈选反馈绑定实际预览帧、工程版本与任务，拒绝跨站请求、越界及旧帧', {skip:process.env.QUICKCUT_RENDER_TEST!=='1'},async t=>{
  const {dir,ref}=fixture(t);
  const id='20270101_圈选';
  const project=join(dir,'交付目录',id);
  const path=join(project,'02-剪辑工程/latest');
  const output=join(dir,'report');
  await analyzeReference(ref,output);
  const plan=await planRemake(read(join(output,'rules.json')),{sources:['new.mp4']},dir);
  mkdirSync(join(dir,'web'));
  cpSync(join(web,'scripts'),join(dir,'web/scripts'),{recursive:true});
  cpSync(join(web,'package.json'),join(dir,'web/package.json'));
  symlinkSync(join(web,'node_modules'),join(dir,'web/node_modules'),'junction');
  await createRemake(plan,path);
  const env={...process.env,WORKFLOW_ARCHIVE:join(dir,'交付目录'),WORKFLOW_DASHBOARD_PORT:'0'};
  const dashboard=spawn(process.execPath,[join(dir,'web/scripts/dashboard.mjs')],{env,stdio:['ignore','pipe','pipe']});
  t.after(()=>dashboard.kill());
  const origin=await new Promise((resolve,reject)=>{
    const timer=setTimeout(()=>reject(Error('面板启动超时')),10000);
    dashboard.stdout.on('data',chunk=>{
      const match=String(chunk).match(/http:\/\/127\.0\.0\.1:\d+/);
      if(match){clearTimeout(timer);resolve(match[0]);}
    });
    dashboard.once('exit',()=>{clearTimeout(timer);reject(Error('面板提前退出'));});
  });
  const post=(body,from=origin)=>fetch(origin+'/api/frame-feedback?project='+encodeURIComponent(id)+'&version=latest',
    {method:'POST',headers:{origin:from},body:JSON.stringify(body)});
  assert.equal((await post({action:'frame',time:1.5},'https://example.org')).status,403);
  const frame=await (await post({action:'frame',time:1.5})).json();
  assert.equal(frame.clips[0].id,'shot-002');
  const save={action:'save',token:frame.token,note:'上移',box:{x:.2,y:.2,w:.4,h:.3}};
  assert.equal((await post({...save,box:{...save.box,x:.9}})).status,400);
  assert.equal((await post(save)).status,201);
  assert.equal((await post(save)).status,409);
  const task=(...words)=>JSON.parse(execFileSync(process.execPath,[join(dir,'web/scripts/task.mjs'),id,'feedback',...words],{env}));
  const item=task().items[0];
  assert.ok(existsSync(item.image));
  assert.equal(item.pixels.w,128);
  assert.equal(task('resolve',item.id).status,'resolved');
  assert.equal(task('reopen',item.id).status,'open');
  const next=await (await post({action:'frame',time:1.8})).json();
  writeFileSync(join(path,'film.html'),'\n',{flag:'a'});
  assert.equal((await post({...save,token:next.token})).status,409);
  assert.ok(task().items[0].stale);
  assert.equal((await (await post({action:'view',id:item.id})).json()).image,frame.image);
});
