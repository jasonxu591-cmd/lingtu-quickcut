import { execFileSync } from 'node:child_process';
import { existsSync, realpathSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { PROJECT_DIR } from 'openfilm/kernel/project-folder';
import { cli, openfilm, requireMediaTools, root, run, webRoot } from './common.mjs';
import { trackProject } from './project-status.mjs';

function projectFolder(folder) {
  const path = resolve(root, folder);
  if (!existsSync(path) || !statSync(path).isDirectory()) {
    throw new Error(`预览需要已有的剪辑工程目录：${path}`);
  }
  for (let dir = path; dir !== dirname(dir); dir = dirname(dir)) {
    if (existsSync(join(dir, 'film.html'))) return realpathSync(dir);
  }
  throw new Error(`找不到剪辑工程的 film.html：${path}`);
}

function focusChromeProject(projectUrl) {
  if (process.platform !== 'darwin') return false;

  // Compare the project route, because Chrome tabs can carry different Studio sign-in keys.
  const script = `
on run argv
  set projectURL to item 1 of argv
  if application id "com.google.Chrome" is not running then return false
  with timeout of 5 seconds
    tell application id "com.google.Chrome"
      repeat with chromeWindow in windows
        repeat with tabIndex from 1 to count of tabs of chromeWindow
          set tabURL to URL of tab tabIndex of chromeWindow
          if tabURL is not missing value then
            if tabURL is projectURL or tabURL starts with (projectURL & "?") or tabURL starts with (projectURL & "#") then
              set active tab index of chromeWindow to tabIndex
              set minimized of chromeWindow to false
              set index of chromeWindow to 1
              activate
              return true
            end if
          end if
        end repeat
      end repeat
    end tell
  end timeout
  return false
end run`;
  try {
    return execFileSync('/usr/bin/osascript', ['-e', script, projectUrl.href], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 7000,
    }).trim() === 'true';
  } catch {
    console.error('无法检查 Chrome 中已打开的 Studio 标签页，将使用默认浏览器打开工程。');
    return false;
  }
}

cli(async () => {
  const [command = 'open', ...words] = process.argv.slice(2);
  if (command !== 'open') {
    const help = words.find(word => word === '-h' || word === '--help');
    if (help) return openfilm([command, help], webRoot);
    const [folder, ...args] = words;
    const path = resolve(root, folder ?? 'web/output/demo');
    const runCommand = async () => {
      if (command === 'render') {
        const { preflight } = await import('./edit-review.mjs');
        await preflight(path);
      }
      return openfilm([command, ...args], path);
    };
    const stage = { look: '检查画面', render: '渲染成片' }[command];
    if (!stage) return runCommand();
    const activeState = command === 'render' ? 'exporting' : 'editing';
    return trackProject(path, stage, runCommand, { activeState, persist: false });
  }

  const launchBrowser = words.includes('--browser') && !process.env.OPENFILM_NO_BROWSER;
  const [folder, ...args] = words.filter(word => word !== '--browser');
  const projects = new Set(folder === undefined ? [] : [folder, ...args].map(projectFolder));
  requireMediaTools();
  // Reuse OpenFilm's Studio startup and local sign-in flow.
  const { quickcutStudio } = await import('./quickcut-studio.mjs');
  const studio = await quickcutStudio();
  const { opener } = await import('openfilm/server');
  const projectsUrl = new URL('/api/projects', studio.origin);
  const headers = { 'content-type': 'application/json', 'x-studio-key': studio.key };

  function showProject(project) {
    const projectUrl = new URL(project ? `/projects/${encodeURIComponent(project.id)}` : '/', studio.origin);
    // Use the final route even on first launch so Chrome can match it while the page loads.
    const url = new URL(projectUrl);
    url.searchParams.set('key', studio.key);

    console.log(project ? `工程：${project.path}` : 'Studio 工程列表');
    console.log(`Studio：${url.href}`);
    if (launchBrowser && !focusChromeProject(projectUrl)) {
      const [browserCommand, ...browserArgs] = opener(url.href);
      run(browserCommand, browserArgs);
    }
    if (project) writeFileSync(join(project.path, PROJECT_DIR, 'opened'), '', { flag: 'a' });
  }

  if (folder === undefined) {
    const response = await fetch(projectsUrl, { headers });
    const { projects: recent, error } = await response.json();
    if (!response.ok) throw new Error(error ?? `Studio 无法读取工程历史（${response.status}）`);
    const last = recent.find((project) => !project.missing && existsSync(join(project.path, 'film.html')));
    if (!last) {
      showProject(null);
      return;
    }
    projects.add(last.path);
  }

  for (const path of projects) {
    // /api/open broadcasts a project switch. Register the project without that broadcast.
    const response = await fetch(projectsUrl, {
      method: 'POST',
      headers,
      body: JSON.stringify({ path, create: false }),
    });
    const { project, error } = await response.json();
    if (!response.ok) throw new Error(error ?? `Studio 无法打开该工程（${response.status}）：${path}`);
    showProject(project);
  }
});
