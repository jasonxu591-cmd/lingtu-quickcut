import { markProject } from './project-status.mjs';

const [project, state, ...stage] = process.argv.slice(2);
try {
  if (!project || !state || !stage.length) {
    throw new Error('用法：npm --prefix web run task -- 归档目录 editing|paused|review|exported 当前步骤');
  }
  markProject(project, state, stage.join(' '));
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
