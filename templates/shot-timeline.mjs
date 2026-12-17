// Shared by template generators only. Generated projects stay self-contained.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { clipSpan, kindOf, readFilmFile } from '../web/node_modules/openfilm/plugins/film/lib/film-doc.mjs';

const ms = seconds => Math.round(seconds * 1000);

// Round shared boundaries once, before subtraction, as Studio stores milliseconds.
export function pageShots(folder, scenes, duration, page) {
  if (!Array.isArray(scenes) || !scenes.length) throw Error('请提供完整分镜');
  let cursor = 0;
  const shots = scenes.map(({start,end}, index) => {
    const from = ms(start), to = ms(end);
    if (![start,end].every(Number.isFinite) || from !== cursor || to <= from) {
      throw Error(`第 ${index+1} 镜时间无效，分镜须从零开始且首尾相接`);
    }
    cursor = to;
    return { id: 'shot-' + String(index+1).padStart(3,'0'), index, at: from/1000, length: (to-from)/1000 };
  });
  if (cursor !== ms(duration)) throw Error('分镜未覆盖完整时长');
  return shots.map(shot => {
    const { id, at, length } = shot;
    writeFileSync(join(folder, id+'.html'), page(shot));
    return `<iframe id="${id}" src="${id}.html#t=0,${length}" at="${at}"></iframe>`;
  }).join('\n');
}

export function canvasTracks(folder, config) {
  const head = '<!doctype html><html><head><meta charset="utf-8"><style>body{margin:0;overflow:hidden}canvas{display:block;width:100%;height:100vh}</style></head>';
  const page = attrs => head + `<body ${attrs}><canvas width="1920" height="1080"></canvas><script type="module" src="animation.js"></script></body></html>`;
  const clips = pageShots(folder, config.scenes, config.duration, ({index,at,length}) =>
    page(`data-shot="${index}" data-start="${at}" data-length="${length}"`));
  writeFileSync(join(folder,'overlay.html'), page('data-overlay'));
  return `<section><iframe id="overlay" src="overlay.html#t=0,${config.duration}"></iframe></section>
<section>${clips}</section>`;
}

// Snapshot of the generated timeline, never read back over a user's Studio edits.
export function indexShots(folder, { match, count, scenes } = {}) {
  const { doc, problems } = readFilmFile(readFileSync(join(folder,'film.html'),'utf8'));
  if (!doc) throw Error('无法读取模板时间线 ' + problems.join(' '));
  const hasMedia = doc.tracks.some(row => row.clips.some(c => ['video','still'].includes(kindOf(c))));
  const shots = [];
  for (const [track, row] of doc.tracks.entries()) {
    for (const clip of row.clips) {
      if (match && !match.test(clip.id)) continue;
      if (!match && (hasMedia ? !['video','still'].includes(kindOf(clip)) : kindOf(clip) !== 'page')) continue;
      const start = clip.at ?? 0;
      const end = clip.time?.length === 2 ? ms(start + clipSpan(clip).length)/1000 : null;
      const scene = scenes?.[shots.length];
      shots.push({ id:clip.id, track:track+1, start, end, src:clip.src, sceneId:scene?.id, type:scene?.type });
    }
  }
  if (count !== undefined && shots.length !== count) throw Error('时间线镜头数量与分镜不一致');
  writeFileSync(join(folder,'shot-index.json'), JSON.stringify(shots,null,2)+'\n');
}
