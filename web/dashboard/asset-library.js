// Public installations contain the template engine and user-installed templates.
const list = document.querySelector('#al-list');
const detail = document.querySelector('#al-detail');
const total = document.querySelector('#al-total');
let selected, options, serial = 0;

export function openLibrary(settings) {
  options = settings;
  document.querySelector('#al-nav').textContent = '视频模板';
  return sync();
}

export function stopPreview() {
  serial++;
  detail.replaceChildren();
}

export async function sync() {
  const request = ++serial;
  total.textContent = '正在读取模板…';
  try {
    const response = await fetch('/api/templates');
    if (!response.ok) throw Error();
    const { templates } = await response.json();
    if (request !== serial) return;
    list.replaceChildren();
    detail.replaceChildren();
    total.textContent = templates.length ? templates.length + ' 个模板' :
      '暂无视频模板。将有权使用的模板放入 templates 目录后刷新工作台。';
    if (!templates.some(t => t.id === selected)) selected = templates[0]?.id;
    for (const template of templates) {
      const card = document.createElement('button');
      card.dataset.key = 'templates/' + template.id;
      card.classList.toggle('has-update', !!options.updates.get(template.id)?.available);
      if (template.thumbnail) {
        const image = document.createElement('img');
        image.src = template.thumbnail;
        image.alt = '';
        card.append(image);
      }
      card.append(template.name);
      list.append(card);
      function select() {
        selected = template.id;
        for (const item of list.children) item.setAttribute('aria-pressed', String(item === card));
        const title = document.createElement('h2');
        title.textContent = template.name;
        const hint = document.createElement('p');
        hint.id = 'al-hint';
        hint.textContent = template.description || '暂无说明';
        const actions = document.createElement('div');
        detail.replaceChildren(title, actions, hint);
        options.render(template, actions, detail);
      }
      card.onclick = select;
      if (template.id === selected) select();
      else card.setAttribute('aria-pressed', 'false');
    }
    if (templates.length) void options.onLoad();
  } catch {
    if (request === serial) total.textContent = '模板读取失败，请刷新工作台。';
  }
}
