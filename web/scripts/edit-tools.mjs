import { basename, join, relative, sep } from 'node:path';
import { lstatSync, readFileSync } from 'node:fs';
import { archivedProject, taskDirectory, sectionDirectory, findFilms, trackProject, markProject, listProjects } from './project-status.mjs';
import { preflight } from './edit-review.mjs';
import { directory, history, revision, save, restore } from './edit-versions.mjs';

function targets(input) {
  const project = archivedProject(input) ?? taskDirectory(input);
  const edit = sectionDirectory(project,'edit');
  if (!edit) throw Error('归档缺少剪辑工程');
  const films = findFilms(project).map(({path}) => ({ path, version:relative(edit,path) }));
  if (!films.length) throw Error('未找到剪辑工程');
  for (const {path,version} of films) {
    if (!lstatSync(join(path,'film.html')).isFile() ||
        (version && !lstatSync(path).isDirectory()) ||
        (version.startsWith('latest'+sep) && !lstatSync(join(edit,'latest')).isDirectory())) throw Error('请检查工程路径');
  }
  return { project,films };
}
function current(version) { return version === 'latest' || version.startsWith('latest'+sep); }

export async function ready(input,stage,note) {
  const { project,films } = targets(input);
  for (const {path} of films) console.log(JSON.stringify(await preflight(path)));
  for (const {path,version} of films) {
    if (current(version)) console.log(JSON.stringify({ version, snapshot:save(path,note ?? stage) }));
  }
  markProject(project,'ready',stage,{note});
}

export async function editTool(input,action,words) {
  const { project,films } = targets(input);
  const i = words.indexOf('--version');
  const choice = i < 0 ? undefined : words.splice(i,2)[1];
  const film = i < 0 && films.length === 1 ? films[0] : films.find(f => f.version === choice);
  if (!film || !current(film.version)) throw Error('请用 --version 指定当前工程：'+films.map(f=>f.version).join('、'));
  const {path,version} = film;
  const [arg,flag,token] = words;
  if (action === 'screen') {
    const { review } = await import('./private-review.mjs');
    if(!['plan','sync','create','revise','revoke','preview','deliver'].includes(arg)||words.length!==1)
      throw Error('screen plan|sync|create|revise|revoke|preview|deliver，参数从标准输入传入 JSON');
    const options=['sync','plan'].includes(arg)?{}:JSON.parse(readFileSync(0,'utf8'));
    return review(basename(project),version,{...options,action:arg});
  }
  if (action === 'feedback') {
    const {feedbackCommand}=await import('./frame-feedback.mjs');
    return feedbackCommand(project,path,version,words);
  }
  if (action === 'history') {
    if (!words.length || arg === 'list') return { version, revision:revision(path), versions:history(path) };
    if (arg === 'save' && words.length === 2 && flag.trim()) return save(path,flag);
    if (arg !== 'restore' || words.length !== 3) throw Error('history list | save 名称 | restore 快照ID 当前revision');
    if (token !== revision(path)) throw Error('当前工程有变化，请重新查询版本');
    if (!history(path).some(entry=>entry.id===flag)) throw Error('找不到该工程版本');
    return trackProject(path,'恢复工程',async () => {
      const restored = await restore(path,flag,token);
      markProject(project,'ready','已恢复，请重新预览',{note:'恢复工程 '+restored.label+'（'+flag+'），请重新预览'});
      return restored;
    },{exclusive:true,persist:false});
  }
  if (action === 'audit') {
    const report = join(path,'film-review.json');
    return { version, timeline:await preflight(path), lastExport:lstatSync(report,{throwIfNoEntry:false}) ?
      JSON.parse(readFileSync(report)) : null };
  }
  if (!['capcut','jianying'].includes(arg) || !(words.length === 1 || (words.length === 3 && flag === '--confirm'))) {
    throw Error('draft jianying|capcut [--confirm 确认码]');
  }
  const task = listProjects({refresh:true}).find(p => p.id === basename(project));
  if (!task || task.editTaskDeleted || !['ready','exported'].includes(task.state)) throw Error('请先将当前工程交付预览');
  const code = arg+'-'+revision(path);
  const check = await preflight(path);
  if (code !== arg+'-'+revision(path)) throw Error('检查期间工程已变更，请重新预览');
  if (words.length === 1) return { version,format:arg,confirmation:code,check,notice:'确认当前预览后导出。代码动画可能转为视频。' };
  if (code !== token) throw Error('确认码已过期，请重新预览当前工程');
  return trackProject(path,'导出可编辑草稿',async progress => {
    const { exportDraft } = await import('./draft-export.mjs');
    const root = directory(join(directory(join(project,'03-交付')),'latest'));
    const parent = version === 'latest' ? root : directory(join(root,basename(path)));
    const folder = directory(join(parent,arg === 'jianying' ? '剪映草稿' : 'CapCut草稿'));
    if (arg+'-'+revision(path) !== code) throw Error('工程已变更，请重新确认');
    const result = await exportDraft(path,folder,version === 'latest' ? basename(project).slice(9) : basename(path),arg,progress);
    if (arg+'-'+revision(path) !== code) throw Error('导出期间工程发生变化，请重新复核草稿：'+result.dir);
    return result;
  },{activeState:'exporting',exclusive:true,persist:false});
}
