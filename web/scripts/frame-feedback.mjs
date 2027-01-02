import { createHash,randomUUID } from 'node:crypto';
import { readFileSync, writeFileSync, readdirSync, renameSync, lstatSync, realpathSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { revision, directory } from './edit-versions.mjs';
import { archivedProject,openableProject,sectionDirectory } from './project-status.mjs';

const lib=new URL('./plugins/film/lib/',import.meta.resolve('openfilm/package.json'));
const {readFilmFile,clipSpan,kindOf,playedAt}=await import(new URL('film-doc.mjs',lib));
const frames=new Map();
const uuid=/^[a-f0-9-]{36}$/;
let rendering=false;
const requestError=(message,status=400)=>Object.assign(Error(message),{publicMessage:message,status});
function location(project,version) {
  const edit=sectionDirectory(project,'edit');
  const code=createHash('sha256').update(version.split(sep).join('/')).digest('hex');
  return directory(join(directory(join(edit,'画面反馈')),code));
}
function readItems(folder) {
  return readdirSync(folder).filter(f=>f.endsWith('.json')&&uuid.test(f.slice(0,-5))&&lstatSync(join(folder,f)).isFile())
    .map(f=>JSON.parse(readFileSync(join(folder,f)))).sort((a,b)=>b.created.localeCompare(a.created));
}
export function feedbackCommand(project,path,version,words=[]) {
  const folder=location(project,version);
  const items=readItems(folder);
  const [op='list',id]=words;
  if(op==='list') {
    const current=revision(path);
    return {version,revision:current,items:items.map(row=>({...row,stale:row.revision!==current,image:join(folder,row.id+'.jpg')}))};
  }
  const item=items.find(row=>row.id===id);
  if(!['resolve','reopen'].includes(op)||!uuid.test(id)||!item)throw Error('请使用 feedback list 或 feedback resolve|reopen 反馈编号');
  item.status=op==='resolve'?'resolved':'open';
  item.updated=new Date().toISOString();
  const tmp=join(folder,randomUUID()+'.tmp');
  writeFileSync(tmp,JSON.stringify(item,null,2),{flag:'wx'});
  renameSync(tmp,join(folder,id+'.json'));
  return item;
}
function clipsAt(path,time) {
  const {doc}=readFilmFile(readFileSync(join(path,'film.html'),'utf8'));
  return doc.tracks.filter(t=>!t.hidden).flatMap(t=>t.clips.flatMap(c=>{
    if (c.disabled||kindOf(c)==='sound'||(c.at??0)>time)return [];
    const local=time-(c.at??0);
    const span=c.time?.length===2?clipSpan(c):null;
    if(span&&local>=span.length)return [];
    return [{id:c.id,kind:kindOf(c),locked:!!t.locked,sourceSecond:span?+playedAt(span,local,c.reverse).toFixed(4):null}];
  }));
}
async function capture(path,time) {
  const {open}=await import(new URL('shared.mjs',lib));
  const session=await open(path,{offline:true,playable:true,freezeTimeline:true});
  try {
    const {film}=session;
    const {duration,width,height}=film.meta;
    if(!Number.isFinite(duration)||time>=duration)throw requestError('时间点超出工程时长');
    await film.seek(time,{preview:true});
    if(film.problems?.length)throw requestError('当前预览有素材未能加载，请先检查工程');
    const png=await film.capture({format:'png'});
    const convert=promisify(execFile)('ffmpeg',['-v','error','-i','pipe:0','-vf','scale=1280:1280:force_original_aspect_ratio=decrease','-frames:v','1','-q:v','2','-f','image2pipe','-c:v','mjpeg','-'],{encoding:'buffer',maxBuffer:8*1024*1024,timeout:15000});
    convert.child.stdin.on('error',()=>{});
    convert.child.stdin.end(png);
    const {stdout}=await convert;
    return {duration,width,height,jpeg:stdout,clips:clipsAt(path,time)};
  } finally {await session.close();}
}
export async function feedbackRoute(req,res,send,origin,url) {
  try {
    if(req.method!=='POST'||req.headers.origin!==origin)throw requestError('请从本机任务面板操作',403);
    const parts=[];let size=0;
    for await(const chunk of req.iterator({destroyOnReturn:false})) {
      if((size+=chunk.length)>8192){req.resume();throw requestError('反馈过长',413);}
      parts.push(chunk);
    }
    let body;
    try {body=JSON.parse(Buffer.concat(parts).toString());}catch{throw requestError('无法读取反馈');}
    const id=url.searchParams.get('project'),version=url.searchParams.get('version');
    const project=archivedProject(id);
    const path=project&&openableProject(id,version);
    const edit=project&&sectionDirectory(project,'edit');
    if(!path||!edit||relative(realpathSync(edit),path)!==version||
       !(version==='latest'||version.startsWith('latest'+sep)))throw requestError('当前工程已移走',404);
    const folder=location(project,version);
    const key=revision(path);
    if(body?.action==='list')return send(res,200,{items:readItems(folder).map(r=>({...r,stale:r.revision!==key}))});
    if(body?.action==='view') {
      const item=readItems(folder).find(r=>r.id===body.id);
      if(!item||!uuid.test(body.id))throw requestError('未找到反馈',404);
      const file=join(folder,item.id+'.jpg');
      if(!lstatSync(file).isFile())throw requestError('未找到反馈截图',404);
      return send(res,200,{item,image:readFileSync(file).toString('base64')});
    }
    if(body?.action==='frame') {
      if(!Number.isFinite(body.time)||body.time<0)throw requestError('时间点无效');
      if(rendering)throw requestError('正在读取其他画面，请稍后再试',409);
      rendering=true;
      let shot;
      try {shot=await capture(path,body.time);} finally {rendering=false;}
      if(revision(path)!==key)throw requestError('工程已更新，请重新定位',409);
      const token=randomUUID();
      const {jpeg,...meta}=shot;
      const frame={...meta,time:body.time,version,revision:key};
      for(const [id,entry] of frames)if(entry.expires<Date.now())frames.delete(id);
      if(frames.size>=16)frames.delete(frames.keys().next().value);
      frames.set(token,{frame,jpeg,path,expires:Date.now()+30*60*1000});
      return send(res,200,{...frame,token,image:jpeg.toString('base64')});
    }
    if(body?.action!=='save')throw requestError('未知操作');
    const cached=frames.get(body.token);
    if(!cached||cached.expires<Date.now()||cached.path!==path||cached.frame.revision!==key)
      throw requestError('画面已过期或工程已变更，请重新定位',409);
    const {x,y,w,h}=body.box??{};
    if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<.005||h<.005||x+w>1.000001||y+h>1.000001)
      throw requestError('请在画面内重新框选');
    if(typeof body.note!=='string'||!body.note.trim()||body.note.length>500)throw requestError('请填写 1 到 500 字的修改意见');
    const {width,height}=cached.frame;
    const item={...cached.frame,id:body.token,status:'open',created:new Date().toISOString(),note:body.note.trim(),
      box:{x,y,w,h},pixels:{x:Math.round(x*width),y:Math.round(y*height),w:Math.round(w*width),h:Math.round(h*height)}};
    const file=join(folder,item.id);
    writeFileSync(file+'.jpg',cached.jpeg,{flag:'wx'});
    writeFileSync(file+'.tmp',JSON.stringify(item,null,2),{flag:'wx'});
    renameSync(file+'.tmp',file+'.json');
    frames.delete(body.token);
    return send(res,201,{item});
  } catch(error) {
    return send(res,error.status??500,{error:error.publicMessage??'读取或保存画面失败，请检查工程和本地素材'});
  }
}

// Remote marks refer to the exact submitted MP4, even after latest has changed.
export async function importReviewMark(project,path,version,round,number,comment,movie,meta) {
  const folder=location(project,version);
  if (!uuid.test(comment.id)||!Number.isFinite(comment.time)||comment.time<0||comment.time>=round.duration)
    throw Error('远程反馈时间或编号无效');
  const file=join(folder,comment.id);
  if(lstatSync(file+'.json',{throwIfNoEntry:false}))return;
  const {width,height}=meta;
  const {x,y,w,h}=comment.box;
  const pixels={x:Math.round(x*width),y:Math.round(y*height),w:Math.round(w*width),h:Math.round(h*height)};
  const {stdout}=await promisify(execFile)('ffmpeg',['-v','error','-ss',String(Math.max(0,Math.min(comment.time,round.duration-.06))),'-i',movie,'-vf','scale=1280:1280:force_original_aspect_ratio=decrease','-frames:v','1','-q:v','2','-f','image2pipe','-c:v','mjpeg','-'],{encoding:'buffer',timeout:20000,maxBuffer:8388608});
  if(!stdout.length)throw Error('审片截图提取失败');
  const row={...comment,width,height,pixels,version,duration:round.duration,revision:round.edit,round:number,
    status:'open',clips:revision(path)===round.edit?clipsAt(path,comment.time):[]};
  const tmp=join(folder,randomUUID()+'.tmp');
  writeFileSync(tmp,stdout,{flag:'wx'});
  renameSync(tmp,file+'.jpg');
  writeFileSync(tmp,JSON.stringify(row,null,2),{flag:'wx'});
  renameSync(tmp,file+'.json');
}
