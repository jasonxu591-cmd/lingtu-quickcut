import { createDropdown } from './components/dropdown.js';

const wrap = angle => Math.round(angle - 360 * Math.floor((angle + 180) / 360));
const clamp = (n, min, max) => Math.min(max, Math.max(min, n));

export function createProductModel({ visual, product, element, button, dialog, display, linkedView }) {
  const header = element('div', '', 'mv-header');
  const menu = element('div', '', 'mv-menu');
  menu.popover = 'auto';
  const manage = button('模型管理 ⌄', null, 'mv-manage');
  manage.popoverTargetElement = menu;
  menu.addEventListener('beforetoggle', event => {
    if (event.newState !== 'open') return;
    const rect = manage.getBoundingClientRect();
    menu.style.right = (innerWidth - rect.right) + 'px';
    menu.style.top = Math.max(6, Math.min(rect.bottom + 5, innerHeight - 190)) + 'px';
  });
  for (const action of ['完善模型', '创建 3D 模型', '重新生成模型', '查看模型信息']) {
    menu.append(button(action, () => { menu.hidePopover(); open(action); }));
  }
  header.append(element('h3', '产品模型'), manage, menu);
  const canvas = element('div', '', 'mv-canvas');
  const surface = element('div', '', 'mv-surface');
  const object = element('div', '', 'mv-object');
  const top = element('div', '', 'mv-top');
  const bottom = element('div', '', 'mv-bottom');
  const hint = element('span', '', 'mv-hint');
  const actions = element('div', '', 'mv-actions');
  const angleBar = element('div', '', 'mv-bar');
  const zoomBar = element('div', '', 'mv-bar');
  const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('role', 'img');
  object.append(svg);
  surface.append(object);
  actions.append(angleBar, zoomBar);
  bottom.append(hint, actions);
  canvas.append(surface, top, bottom);
  visual.append(header, canvas);
  let data, mesh, drag, timer, running = false, dirty = false;
  let view = linkedView || 'basic';
  let yaw = 0, pitch = 0, roll = 0, scale = 1, x = 0, y = 0;

  function open(action) {
    const body = element('div', '', 'product-library-description');
    const current = data.views.find(v => v.id === view);
    body.append(element('strong', product + ' · ' + current.level + '模型 · ' + current.label));
    if (action === '查看模型信息') {
      body.append(element('p', '使用位置　' + data.snapshot.anchor),
        element('p', '可用视图　' + data.views.map(v => v.label).join('、')),
        element('p', '模型仅用于构图，商品外观以实拍为准。预览不消耗积分。'));
    } else {
      const input = element('textarea', '');
      input.rows = 4;
      input.placeholder = '补充要求（选填），例如款式、视角或商品细节';
      const copy = button('复制建模指令', async () => {
        const prompt = [
          '请按 docs/产品模型.md 为快剪产品 ' + JSON.stringify(product) + ' ' + action + '。',
          '从产品清单和有编号的实拍核实结构，保留已有模型和工程。仅在本地工作，若需付费请先报价并等我确认。',
          '当前视图为 ' + current.label + '。补充要求为 ' + (input.value.trim() || '优先补齐常用视角和使用状态') + '。完成后校验并展示预览。',
        ].join('\n');
        try {
          await navigator.clipboard.writeText(prompt);
          copy.textContent = '已复制，粘贴给 Agent';
        } catch {
          input.value = prompt;
          input.readOnly = true;
          input.select();
          copy.replaceWith('请手动复制上方指令');
        }
      }, 'open-project');
      input.oninput = () => { copy.textContent = '复制建模指令'; };
      body.append(input, element('p', '复制指令后交给 Agent 执行。如需额外付费，将先向你确认。'), copy);
    }
    display(action, body);
  }

  function control(icon, label, handler) {
    const node = button(icon, handler);
    node.title = label;
    node.setAttribute('aria-label', label);
    return node;
  }
  const zoom = factor => {
    scale = clamp(scale * factor, .4, 4);
    hint.hidden = true;
    transform();
  };
  const size = control('', '恢复原始大小', () => { x = y = 0; scale = 1; transform(); });
  const minus = control('−', '缩小', () => zoom(.8));
  const plus = control('+', '放大', () => zoom(1.25));
  zoomBar.append(minus, size, plus);
  const degrees = element('span', '');
  const full = control('⛶', '全屏预览', () => {
    if (dialog.open) return dialog.close();
    dialog.classList.add('mv-full');
    full.title = '退出全屏';
    full.setAttribute('aria-label', full.title);
    dialog.addEventListener('close', () => {
      dialog.classList.remove('mv-full');
      visual.append(canvas);
      full.title = '全屏预览';
      full.setAttribute('aria-label', full.title);
      full.focus({ preventScroll: true });
    }, { once: true });
    display(product, canvas);
  });
  const tools = element('div', '', 'mv-bar');
  tools.append(control('↺', '重置视图', () => reset(view)), full);

  function transform() {
    object.style.transform = 'translate(' + x + 'px,' + y + 'px)';
    svg.style.transform = 'rotate(' + roll + 'deg) scale(' + scale + ')';
    size.textContent = Math.round(scale * 100) + '%';
    minus.disabled = scale <= .4;
    plus.disabled = scale >= 4;
    degrees.textContent = roll + '°';
    if (mesh) for (const node of angleBar.children) {
      node.setAttribute('aria-pressed', String(node.dataset.angles === [yaw, pitch].join()));
    }
  }

  function reset(id) {
    view = id;
    mesh = data.views.find(v => v.id === view)?.level === '3D';
    scale = 1;
    x = y = roll = 0;
    yaw = mesh ? 30 : 0;
    pitch = mesh ? 14 : 0;
    hint.hidden = false;
    transform();
    schedule();
  }

  function controls() {
    const options = data.views.map(v => ({ value: v.id, label: v.level + ' · ' + v.label }));
    const picker = options.length === 1 ? element('span', options[0].label, 'mv-badge')
      : createDropdown({ label: '商品视图', options, value: view, onChange: reset }).root;
    top.replaceChildren(picker, tools);
    angleBar.replaceChildren();
    hint.textContent = mesh ? '拖动旋转 · 按住 Shift 拖动平移' : '拖动平移 · 拖动上方圆柄旋转';
    if (mesh) {
      for (const [label, a, b] of [['正面', 0, 0], ['侧面', 90, 0], ['背面', -180, 0], ['俯视', 0, 90]]) {
        const node = button(label, () => {
          yaw = a;
          pitch = b;
          x = y = 0;
          hint.hidden = true;
          transform();
          schedule();
        });
        node.dataset.angles = [a, b].join();
        angleBar.append(node);
      }
    } else {
      for (const sign of [-1, 1]) angleBar.append(control(sign < 0 ? '↶' : '↷', sign < 0 ? '左转 15 度' : '右转 15 度', () => {
        roll = wrap(roll + sign * 15);
        hint.hidden = true;
        transform();
      }));
      angleBar.append(degrees);
    }
  }

  const handle = element('span', '↻', 'mv-handle');
  handle.title = '拖动旋转';
  object.append(handle);
  function angle(event) {
    const rect = object.getBoundingClientRect();
    return Math.atan2(event.clientY - rect.top - rect.height / 2, event.clientX - rect.left - rect.width / 2) * 180 / Math.PI;
  }
  surface.onpointerdown = event => {
    if (!data || drag) return;
    surface.setPointerCapture(event.pointerId);
    drag = { id: event.pointerId, left: event.clientX, top: event.clientY, x, y, yaw, pitch,
      rotating: event.target === handle, start: angle(event) - roll, orbit: mesh && !event.shiftKey };
    hint.hidden = true;
  };
  surface.onlostpointercapture = () => { drag = null; };
  surface.onpointermove = event => {
    if (drag?.id !== event.pointerId) return;
    const dx = event.clientX - drag.left, dy = event.clientY - drag.top;
    if (drag.orbit) {
      yaw = wrap(drag.yaw + dx);
      pitch = clamp(Math.round(drag.pitch + dy), -90, 90);
      schedule();
    } else if (drag.rotating) roll = wrap(angle(event) - drag.start);
    else { x = drag.x + dx; y = drag.y + dy; }
    transform();
  };

  // Only one Python projection at a time. Coalesce pointer moves into the latest angle.
  function schedule() {
    dirty = true;
    if (!running && !timer) timer = setTimeout(load, 45);
  }
  async function load() {
    timer = undefined;
    if (!visual.isConnected) return;
    running = true;
    dirty = false;
    manage.disabled = true;
    const params = new URLSearchParams({ product, view, yaw, pitch });
    try {
      const response = await fetch('/api/product-library/model?' + params);
      if (!response.ok) throw new Error();
      const next = await response.json();
      if (!visual.isConnected || view !== params.get('view')) return;
      const changed = !data || canvas.dataset.view !== view;
      const initial = !data;
      data = next;
      if (initial) {
        const preferred = linkedView ? data.views.find(v => v.id === linkedView)
          : data.views.find(v => v.level === '3D') || data.views.find(v => v.level === '精细');
        if (preferred && (preferred.id !== view || preferred.level === '3D')) return reset(preferred.id);
      }
      if (changed) {
        canvas.dataset.view = view;
        controls();
      }
      handle.hidden = mesh;
      svg.setAttribute('viewBox', '0 0 ' + 100 * data.aspect + ' 100');
      svg.setAttribute('aria-label', data.snapshot.label);
      svg.replaceChildren(...data.snapshot.shapes.map(shape => {
        const [fill, ...points] = shape.split(' ');
        const polygon = document.createElementNS(svg.namespaceURI, 'polygon');
        polygon.setAttribute('points', points.join(' '));
        polygon.setAttribute('fill', fill);
        polygon.setAttribute('transform', 'scale(' + data.aspect + ' 1)');
        polygon.setAttribute('stroke', mesh ? '#583921' : '#36464d');
        polygon.setAttribute('stroke-width', mesh ? '.7' : '1.35');
        polygon.setAttribute('stroke-linejoin', 'round');
        polygon.setAttribute('vector-effect', 'non-scaling-stroke');
        return polygon;
      }));
      transform();
      manage.disabled = false;
    } catch {
      if (dirty) return;
      if (dialog.open && dialog.contains(canvas)) dialog.close();
      const error = element('p', '模型读取失败，请核对模型文件和视角。');
      error.role = 'alert';
      error.append(button('重试基础视图', () => {
        error.remove();
        canvas.hidden = false;
        data = undefined;
        linkedView = 'basic';
        view = 'basic';
        yaw = pitch = roll = x = y = 0;
        mesh = false;
        scale = 1;
        schedule();
      }, 'open-project'));
      canvas.hidden = true;
      visual.append(error);
    } finally {
      running = false;
      if (dirty) schedule();
    }
  }
  handle.hidden = manage.disabled = true;
  hint.textContent = '正在读取产品模型…';
  schedule();
}
