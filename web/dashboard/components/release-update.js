const badge = document.querySelector('#release-badge');
const dialog = document.querySelector('#release-dialog');
const prompt = dialog.querySelector('textarea');
const copy = dialog.querySelector('.confirm-dialog-primary');
const status = dialog.querySelector('[role="status"]');
let release;

async function refresh() {
  try {
    const response = await fetch('/api/release-update');
    if (!response.ok) return;
    const { update } = await response.json();
    release = update;
    badge.hidden = !update;
    if (update) badge.title = `发现新版本 ${update.tag}`;
  } catch {
    // Leave the dashboard usable while the local service is restarting.
  }
}

badge.addEventListener('click', () => {
  const { current, tag, notes, url } = release;
  dialog.querySelector('strong').textContent = `灵途快剪  ${current} → ${tag}`;
  dialog.querySelector('section').hidden = !notes.length;
  dialog.querySelector('ul').replaceChildren(...notes.map(note => {
    const item = document.createElement('li');
    item.textContent = note;
    return item;
  }));
  dialog.querySelector('a').href = url;
  prompt.value = `帮我将当前灵途快剪升级到官方正式版 ${tag}。
官方发布页：${url}

请先核对当前项目、安装方式和本地修改，备份需要保留的数据，按该版本官方发布说明完成升级。
保留已有的剪辑模板、产品素材、原始素材、剪辑工程、交付文件、任务记录、授权信息和个人配置。
如遇正在执行的任务、本地修改冲突或可能导致数据丢失的操作，请先询问我。

升级后请安装所需依赖，重新启动工作台，核对版本和主要功能，并告诉我升级结果。`;
  copy.textContent = '复制更新指令';
  status.textContent = '';
  dialog.showModal();
  dialog.querySelector('.confirm-dialog-body').scrollTop = 0;
  prompt.scrollTop = 0;
});

copy.addEventListener('click', async () => {
  try {
    await navigator.clipboard.writeText(prompt.value);
    copy.textContent = '✓ 已复制';
    status.textContent = '粘贴到 Agent 对话框即可开始更新。';
  } catch {
    copy.textContent = '复制更新指令';
    prompt.focus();
    prompt.select();
    status.textContent = '无法自动复制，请手动复制已选中的指令。';
  }
});

refresh();
setInterval(refresh, 6 * 60 * 60 * 1000);
