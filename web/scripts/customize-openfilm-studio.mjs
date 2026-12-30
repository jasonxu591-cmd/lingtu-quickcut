import { readFileSync, writeFileSync } from 'node:fs';
import { installRenderFixes } from './install-openfilm-render.mjs';

const packageUrl = new URL(import.meta.resolve('openfilm/package.json'));
installRenderFixes(packageUrl);
const editorPage = new URL('./studio/ui/dist/index.html', packageUrl);
const installedStyle = /<style id="lingtu-quickcut-studio">[\s\S]*?<\/style>/;
const installedScript = /<script id="lingtu-quickcut-template">[\s\S]*?<\/script>/;

function showProjectDetails() {
  const brand = '灵途快剪';
  const badge = document.createElement('span');
  badge.className = 'quickcut-project-template';
  let currentProject;
  let templateName;
  let lookup;

  function fallbackTitle(project) {
    const path = project?.path?.split(/[\\/]/) ?? [];
    const edit = path.lastIndexOf('02-剪辑工程');
    const archiveTitle = edit > 0 && path[edit - 1].match(/^\d{8}_(.+)$/)?.[1];
    if (!archiveTitle) return project?.name || brand;
    if (path[edit + 1] === 'latest' && path[edit + 2]) {
      return path[edit + 2].replace(/^\d{2}[-_ ]+/, '') || path[edit + 2];
    }
    return archiveTitle.replaceAll('_', ' · ');
  }

  async function readDetails(id, signal) {
    const response = await fetch(`/api/projects/${encodeURIComponent(id)}`, { signal });
    if (!response.ok) return '';
    const { project, folder } = await response.json();
    if (signal.aborted) return '';
    document.title = fallbackTitle(project);
    if (!folder) return '';
    const manifest = await fetch(new URL('manifest.json', folder), { cache: 'no-store', signal });
    if (!manifest.ok) return '';
    const { title, originalConfig, template } = await manifest.json();
    if (signal.aborted) return '';
    const videoTitle = [title, originalConfig?.title].find(value => typeof value === 'string' && value.trim());
    if (videoTitle) document.title = videoTitle.trim();
    if (template?.id === 'lingtu-workflow') return brand;
    return typeof template?.name === 'string' ? template.name.trim() : '';
  }

  function update() {
    const title = document.querySelector('[data-titlebar] [data-project-title]');
    const id = location.pathname.match(/^\/projects\/([\w-]+)(?:\/|$)/)?.[1];
    if (currentProject !== id) {
      lookup?.abort();
      currentProject = id;
      document.title = brand;
      templateName = '';
      badge.remove();
      if (id) {
        lookup = new AbortController();
        const { signal } = lookup;
        readDetails(id, signal).catch(() => '').then(name => {
          if (signal.aborted) return;
          templateName = name;
          update();
        });
      }
    }
    if (!templateName || !title) {
      badge.remove();
    } else if (title.nextElementSibling !== badge || badge.textContent !== `模板 · ${templateName}`) {
      badge.textContent = `模板 · ${templateName}`;
      badge.title = badge.textContent;
      title.after(badge);
    }
  }

  document.addEventListener('DOMContentLoaded', () => {
    new MutationObserver(update).observe(document.getElementById('root'), {
      childList: true,
      subtree: true,
    });
    window.addEventListener('popstate', update);
    update();
  }, { once: true });
}

// OpenFilm serves this entry page without caching for every Studio route.
const style = `<style id="lingtu-quickcut-studio">
  button[aria-haspopup="menu"]:has(> svg[aria-label="OpenFilm"]),
  [data-desktop-offer],
  [data-projects-desktop],
  [data-titlebar] button[data-work-mode] {
    display: none !important;
  }
  .quickcut-project-template {
    flex: 0 1 auto;
    align-self: center;
    min-width: 0;
    max-width: min(10rem, 22vw);
    margin-inline: 6px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    color: var(--text-muted);
    font-size: 12px;
  }
</style>`;
const script = `<script id="lingtu-quickcut-template">(${showProjectDetails.toString()})();</script>`;
const icon = readFileSync(new URL('../dashboard/quickcut-icon.png', import.meta.url)).toString('base64');

const html = readFileSync(editorPage, 'utf8');
if (!html.includes('</head>')) throw new Error('找不到 OpenFilm Studio 页面的 </head>');
const brandedHtml = html
  .replace(/<title>[^<]*<\/title>/, '<title>灵途快剪</title>')
  .replace(/<link rel="icon"[^>]*>/, `<link rel="icon" type="image/png" sizes="128x128" href="data:image/png;base64,${icon}">`);
const styledHtml = installedStyle.test(brandedHtml)
  ? brandedHtml.replace(installedStyle, style)
  : brandedHtml.replace('</head>', `${style}\n</head>`);
const updatedHtml = installedScript.test(styledHtml)
  ? styledHtml.replace(installedScript, () => script)
  : styledHtml.replace('</head>', () => `${script}\n</head>`);
if (updatedHtml !== html) writeFileSync(editorPage, updatedHtml);
