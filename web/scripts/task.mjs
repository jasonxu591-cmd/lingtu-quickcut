import { listProjects, markProject, taskDirectory, taskModelPreference } from './project-status.mjs';

const [project, state, ...words] = process.argv.slice(2);
if (project === '--list' && state === undefined) {
  const { editTaskEntries } = await import('../dashboard/video-jobs.js');
  const { reviewSummary } = await import('./private-review.mjs');
  const tasks = editTaskEntries(listProjects({ refresh: true }));
  console.log(JSON.stringify(tasks.map(({ project, title, state, version, exportedFile }) => ({
    id: project.id, title, state, stage: project.stage, updatedAt: project.updatedAt,
    screen: reviewSummary(project.id,version?.id), version: version?.id, revision: version?.updatedAt, exportedFile,
  }))));
} else {
  const route = ['video-preview', 'video-submit', 'video-status'].includes(state);
  const readModel = ['video-model', 'image-model'].includes(state);
  try {
    const noteIndex = words.indexOf('--note');
    const stage = noteIndex === -1 ? words : words.slice(0, noteIndex);
    const note = noteIndex === -1 ? undefined : words[noteIndex + 1];
    if (!project || !state || (!stage.length && !readModel && !['history','audit','feedback'].includes(state))) {
      throw new Error('用法：npm --prefix web run task -- 归档目录 screen|feedback|history|draft|audit|video-model|image-model|video-preview 输入文件|video-submit 请求编号 算力上限|video-status 请求编号 或 editing|paused|ready|exported 当前步骤 [--note "剪辑更新"]');
    }
    if (noteIndex !== -1 && (words.length !== noteIndex + 2 || !note?.trim())) {
      throw new Error('请在 --note 后填写一段剪辑更新文字');
    }
    if (['history','draft','audit','ready','feedback','screen'].includes(state)) {
      const { editTool,ready } = await import('./edit-tools.mjs');
      if (state === 'ready') await ready(project,stage.join(' '),note);
      else console.log(JSON.stringify(await editTool(project,state,words)));
    } else if (state === 'video-model' || route) {
      const { routedPreference, runRoute } = await import('./video-routing.mjs');
      const dir = taskDirectory(project);
      const spec = routedPreference(dir, taskModelPreference(dir, 'video-model'));
      console.log(JSON.stringify(route ? await runRoute(dir, spec, state, words) : spec));
    } else if (readModel) console.log(JSON.stringify(taskModelPreference(project, state)));
    else markProject(project, state, stage.join(' '), { note });
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
