import { readFileSync, writeFileSync } from 'node:fs';

const packageUrl = import.meta.resolve('openfilm/package.json');
const editorPage = new URL('./studio/ui/dist/index.html', packageUrl);
const installedStyle = /<style id="lingtu-quickcut-studio">[\s\S]*?<\/style>/;
const installedScript = /<script id="lingtu-quickcut-template">[\s\S]*?<\/script>/;

function showProjectTemplate() {
  const badge = document.createElement('span');
  badge.className = 'quickcut-project-template';
  let currentProject;
  let templateName;
  let lookup;

  async function readTemplateName(id, signal) {
    const project = await fetch(`/api/projects/${encodeURIComponent(id)}`, { signal });
    if (!project.ok) return '';
    const { folder } = await project.json();
    if (!folder) return '';
    const manifest = await fetch(new URL('manifest.json', folder), { cache: 'no-store', signal });
    if (!manifest.ok) return '';
    const { template } = await manifest.json();
    return typeof template?.name === 'string' ? template.name.trim() : '';
  }

  function update() {
    const title = document.querySelector('[data-titlebar] [data-project-title]');
    const id = title && location.pathname.match(/^\/projects\/([\w-]+)(?:\/|$)/)?.[1];
    if (currentProject !== id) {
      lookup?.abort();
      currentProject = id;
      templateName = '';
      badge.remove();
      if (id) {
        lookup = new AbortController();
        const { signal } = lookup;
        readTemplateName(id, signal).catch(() => '').then(name => {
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

// OpenFilm 0.5.3 serves this entry page without caching for every Studio route.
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
const script = `<script id="lingtu-quickcut-template">(${showProjectTemplate.toString()})();</script>`;

const html = readFileSync(editorPage, 'utf8');
if (!html.includes('</head>')) throw new Error('找不到 OpenFilm Studio 页面的 </head>');
const styledHtml = installedStyle.test(html)
  ? html.replace(installedStyle, style)
  : html.replace('</head>', `${style}\n</head>`);
const updatedHtml = installedScript.test(styledHtml)
  ? styledHtml.replace(installedScript, () => script)
  : styledHtml.replace('</head>', () => `${script}\n</head>`);
if (updatedHtml !== html) writeFileSync(editorPage, updatedHtml);
