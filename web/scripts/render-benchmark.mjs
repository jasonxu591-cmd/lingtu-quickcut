// Compare clean, independent projects. Never render an archive for a benchmark.
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { tmpdir } from 'node:os';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { execFileSync } from 'node:child_process';

const current = fileURLToPath(new URL('.', import.meta.resolve('openfilm/package.json')));
const engines = process.argv[2] ? [resolve(process.argv[2]), current] : [current];
const root = mkdtempSync(join(tmpdir(), 'quickcut-bench-'));
const header = '<!doctype html><meta name="viewport" content="width=1080,height=1920">';
const results = [];
try {
  for (const scenario of ['portrait', 'overlay']) {
    for (const engine of engines) {
      const { version } = JSON.parse(readFileSync(join(engine, 'package.json')));
      const dir = join(root, String(results.length));
      mkdirSync(dir);
      execFileSync('ffmpeg', ['-v','error','-f','lavfi','-i','testsrc2=size=1080x1920:rate=30:duration=4',
        '-f','lavfi','-i','sine=duration=4','-c:v','libx264','-preset','ultrafast','-c:a','aac',join(dir,'clip.mp4')]);
      writeFileSync(join(dir,'clip.vtt'), 'WEBVTT\n\n00:00:00.100 --> 00:00:03.900\n灵途快剪渲染测试\n');
      writeFileSync(join(dir,'card.html'), header + '<body style="margin:0"><div style="background:#568;color:white;font:72px sans-serif">灵途快剪</div><script>window.film={frame(t){document.body.style.transform="translateY("+(100+t*80)+"px)"}}</script></body>');
      writeFileSync(join(dir,'film.html'), header + '<body>' +
        (scenario === 'overlay' ? '<section><iframe id="title" src="card.html#t=0,4"></iframe></section>' : '') +
        '<section><video id="shot" src="clip.mp4#t=0,4"></video></section></body>');
      const { render } = await import(pathToFileURL(join(engine,'plugins/film/lib/render.mjs')));
      const out = join(dir,'out.mp4');
      const start = performance.now();
      const result = await render([dir], { out, fps:30, subtitles:true });
      const seconds = (performance.now()-start)/1000;
      execFileSync('ffmpeg',['-v','error','-xerror','-i',out,'-map','0:v:0','-map','0:a:0','-f','null','-']);
      const [video] = JSON.parse(execFileSync('ffprobe',['-v','error','-select_streams','v:0','-show_streams','-of','json',out])).streams;
      if (+video.nb_frames !== 120 || video.width !== 1080 || video.height !== 1920) throw Error('测试成片规格异常');
      results.push({ scenario, version, seconds:+seconds.toFixed(3), fps:+(120/seconds).toFixed(2), encoder:result.encoder, attempts:result.renderAttempts });
    }
  }
  console.log(JSON.stringify(results));
} finally { rmSync(root,{recursive:true,force:true}); }
