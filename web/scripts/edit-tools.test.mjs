import test from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

test('归档预检、快照、恢复、草稿双格式和成片审查', async t => {
  const root = realpathSync(mkdtempSync(join(tmpdir(),'quickcut-tools-')));
  t.after(() => rmSync(root,{recursive:true,force:true}));
  const web = join(root,'web');
  const here = fileURLToPath(new URL('../',import.meta.url));
  cpSync(join(here,'scripts'),join(web,'scripts'),{recursive:true});
  symlinkSync(join(here,'node_modules'),join(web,'node_modules'),'junction');
  const id = '20270101_合成样片';
  const dir = join(root,'交付目录',id,'02-剪辑工程','latest');
  mkdirSync(dir,{recursive:true});
  const call = (file,...args) => execFileSync(process.execPath,[join(web,'scripts',file+'.mjs'),...args],
    {encoding:'utf8',env:{...process.env,WORKFLOW_ARCHIVE:join(root,'交付目录')},stdio:'pipe'});
  const task = (...args) => call('task',id,...args);
  const tool = (...args) => JSON.parse(task(...args));
  execFileSync('ffmpeg',['-v','error','-f','lavfi','-i','testsrc2=s=320x240:d=2','-f','lavfi','-i','sine=duration=2','-c:v','libx264',join(dir,'a.mp4')]);
  const film = join(dir,'film.html');
  writeFileSync(film,'<!doctype html><meta name="viewport" content="width=320,height=240"><body><section><track kind="captions" src="a.vtt" label="中文"></section><section><video id="a" src="a.mp4#t=0,2"></video></section></body>');
  const vtt = join(dir,'a.vtt');
  const text = 'WEBVTT\n\n00:00:00.100 --> 00:00:01.900\n字幕测试\n';
  writeFileSync(vtt,text+'00:00:01.900 --> 00:00:02.000\n错误\n');
  assert.throws(()=>task('ready','预览'),/工程检查失败/);
  writeFileSync(vtt,text);
  writeFileSync(join(dir,'发布方案.md'),'## 抖音\n\n合成样片');
  task('ready','预览','--note','第 1 版');
  const first = tool('history');
  assert.equal(first.versions.length,1);
  const stale = tool('draft','capcut').confirmation;
  writeFileSync(vtt,text.replace('测试','修改'));
  assert.throws(()=>task('draft','capcut','--confirm',stale),/过期/);
  assert.throws(()=>task('history','restore',first.versions[0].id,first.revision),/有变化/);
  task('ready','预览','--note','第 2 版');
  const list = tool('history');
  const result = tool('history','restore',first.versions[0].id,list.revision);
  assert.ok(tool('history').versions.some(v=>v.id===result.backup));
  assert.equal(readFileSync(vtt,'utf8'),text);
  for (const format of ['jianying','capcut']) {
    const preview = tool('draft',format);
    const draft = tool('draft',format,'--confirm',preview.confirmation);
    assert.ok(draft.tracks.some(t=>t.type==='text' && t.segments===1));
    assert.ok(statSync(join(draft.dir,'media','a.mp4')).size>0);
  }
  // A broken saved edit must not replace the working timeline.
  const original = readFileSync(film,'utf8');
  writeFileSync(film,original.replace('a.mp4','missing.mp4'));
  const broken = tool('history','save','有缺失素材');
  writeFileSync(film,original);
  assert.throws(()=>task('history','restore',broken.id,tool('history').revision),/缺失本地媒体/);
  assert.equal(readFileSync(film,'utf8'),original);
  task('ready','重新预览');
  if (process.env.QUICKCUT_RENDER_TEST === '1') {
    call('export-task',id,'latest',String(statSync(film).mtimeMs));
    const {lastExport} = tool('audit');
    assert.ok(lastExport.samples.length >= 10);
    assert.ok(lastExport.render.elapsedMs>0 && lastExport.decodedFrames>0);
    assert.deepEqual(lastExport.warnings,[]);
  }
  const group = '20270102_分组';
  const target = join(root,'交付目录',group,'02-剪辑工程','latest');
  for (const name of ['A','B']) cpSync(dir,join(target,name),{recursive:true});
  call('task',group,'ready','分组预览');
  assert.throws(()=>call('task',group,'history'),/--version/);
  const grouped = name => JSON.parse(call('task',group,'history','--version',join('latest',name)));
  assert.notEqual(grouped('A').versions[0].id,grouped('B').versions[0].id);
});
