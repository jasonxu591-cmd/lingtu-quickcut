import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { projectCovers } from './project-covers.mjs';
import { submitDelivery } from './delivery-submit.mjs';

const folder = mkdtempSync(join(tmpdir(), 'quickcut-submit-'));
after(() => rmSync(folder, { recursive: true, force: true }));
const videos = ['a.mp4', 'b.mp4'].map(file => {
  const dir = join(folder, file[0]);
  mkdirSync(dir);
  const path = join(dir, file);
  writeFileSync(path, file);
  const copy = `标题 ${file}\n\n正文\n#标签`;
  writeFileSync(join(dir, '发布方案.md'), '## 抖音\n```text\n' + copy + '\n```\n');
  writeFileSync(join(dir, '封面-' + file[0] + '.jpg'), 'image');
  const [cover] = projectCovers(dir);
  return { path, revision: statSync(path).mtimeMs, cover: cover.id, coverRevision: cover.revision, platform: '抖音', copy };
});
const input = { target: 'https://create.ailingtu.cn/delivery/project/abc123def456', videos, key: 'test', workspace: '123' };
const resolveVideo = video => video.path;

test('uploads each selected file before submitting one batch in the same workspace', async () => {
  const calls = [];
  const result = await submitDelivery(input, resolveVideo, async (url, options) => {
    if (url.endsWith('/check')) {
      assert.equal(JSON.parse(options.body).videos.length, 2);
      return Response.json({ matches: [] });
    }
    calls.push({ url, ...options });
    return Response.json(url.endsWith('/media') ? { id: String(calls.length) } : { ok: true });
  });
  assert.deepEqual(result, { ok: true });
  assert.deepEqual(calls.map(call => call.url), ['media', 'media', 'media', 'media', 'batches'].map(route =>
    'https://create.ailingtu.cn/api/agent/delivery/' + route));
  for (const call of calls) {
    assert.equal(call.headers.Authorization, 'Bearer test');
    assert.equal(call.headers['X-Organization-Id'], '123');
    assert.equal(call.redirect, 'error');
  }
  assert.deepEqual(calls.slice(0, 4).map(call => call.body.get('file').name), ['a.mp4', '封面-a.jpg', 'b.mp4', '封面-b.jpg']);
  assert.deepEqual(JSON.parse(calls[4].body), {
    id: 'abc123def456', items: [
      { kind: 'video', files: ['1', '2'], copy: videos[0].copy },
      { kind: 'video', files: ['3', '4'], copy: videos[1].copy },
    ],
  });
});

test('checks all files and target before uploading', async () => {
  let calls = 0;
  for (const change of [
    { videos: [videos[0], { ...videos[1], cover: videos[0].cover }] },
    { videos: [videos[0], { ...videos[1], coverRevision: 'old' }] },
    { videos: [videos[0], { ...videos[1], copy: videos[0].copy }] },
    { videos: [videos[0], { ...videos[1], copy: '' }] },
    { target: 'https://example.org/delivery/project/abc123def456' },
    { videos: Array(101).fill(videos[0]) },
    { videos: [videos[0], videos[0]] },
    { videos: [videos[0], { ...videos[1], revision: 0 }] },
  ]) {
    const result = await submitDelivery({ ...input, ...change }, resolveVideo, () => calls++);
    assert.ok(result.error);
  }
  assert.equal(calls, 0);
});

test('failed upload never submits a partial batch', async () => {
  let calls = 0;
  const result = await submitDelivery(input, resolveVideo, async url =>
    url.endsWith('/check') ? Response.json({ matches: [] }) : ++calls === 1 ? Response.json({ id: '1' }) : new Response(null, { status: 413 }));
  assert.match(result.error, /未提交批次/);
  assert.equal(calls, 2);
});

test('conflict and connection loss require checking the delivery page without retrying', async () => {
  for (const conflict of [true, false]) {
    let calls = 0;
    const result = await submitDelivery({ ...input, target: 'abc123def456' }, resolveVideo, async url => {
      if (url.endsWith('/check')) return Response.json({ matches: [] });
      calls++;
      if (url.endsWith('/media')) return Response.json({ id: String(calls) });
      if (conflict) return new Response(null, { status: 409 });
      throw new Error('timeout');
    });
    assert.equal(result.uncertain, true);
    assert.equal(calls, 5);
  }
});

test('copy correction only updates the original work and never falls back to a batch', async () => {
  const update = { no: 1, file: '11111111-1111-4111-8111-111111111111', previousCopy: 'old' };
  const single = { ...input, videos: [videos[0]], update };
  const urls = [];
  const request = async (url, options) => {
    urls.push(url);
    assert.deepEqual(JSON.parse(options.body), { id: 'abc123def456', ...update, copy: videos[0].copy });
    return Response.json({ ok: true, changed: true });
  };
  assert.ok((await submitDelivery({ ...input, update }, resolveVideo, request)).error);
  assert.ok((await submitDelivery({ ...single, update: {} }, resolveVideo, request)).error);
  assert.deepEqual(await submitDelivery(single, resolveVideo, request), { ok: true, changed: true });
  assert.deepEqual(urls, ['https://create.ailingtu.cn/api/agent/delivery/copy']);
});

test('skips only matched videos and never posts an empty batch', async () => {
  const match = { index: 0, no: 5, time: '2026-12-17T10:00:00Z', file: '11111111-1111-4111-8111-111111111111' };
  const uploads = [];
  const mock = async (url, {body}) => {
    if (url.endsWith('/check')) {
      const [v] = JSON.parse(body).videos;
      assert.equal(v.size, 5);
      assert.match(v.sha256, /^[a-f0-9]{64}$/);
      return Response.json({matches:[match]});
    }
    if (url.endsWith('/media')) return Response.json({id:String(uploads.push(body.get('file').name))});
    assert.equal(JSON.parse(body).items.length, 1);
    return Response.json({ok:true});
  };
  const result = await submitDelivery(input, resolveVideo, mock);
  assert.equal(result.submitted, 1);
  assert.equal(result.skipped[0].no, 5);
  assert.deepEqual(uploads, ['b.mp4','封面-b.jpg']);
  const single = await submitDelivery({...input, videos:videos.slice(0,1)}, resolveVideo, mock);
  assert.equal(single.submitted, 0);
  assert.equal(uploads.length, 2);
});

test('check failures stop uploads and a server duplicate is definitive', async () => {
  let count = 0;
  const failed = await submitDelivery(input, resolveVideo, async () => { count++; return new Response(null,{status:404}); });
  assert.ok(failed.error);
  assert.equal(count,1);
  const result = await submitDelivery(input, resolveVideo, async url => {
    if (url.endsWith('/check')) return Response.json({ matches: [] });
    if (url.endsWith('/media')) return Response.json({id:String(count++)});
    return Response.json({code:'DUPLICATE_VIDEO'},{status:409});
  });
  assert.match(result.error,/整批未提交/);
  assert.ok(!result.uncertain);
});

test('recall cannot be combined with uploads and sends only the exact target', async () => {
  const recall = {no:5,file:'11111111-1111-4111-8111-111111111111'};
  const mock = async (url, {body}) => {
    assert.ok(url.endsWith('/recall'));
    assert.deepEqual(JSON.parse(body),{id:'abc123def456',...recall});
    return Response.json({ok:true,no:5,remaining:4});
  };
  assert.ok((await submitDelivery({...input,recall},resolveVideo,mock)).error);
  assert.equal((await submitDelivery({...input, videos:undefined,recall},resolveVideo,mock)).remaining,4);
});

test('read-only check never uploads, including when there are no matches', async () => {
  const result = await submitDelivery({...input,checkOnly:true},resolveVideo,async url => {
    assert.ok(url.endsWith('/check'));
    return Response.json({matches:[]});
  });
  assert.deepEqual(result,{ok:true,submitted:0,matches:[],newVideos:2});
});

test('identical bytes at another path are rejected before network access', async () => {
  const path = join(folder,'a','renamed.mp4');
  writeFileSync(path,'a.mp4');
  const renamed = {...videos[0],path,revision:statSync(path).mtimeMs};
  const result = await submitDelivery({...input,videos:[videos[0],renamed]},resolveVideo,async () => assert.fail());
  assert.match(result.error,/内容相同/);
});

test('审片交付锁定确认的 MP4，先查重，仅上传封面并使用原审片编号',async()=>{
  const {createHash}=await import('node:crypto');
  const review={id:'review-id',revision:5,sha256:createHash('sha256').update('a.mp4').digest('hex')};
  const request={...input,videos:videos.slice(0,1),review};
  const calls=[];
  const result=await submitDelivery(request,resolveVideo,async(url,args)=>{
    calls.push(url.split('/').pop());
    assert.equal(args.headers['X-Organization-Id'],'123');
    if(url.endsWith('/check'))return Response.json({matches:[]});
    if(url.endsWith('/media')){
      assert.equal(args.body.get('file').type,'image/jpeg');
      return Response.json({id:'cover'});
    }
    assert.deepEqual(JSON.parse(args.body),{action:'deliver',id:review.id,revision:5,target:'abc123def456',cover:'cover',copy:videos[0].copy});
    return Response.json({ok:true});
  });
  assert.deepEqual(result,{ok:true});
  assert.deepEqual(calls,['check','media','reviews']);
  const changed=await submitDelivery({...request,videos:videos.slice(1)},resolveVideo,async()=>assert.fail('不可上传未确认版'));
  assert.match(changed.error,/确认版不一致/);
});
