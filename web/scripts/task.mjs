import { listProjects, markProject, taskDirectory, taskModelPreference } from './project-status.mjs';

const [project, state, ...words] = process.argv.slice(2);
if (project === '--list' && state === undefined) {
  const { editTaskEntries } = await import('../dashboard/video-jobs.js');
  const tasks = editTaskEntries(listProjects({ refresh: true }));
  console.log(JSON.stringify(tasks.map(({ project, title, state, version, exportedFile }) => ({
    id: project.id, title, state, stage: project.stage, updatedAt: project.updatedAt,
    version: version?.id, revision: version?.updatedAt, exportedFile,
  }))));
} else {
  const route = ['video-preview', 'video-submit', 'video-status'].includes(state);
  const readModel = ['video-model', 'image-model'].includes(state);
  try {
    const noteIndex = words.indexOf('--note');
    const stage = noteIndex === -1 ? words : words.slice(0, noteIndex);
    const note = noteIndex === -1 ? undefined : words[noteIndex + 1];
    if (!project || !state || (!stage.length && !readModel)) {
      throw new Error('用法：npm --prefix web run task -- 归档目录 video-model|image-model|video-preview 输入文件|video-submit 请求编号 算力上限|video-status 请求编号 或 editing|paused|ready|exported 当前步骤 [--note "剪辑更新"]');
    }
    if (noteIndex !== -1 && (words.length !== noteIndex + 2 || !note?.trim())) {
      throw new Error('请在 --note 后填写一段剪辑更新文字');
    }
    if (state === 'video-model' || route) {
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
