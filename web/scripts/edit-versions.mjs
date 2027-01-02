import { openSync, closeSync, readSync, readlinkSync, constants, cpSync, existsSync, lstatSync, mkdirSync, mkdtempSync, readdirSync, readFileSync,
  renameSync, rmSync, utimesSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, relative, sep } from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { preflight } from './edit-review.mjs';

// Store independent copies outside latest. OpenFilm history alone can disappear
// when a template replaces latest and does not cover all generated media.
export function directory(path) {
  if (!existsSync(path)) mkdirSync(path);
  if (!lstatSync(path).isDirectory()) throw Error('工程目录不可用：' + basename(path));
  return path;
}
function store(path) {
  const grouped = basename(path) !== 'latest' || basename(dirname(path)) === 'latest';
  const edit = grouped ? dirname(dirname(path)) : dirname(path);
  const key = createHash('sha256').update(relative(edit,path).split(sep).join('/')).digest('hex');
  return directory(join(directory(join(edit,'.quickcut-history')),key));
}
function include(name) {
  return !['.openfilm','film-review.json','verification.json','.DS_Store'].includes(name);
}
function copy(from,to) {
  cpSync(from,to,{ recursive:true, mode:constants.COPYFILE_FICLONE, verbatimSymlinks:true,
    filter:file => file === from || include(relative(from,file).split(sep)[0]) });
}
// Check saved files by content, so copying an archive to another disk preserves history.
// For live edits use file identity and timestamps to avoid reading all footage on each poll.
export function revision(path, byContent = false) {
  const buffer = byContent && Buffer.allocUnsafe(1024*1024);
  const hash = createHash('sha256');
  function visit(dir) {
    for (const name of readdirSync(dir).sort()) {
      if (dir === path && !include(name)) continue;
      const file = join(dir,name);
      const stat = lstatSync(file);
      if (stat.isDirectory()) visit(file);
      else if (!byContent) hash.update(JSON.stringify([relative(path,file),stat.size,stat.mtimeMs,stat.ino]));
      else {
        hash.update(JSON.stringify([relative(path,file).split(sep).join('/'),stat.size]));
        if (stat.isSymbolicLink()) hash.update(readlinkSync(file));
        else {
          if (!stat.isFile()) throw Error('无法保存特殊文件：'+name);
          const fd = openSync(file,'r');
          try {
            let n;
            while ((n = readSync(fd,buffer,0,buffer.length,null))) hash.update(buffer.subarray(0,n));
          } finally { closeSync(fd); }
        }
      }
    }
  }
  visit(path);
  return hash.digest('hex');
}
const valid = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;
export function history(path) {
  const base = store(path);
  return readdirSync(base).filter(id => valid.test(id)).map(id =>
    JSON.parse(readFileSync(join(base,id,'snapshot.json')))).sort((a,b) => b.created.localeCompare(a.created));
}
export function save(path,label) {
  const base = store(path);
  const id = randomUUID();
  const tmp = mkdtempSync(join(base,'.saving-'));
  try {
    const before = revision(path);
    const data = join(tmp,'files');
    copy(path,data);
    if (before !== revision(path)) throw Error('保存期间工程有变化，请重新保存');
    const item = { id,label,created:new Date().toISOString(),digest:revision(data,true) };
    writeFileSync(join(tmp,'snapshot.json'),JSON.stringify(item));
    renameSync(tmp,join(base,id));
    return item;
  } finally { rmSync(tmp,{force:true,recursive:true}); }
}

export async function restore(path,id,expected) {
  const item = history(path).find(row => row.id === id);
  if (!valid.test(id) || !item) throw Error('找不到该工程版本');
  const source = join(store(path),id,'files');
  if (revision(source,true) !== item.digest) throw Error('历史文件发生变化，已停止恢复');
  const tmp = mkdtempSync(join(dirname(path),'.restore-'));
  const next = join(tmp,'next'), old = join(tmp,'old');
  try {
    copy(source,next);
    if (!lstatSync(join(next,'film.html')).isFile()) throw Error('快照缺少有效时间线');
    if (revision(path) !== expected) throw Error('当前工程有变化，请重新查询版本');
    const backup = save(path,'恢复前自动保存');
    if (revision(path) !== expected) throw Error('备份期间工程有变化，请重新查询版本');
    renameSync(path,old);
    try {
      renameSync(next,path);
      if (existsSync(join(old,'.openfilm'))) renameSync(join(old,'.openfilm'),join(path,'.openfilm'));
      await preflight(path);
      const now = new Date();
      utimesSync(join(path,'film.html'),now,now);
    } catch (error) {
      if (existsSync(join(path,'.openfilm'))) renameSync(join(path,'.openfilm'),join(old,'.openfilm'));
      if (existsSync(path)) renameSync(path,next);
      renameSync(old,path);
      throw error;
    }
    rmSync(old,{recursive:true});
    return { restored:id, label:item.label, backup:backup.id };
  } finally {
    // Keep the original accessible even if a filesystem error interrupted rollback.
    if (!existsSync(old)) rmSync(tmp,{recursive:true,force:true});
  }
}
