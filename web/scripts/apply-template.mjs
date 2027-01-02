import { reviewProject } from './edit-review.mjs';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve, sep } from 'node:path';
import { root, run, cli } from './common.mjs';
import { trackProject } from './project-status.mjs';
import { readTemplates } from './template-catalog.mjs';

function recordTemplate(output, { id, name, version }) {
  const path = join(output, 'manifest.json');
  let manifest = {};
  try {
    manifest = JSON.parse(readFileSync(path, 'utf8'));
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
  }
  const template = manifest.template;
  if (template?.id === id && template.name === name && template.version === version) return;
  writeFileSync(path, JSON.stringify({ ...manifest, template: { ...template, id, name, version } }, null, 2) + '\n');
}

cli(async () => {
  const templates=readTemplates();
  const [name,source,out]=process.argv.slice(2);
  if(!name||name==='--list'){console.log(templates.map(t=>`${t.name} (${t.id}) — ${t.description}`).join('\n'));return;}
  const matches=templates.filter(t=>[t.id,t.name,...(t.aliases??[])].includes(name));
  if(matches.length!==1)throw new Error(matches.length?'模板名称重复，请使用唯一 id':'找不到模板，请运行 npm --prefix web run template -- --list');
  if(!source||!out)throw new Error('用法：npm --prefix web run template -- 模板名 源工程目录 新输出目录');
  const t=matches[0],entry=resolve(t.dir,t.entry);
  const entryPath = relative(t.dir, entry);
  if (!entryPath || isAbsolute(entryPath) || entryPath === '..' || entryPath.startsWith(`..${sep}`)) {
    throw new Error('模板入口必须位于模板目录内');
  }
  const output = resolve(root, out);
  const flags = process.argv.slice(5);
  const library = existsSync(new URL('./shared-assets/index.mjs', import.meta.url))
    ? await import('./shared-assets/index.mjs') : null;
  if (!library && flags.some(f => f.startsWith('--finish=') || (f.startsWith('--assets') && f !== '--assets=off'))) {
    throw new Error('此安装未包含公共素材库');
  }
  trackProject(output, `应用${t.name}模板`, () => {
    run(process.execPath, [entry, resolve(root, source), output]);
    recordTemplate(output, t);
    library?.templateAssets(output, flags, t);
    reviewProject(output);
  });
});
