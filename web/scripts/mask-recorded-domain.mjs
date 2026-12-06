// Hide the observed account domain inside the original screen recording, in source time.
import { readFileSync, writeFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { root, cli } from './common.mjs';

cli(() => {
  const project=resolve(root,process.argv[2]);
  const detections=JSON.parse(readFileSync(resolve(root,process.argv[3]),'utf8'));
  const manifest=JSON.parse(readFileSync(join(project,'manifest.json'),'utf8'));
  if(!detections.length) throw new Error('没有域名位置识别结果');
  const samplingFps=Number(process.argv[4] ?? 2);
  if(!(samplingFps>0))throw new Error('OCR 采样帧率必须大于零');
  const observations=detections.map(r=>({time:(r.frame-1)/samplingFps,matches:r.matches}));
  const clusters=[];
  for(const observation of observations)for(const box of observation.matches){
    const cx=box.x+box.width/2,cy=box.y+box.height/2;
    let cluster=clusters.find(c=>Math.abs(c.cx-cx)<.12&&Math.abs(c.cy-cy)<.1);
    if(!cluster){cluster={cx,cy,observations:[]};clusters.push(cluster);}
    cluster.observations.push({time:observation.time,box});
  }
  const regions=clusters.map(cluster=>{
  const boxes=cluster.observations.map(r=>r.box);
  const x=Math.max(0,Math.min(...boxes.map(b=>b.x))-.015);
  const y=Math.max(0,Math.min(...boxes.map(b=>b.y))-.02);
  const right=Math.min(1,Math.max(...boxes.map(b=>b.x+b.width))+.025);
  const bottom=Math.min(1,Math.max(...boxes.map(b=>b.y+b.height))+.02);
  // Extend observations to cover cursor zooms and OCR misses around each sighting.
  const windows=[];
  for(const observation of cluster.observations){
    const from=Math.max(0,observation.time-4),to=Math.min(manifest.sourceDuration,observation.time+4);
    const last=windows.at(-1);
    if(last&&from<=last[1]+1)last[1]=Math.max(last[1],to);else windows.push([from,to]);
  }
  const box={left:40+x*1840,top:106+y*(1840*2160/3320),width:(right-x)*1840,height:(bottom-y)*(1840*2160/3320)};
  return {box,windows,observations:cluster.observations};
  });
  writeFileSync(join(project,'domain-mask.html'),`<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0}.mask{position:absolute;background:#fff;border-radius:4px}</style></head><body>${regions.map(({box},i)=>`<div class="mask" id="mask-${i}" style="left:${box.left}px;top:${box.top}px;width:${box.width}px;height:${box.height}px"></div>`).join('')}<script>
  const cuts=${JSON.stringify(manifest.cuts)},regions=${JSON.stringify(regions)};window.film={duration:${manifest.duration},frame(t){const cut=cuts.find(c=>t>=c.at&&t<c.at+c.length);const source=cut?cut.from+t-cut.at:-1;regions.forEach((region,i)=>{const el=document.querySelector('#mask-'+i);let near=region.observations.filter(o=>Math.abs(o.time-source)<=4);if(!near.length){const nearest=region.observations.reduce((a,b)=>Math.abs(a.time-source)<Math.abs(b.time-source)?a:b);if(Math.abs(nearest.time-source)<=4)near=[nearest];}el.style.display=near.length?'block':'none';if(!near.length)return;const boxes=near.map(o=>o.box),x=Math.max(0,Math.min(...boxes.map(b=>b.x))-.015),y=Math.max(0,Math.min(...boxes.map(b=>b.y))-.02),right=Math.min(1,Math.max(...boxes.map(b=>b.x+b.width))+.025),bottom=Math.min(1,Math.max(...boxes.map(b=>b.y+b.height))+.02);Object.assign(el.style,{left:(40+x*1840)+'px',top:(106+y*(1840*2160/3320))+'px',width:((right-x)*1840)+'px',height:((bottom-y)*(1840*2160/3320))+'px'});});}};</script></body></html>`);
  const filmPath=join(project,'film.html');
  let film=readFileSync(filmPath,'utf8');
  if(!film.includes('id="recorded-domain-mask"'))film=film.replace('<section><video',`<section><iframe id="recorded-domain-mask" src="domain-mask.html#t=0,${manifest.duration}"></iframe></section>\n    <section><video`);
  writeFileSync(filmPath,film);
  manifest.recordedDomainMask={method:'local Vision OCR with spatially grouped source-time windows',observationCount:observations.length,regions};
  writeFileSync(join(project,'manifest.json'),JSON.stringify(manifest,null,2));
  console.log(JSON.stringify(manifest.recordedDomainMask,null,2));
});
