import { mkdirSync, writeFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { cli, root, webRoot, run, probe, openfilm, requireMediaTools } from './common.mjs';
import { build } from './build.mjs';

cli(() => {
  requireMediaTools();
  const dir = join(webRoot,'demo'), assets = join(dir,'assets');
  mkdirSync(assets,{recursive:true});
  const texts = [
    '每天忙碌，也别忘了喝水。',
    '把随行杯放在桌边，工作间隙，轻松补水。',
    '带上它出门，让喝水融入你的日常。',
    '从今天开始，给自己一个喝水的提醒。'
  ];
  let cursor = 0;
  const segments = texts.map((text,i) => {
    const aiff = join(assets,`line-${i}.aiff`), wav = join(assets,`line-${i}.wav`);
    run('say',['-v','Tingting','-r','175','-o',aiff,text]);
    run('ffmpeg',['-hide_banner','-loglevel','error','-y','-i',aiff,'-ar','48000','-ac','1',wav]);
    const length = Number(probe(wav).format.duration);
    const start = Number(cursor.toFixed(3));
    cursor += length;
    return {text,start,end:Number(cursor.toFixed(3)),file:`assets/shot-${i+1}.mp4`,in:0};
  });
  writeFileSync(join(assets,'concat.txt'),texts.map((_,i)=>`file 'line-${i}.wav'`).join('\n'));
  run('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','concat','-safe','0','-i',join(assets,'concat.txt'),'-c:a','pcm_s16le',join(assets,'voiceover.wav')]);
  // Self-generated moving placeholder footage, not customer product footage.
  for (let i=0;i<4;i++) {
    const file = join(assets,`shot-${i+1}.mp4`);
    const bg = ['0x173644','0x39473d','0x324954','0x514231'][i];
    const filter = `drawbox=x=0:y=1050:w=1080:h=870:color=0x111b22:t=fill,drawbox=x=370:y=530:w=340:h=650:color=0xd8e2dd:t=fill,drawbox=x=390:y=490:w=300:h=75:color=0xa4bdaf:t=fill,drawbox=x=415:y=610:w=35:h=460:color=0xffffff@0.25:t=fill,drawbox=x=370:y=920:w=340:h=80:color=0x89aa9b:t=fill,drawbox=x=${80+i*110}:y=1320:w=340:h=8:color=0xd7ff63:t=fill,drawgrid=w=180:h=240:t=1:c=white@0.03,zoompan=z='1.0+0.0003*on':x='iw/2-iw/zoom/2':y='ih/2-ih/zoom/2':d=1:s=1080x1920:fps=30`;
    run('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i',`color=c=${bg}:s=1080x1920:r=30`,'-vf',filter,'-t',String(segments[i].end-segments[i].start+0.15),'-an','-c:v','libx264','-preset','ultrafast','-crf','24','-pix_fmt','yuv420p',file]);
  }
  run('ffmpeg',['-hide_banner','-loglevel','error','-y','-f','lavfi','-i','sine=frequency=220:sample_rate=48000','-t',String(cursor+1),'-af',"tremolo=f=2:d=0.25,volume=6",join(assets,'music.wav')]);
  const config = {title:'让喝水成为日常',badge:'MVP · 流程演示',cta:'从一杯水开始 →',disclaimer:'合成占位素材 · 本机演示配音 · 非真实商品广告',width:1080,height:1920,voiceover:'assets/voiceover.wav',music:'assets/music.wav',segments};
  writeFileSync(join(dir,'project.json'),JSON.stringify(config,null,2));
  writeFileSync(join(dir,'script.txt'),texts.join('\n'));
  const output = process.argv[2] ?? (existsSync(join(webRoot,'output/demo/film.html')) ? `web/output/demo-${Date.now()}` : 'web/output/demo');
  const out = build(join(dir,'project.json'),join(root,output));
  console.log('开始 OpenFilm 技术检查与带字幕渲染……');
  openfilm(['look'],out);
  openfilm(['render','--subtitles'],out);
  run(process.execPath,[join(webRoot,'scripts/verify.mjs'),out]);
});
