import { cpSync, existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve, sep } from 'node:path';
import { kindOf, readFilmFile } from '../web/node_modules/openfilm/plugins/film/lib/film-doc.mjs';
import { indexShots } from './shot-timeline.mjs';

export function checkDestination(source, output) {
  if ((output + sep).startsWith(source + sep) || (existsSync(output) && readdirSync(output).length))
    throw Error('请使用源工程外的空输出目录');
}

// Keep original shot timing, audio and framing. Unknown pages may contain
// baked-in text or animation, so require a clean base instead of deleting them.
export function applyLiveAction(template, source, output) {
  if (!source || !output) throw Error('请提供源工程和空输出目录');
  source = resolve(source);
  output = resolve(output);
  checkDestination(source, output);
  const read = name => readFileSync(join(source, name), 'utf8');
  const viewport = /<meta\b[^>]*\bname=["']viewport["'][^>]*>/i;
  const film = read('film.html')
    .replace(/<iframe\b(?=[^>]*\bid=["'](?:overlay|gesture-title|winter-caption|commute-layer|outdoor-demo-overlay)["'])[^>]*>\s*<\/iframe>/gi, '')
    .replace(/<track\b[^>]*>(?:\s*<\/track>)?/gi, '')
    .replace(/<section\b[^>]*>\s*<\/section>/gi, '')
    .replace(viewport, `<meta name="viewport" content="width=${template.layout?.width ?? 1080}, height=${template.layout?.height ?? 1920}">`)
    .replace(/<\/head>/i, '<style>body>section>:is(video,img){object-fit:cover}</style></head>');
  if (!viewport.test(film) || /<iframe\b/i.test(film))
    throw Error('请用带画幅配置的实拍基础工程，先核对并移除自定义页面或动画层');
  const { doc, problems } = readFilmFile(film);
  if (!doc || problems.length) throw Error('请检查实拍时间线 ' + problems.join(' '));
  const shots = doc.tracks.flatMap(row => row.clips).filter(c => ['video','still'].includes(kindOf(c)));
  if (!shots.length || shots.some(c => c.time?.length !== 2)) throw Error('请为实拍镜头标明入出点');
  const manifest = existsSync(join(source,'manifest.json')) ? JSON.parse(read('manifest.json')) : {};
  cpSync(source,output,{recursive:true,filter:p=>p!==join(source,'.openfilm') && p!==join(source,'subtitles.srt')});
  writeFileSync(join(output,'film.html'),film);
  indexShots(output);
  const {id,name,version,layout,storyboard} = template;
  writeFileSync(join(output,'manifest.json'),JSON.stringify({
    ...manifest, ...layout, template:{id,name,version}, storyboard, cuesCount:0, shotsCount:shots.length
  },null,2)+'\n');
}
