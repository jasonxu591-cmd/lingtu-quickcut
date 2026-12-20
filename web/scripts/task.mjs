import { markProject, taskVideoPreference } from './project-status.mjs';

const [project, state, ...words] = process.argv.slice(2);
try {
  const noteIndex = words.indexOf('--note');
  const stage = noteIndex === -1 ? words : words.slice(0, noteIndex);
  const note = noteIndex === -1 ? undefined : words[noteIndex + 1];
  if (!project || !state || (!stage.length && state !== 'video-model')) {
    throw new Error('用法：npm --prefix web run task -- 归档目录 editing|paused|ready|exported 当前步骤 [--note "剪辑更新"]');
  }
  if (noteIndex !== -1 && (words.length !== noteIndex + 2 || !note?.trim())) {
    throw new Error('请在 --note 后填写一段剪辑更新文字');
  }
  if (state === 'video-model') console.log(JSON.stringify(taskVideoPreference(project)));
  else markProject(project, state, stage.join(' '), { note });
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
