import { createProductModel } from './product-model.js';
import { createDropdown } from './components/dropdown.js';
import { confirmAction } from './components/confirm-dialog.js';

const policies = new Map([
  ['composite_only', '原图合成 · 禁重绘'], ['ai_reference', 'AI 生图参考'], ['fact_only', '仅事实核对'],
]);

const endpoint = '/api/product-library';

function imageUrl(product, asset, options = {}) {
  return endpoint + '/image?' + new URLSearchParams({ product: product.id, asset: asset.id, ...options });
}

function button(label, handler, className) {
  const node = document.createElement('button');
  node.type = 'button';
  node.textContent = label;
  node.className = className ?? '';
  if (handler) node.addEventListener('click', handler);
  return node;
}

function image(product, asset, thumb = false) {
  const img = document.createElement('img');
  img.alt = asset.title;
  if (thumb) img.loading = 'lazy';
  else img.className = 'product-image-original';
  img.onerror = () => img.replaceWith('图片暂缺');
  img.src = imageUrl(product, asset, thumb ? { thumb: true } : {});
  return img;
}

export function createProductLibrary({ element, appendActionIcon, showToast }) {
  const view = document.querySelector('#product-view');
  const controls = view.querySelector('.product-sidebar');
  const groups = view.querySelector('.product-detail-canvas');
  const dialog = view.querySelector('dialog');
  const title = dialog.querySelector('h2');
  const content = dialog.querySelector('.product-content');
  let busy = false;
  let move;

  function display(label, body) {
    title.textContent = label;
    content.replaceChildren(body);
    content.scrollTop = 0;
    if (!dialog.open) dialog.showModal();
  }

  dialog.addEventListener('close', () => {
    move = undefined;
    content.replaceChildren();

  });
  dialog.addEventListener('click', event => {
    if (event.target === dialog) dialog.close();
  });
  dialog.addEventListener('keydown', event => {
    if (!move || event.altKey || event.ctrlKey || event.metaKey) return;
    if (['ArrowLeft', 'ArrowRight'].includes(event.key)) {
      event.preventDefault();
      move(event.key === 'ArrowLeft' ? -1 : 1);
    }
  });

  function preview(product, index) {
    const { assets } = product;
    const asset = assets[index];
    const body = element('div', '', 'product-image-detail');
    const viewer = element('div', '', 'product-image-viewer');
    viewer.dataset.pager = 'true';
    move = step => {
      if (assets[index + step]) preview(product, index + step);
    };
    function arrow(step, label) {
      const node = button(step < 0 ? '‹' : '›', () => {
        move(step);
        if (!viewer.isConnected) content.querySelectorAll('.product-image-arrow')[step < 0 ? 0 : 1].focus();
      }, 'open-project product-image-arrow');
      node.setAttribute('aria-label', label);
      node.setAttribute('aria-disabled', String(!assets[index + step]));
      return node;
    }
    viewer.append(arrow(-1, '上一张'), asset.available ? image(product, asset) : '素材文件暂缺', arrow(1, '下一张'));
    const info = element('div', '', 'product-image-info');
    const meta = element('p', '', 'product-image-meta');
    const position = element('span', (index + 1) + ' / ' + assets.length);
    position.role = 'status';
    meta.append([asset.mode, asset.platform, asset.feature, asset.color, asset.view, asset.dimensions?.join(' × ')].filter(Boolean).join(' · '), position);
    info.append(element('p', '所属产品 · ' + product.id + (type === 'digital' ? ' · 虚拟' : ' · 实体'), 'product-image-product'), meta);
    if (policies.has(asset.render_policy)) info.append(element('strong', policies.get(asset.render_policy), 'product-policy'));
    if (asset.uses.length) info.append(element('p', '用途　' + asset.uses.join('、')));
    for (const note of [asset.note, ...asset.features, ...asset.limitations]) {
      if (note) info.append(element('p', note));
    }
    const links = element('div', '', 'product-image-links');
    function addLink(label, source) {
      const link = element('a', label + ' ↗');
      link.href = imageUrl(product, asset, source ? { source: source.index } : {});
      link.target = '_blank';
      link.rel = 'noreferrer';
      if (source) link.title = source.name;
      if (['HEIC', 'HEIF'].includes(source?.format)) link.download = source.name;
      links.append(link);
    }
    if (asset.available) addLink('打开原尺寸图');
    asset.sources.forEach((source, i) => addLink('来源原图' + (asset.sources.length > 1 ? ' ' + (i + 1) : '') + ' · ' + source.format, source));
    info.append(links);
    body.append(viewer, info);
    display(asset.id + ' · ' + asset.title, body);
  }

  const query = new URLSearchParams(location.search);
  const linked = query.get('productModel');
  let selected = linked;
  let type = 'physical';
  try {
    if (!linked) {
      selected = sessionStorage.getItem('quickcut.product');
      type = sessionStorage.getItem('quickcut.productType') || type;
    }
  } catch { /* Storage may be disabled. */ }

  let products = [];
  const list = view.querySelector('.product-sidebar-items');
  const search = view.querySelector('input');
  const filters = view.querySelector('.product-type-filter');
  const mobile = view.querySelector('.product-mobile-bar');
  const observer = new ResizeObserver(([{ target }]) => {
    if (target.isConnected) target.parentElement.nextElementSibling.hidden = target.scrollHeight <= 400;
  });
  const searchIcon = view.querySelector('.product-sidebar-search');
  appendActionIcon(searchIcon, 'M17 17l5 5M19 11a8 8 0 1 1-16 0 8 8 0 0 1 16 0');
  searchIcon.prepend(searchIcon.lastChild);
  search.oninput = () => render();

  function select(id) {
    selected = id;
    try {
      sessionStorage.setItem('quickcut.product', id);
      sessionStorage.setItem('quickcut.productType', type);
    } catch { /* Keep selection in memory. */ }
    render();
    const target = mobile.offsetWidth ? mobile.querySelector('button') : list.querySelector('[aria-current]');
    target?.focus({ preventScroll: true });
    window.scrollTo(0, 0);
  }

  function render() {
    observer.disconnect();
    const counts = { physical: 0, digital: 0 };
    for (const product of products) counts[product.product_type]++;
    if (!counts[type]) type = counts.physical ? 'physical' : 'digital';
    searchIcon.hidden = products.length < 2 && !search.value;
    filters.hidden = !counts.physical || !counts.digital;
    filters.replaceChildren(...['physical', 'digital'].map(kind => {
      const tab = button(kind === 'physical' ? '实体' : '虚拟', () => {
        type = kind;
        search.value = '';
        select(products.find(p => p.product_type === kind).id);
        filters.querySelector('[aria-pressed=true]').focus();
      });
      tab.append(element('span', counts[kind], 'product-type-filter-count'));
      tab.setAttribute('aria-pressed', String(kind === type));
      return tab;
    }));
    const term = search.value.trim().toLowerCase();
    const matches = products.filter(p => p.product_type === type && [
      p.id, p.brand_profile?.display_name_zh, p.brand_profile?.display_name_en,
    ].some(name => name?.toLowerCase().includes(term)));
    const active = matches.find(p => p.id === selected) || matches[0];
    list.replaceChildren(...matches.map(product => {
      const item = element('li', '');
      const row = button('', () => select(product.id), 'product-sidebar-item');
      if (active === product) row.setAttribute('aria-current', 'true');
      const thumb = element('span', '', 'product-sidebar-thumb');
      if (type === 'digital') thumb.dataset.fit = 'contain';
      const asset = product.assets.find(a => a.available);
      thumb.append(asset ? image(product, asset, true) : '—');
      const info = element('span', '', 'product-sidebar-info');
      const name = element('span', '', 'product-sidebar-name');
      name.append(element('span', product.id));
      name.title = product.id;
      if (product.pending.length) {
        const dot = element('span', '', 'product-sidebar-pending');
        dot.title = '有待确认事项';
        name.append(dot);
      }
      info.append(name, element('span', product.assets.length + ' 张素材', 'product-sidebar-meta'));
      row.append(thumb, info);
      item.append(row);
      return item;
    }));
    mobile.replaceChildren();
    if (!active) {
      groups.replaceChildren(element('p', '没有找到匹配的产品', 'empty-state'),
        button('清空搜索', () => { search.value = ''; render(); search.focus(); }, 'open-project'));
      return;
    }
    const picker = createDropdown({
      label: '选择产品', value: active.id, onChange: select,
      options: matches.map(p => ({ value: p.id, label: p.id + ' · ' + p.assets.length + ' 张素材' })),
    });
    mobile.append(picker.root);
    groups.replaceChildren(group(active));
    const current = list.querySelector('[aria-current]');
    const scroller = list.parentElement;
    const rect = current.getBoundingClientRect();
    const bounds = scroller.getBoundingClientRect();
    if (rect.top < bounds.top) scroller.scrollTop += rect.top - bounds.top;
    if (rect.bottom > bounds.bottom) scroller.scrollTop += rect.bottom - bounds.bottom;
  }

  function overview(product) {
    const area = element('div', '', 'product-overview');
    const visual = element('section', '');
    const details = element('section', '');
    area.append(visual, details);
    if (type === 'physical') {
      createProductModel({ visual, product: product.id, element, button, dialog, display,
        linkedView: linked === product.id ? query.get('view') : null });
    } else {
      visual.append(element('h3', '产品预览'));
      const asset = product.assets.find(a => a.available && a.asset_kind === 'ui_screenshot')
        || product.assets.find(a => a.available);
      if (asset) {
        const open = button('', () => preview(product, product.assets.indexOf(asset)), 'product-preview');
        open.append(image(product, asset));
        visual.append(open);
      } else visual.append(element('p', '暂无可用截图', 'empty-state'));
    }
    const copy = element('div', '', 'product-overview-copy');
    const body = description(product, product.confirmed, product.description);
    const brand = product.brand_profile;
    if (brand) {
      const card = element('div', '', 'product-brand-card');
      const meta = element('div', [brand.display_name_zh, brand.display_name_en, brand.category].filter(Boolean).join(' · '), 'product-brand-meta');
      if (/^https?:\/\//i.test(brand.website)) {
        const link = element('a', brand.website.replace(/^https?:\/\//i, '') + ' ↗');
        link.href = brand.website;
        link.target = '_blank';
        link.rel = 'noreferrer';
        meta.append(link);
      }
      card.append(meta);
      const colors = element('div', '', 'product-brand-colors');
      for (const color of brand.brand_colors) {
        const chip = element('span', color, 'product-brand-swatch');
        const swatch = element('i', '');
        swatch.style.backgroundColor = color;
        chip.prepend(swatch);
        colors.append(chip);
      }
      if (colors.childElementCount) card.append(colors);
      body.prepend(card);
    }
    if (!body.childElementCount) body.append('暂无产品说明');
    copy.append(body);
    copy.dataset.collapsed = 'true';
    const more = button('展开全文', () => {
      const expand = copy.dataset.collapsed === 'true';
      more.textContent = expand ? '收起说明' : '展开全文';
      more.setAttribute('aria-expanded', String(expand));
      copy.dataset.collapsed = String(!expand);
      if (!expand) details.scrollIntoView({ block: 'nearest' });
    }, 'product-expand');
    more.hidden = true;
    more.setAttribute('aria-expanded', 'false');
    details.append(element('h3', '产品说明'), copy, more);
    observer.observe(body);
    return area;
  }

  function description(product, facts, markup) {
    const specs = product ? product.assets.filter(asset => asset.uses.some(use => /尺寸|规格|尺码|测量/.test(use))) : [];
    const body = element('div', '', 'product-library-description');
    if (facts.length) {
      const list = element('dl', '');
      for (const fact of facts) {
        const row = element('div', '');
        row.append(element('dt', fact.title), element('dd', fact.detail));
        list.append(row);
      }
      body.append(list);
    }
    if (specs.length) {
      const list = element('ul', '', 'product-library-specs');
      for (const asset of specs) {
        const row = element('li', '');
        row.append(button(asset.id + ' ' + asset.title, () => {
          preview(product, product.assets.indexOf(asset));
        }));
        if (asset.note) row.append(element('p', asset.note));
        list.append(row);
      }
      body.append(list);
    }
    if (markup) {
      const section = element('div', '', 'markdown');
      // The server renders Markdown with HTML, links and images disabled.
      section.innerHTML = markup;
      body.append(section);
    }
    return body;
  }

  function notes(product) {
    const actions = element('aside', '', 'product-note-actions');
    function entry(label, facts, markup) {
      const open = button(label, () => display(label + ' · ' + product.id, description(null, facts, markup)));
      if (facts.length) open.append(element('span', facts.length));
      actions.append(open);
    }
    if (product.pending.length) entry('待确认', product.pending);
    if (type === 'physical' && product.reshoot) entry('后续可补拍', [], product.reshoot);
    return actions;
  }

  async function remove(product, asset) {
    if (!await confirmAction({
      title: '将图片移到废纸篓？',
      message: product.id + ' · ' + asset.id + ' · ' + asset.title,
      confirmLabel: '移到废纸篓',
    })) return;
    const params = new URLSearchParams({ product: product.id, asset: asset.id, sha256: asset.sha256 });
    await refresh(params);
  }

  function group(product) {
    const section = element('section', '', 'product-library-group');
    const header = element('header', '', 'product-library-group-header');
    header.append(element('h2', product.id, 'product-library-title'), notes(product));
    const gallery = element('div', '', 'product-library-results');
    const heading = element('h3', '参考图库');
    heading.append(element('span', product.assets.length + ' 张'));
    gallery.append(heading);
    section.append(header, overview(product), gallery);
    if (!product.assets.length) gallery.append(element('p', product.issue || '该产品还没有已登记的参考图。', 'empty-state'));
    const grid = element('ul', '', 'product-material-grid');
    product.assets.forEach((asset, index) => {
      const item = element('li', '');
      const card = button('', () => preview(product, index), 'product-material');
      card.setAttribute('aria-label', '查看 ' + asset.id + ' ' + asset.title);
      const picture = element('div', '', 'product-material-picture');
      picture.append(asset.available ? image(product, asset, true) : '图片暂缺');
      const label = element('div', '', 'product-material-label');
      const title = !asset.title || /^[0-9a-f]{12,}|\.(jpe?g|png|webp|heic|gif)$/i.test(asset.title) ? '未命名素材' : asset.title;
      if (type === 'physical') picture.dataset.fit = 'cover';
      label.append(element('span', asset.id, 'product-material-id'), element('span', title, 'product-material-title'));
      card.title = asset.title;
      card.append(picture, label);
      const subtitle = [type === 'digital' ? asset.feature || asset.view : [asset.color, asset.view].filter(Boolean).join(' · '),
        policies.get(asset.render_policy)].filter(Boolean).join(' · ');
      if (subtitle) card.append(element('p', subtitle));
      item.append(card);
      if (asset.available && asset.sha256) {
        const actions = element('div', '', 'delivery-actions');
        const trash = button('', () => remove(product, asset), 'delivery-action');
        trash.dataset.action = 'trash';
        trash.title = '移到废纸篓';
        trash.setAttribute('aria-label', '将 ' + asset.id + ' 移到废纸篓');
        appendActionIcon(trash, 'M3 6h18M10 11v6m4-6v6M5 6l1 14h12l1-14M9 6V3h6v3');
        actions.append(trash);
        item.append(actions);
      }
      grid.append(item);
    });
    gallery.append(grid);
    return section;
  }

  let lastIndex, backgroundRequest;
  async function refresh(removal, background = false) {
    if (removal && backgroundRequest) await backgroundRequest;
    if (busy) return;
    busy = true;
    if (!groups.children.length) groups.append(element('p', '正在读取产品素材…', 'empty-state'));
    try {
      if (removal) {
        const response = await fetch(endpoint + '/trash?' + removal, { method: 'POST' });
        if (!response.ok) return showToast((await response.json()).error);
        showToast('参考图已移到废纸篓');
      }
      const response = await fetch(endpoint);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      const index = JSON.stringify(data.products);
      if (background && (dialog.open || view.hidden || index === lastIndex)) return;
      lastIndex = index;
      products = data.products;
      controls.hidden = !products.length;
      if (products.length) render();
      else groups.replaceChildren(element('p', '还没有产品。把商家分享码或实拍素材交给 Agent，入库后会自动显示。', 'empty-state'));
    } catch (error) {
      if (background && lastIndex) return;
      lastIndex = undefined;
      controls.hidden = true;
      groups.replaceChildren(element('p', error.message || '产品库暂时无法读取，请刷新重试。', 'empty-state'));
    } finally {
      busy = false;
    }
  }

  function refreshVisible() {
    if (!busy && !view.hidden && !document.hidden && !dialog.open && !document.querySelector('dialog[open], :popover-open')) {
      backgroundRequest = refresh(null, true).finally(() => { backgroundRequest = undefined; });
    }
  }
  window.addEventListener('focus', refreshVisible);
  setInterval(refreshVisible, 60000);
  return {
    setVisible(visible) {
      view.hidden = !visible;
      if (visible) {
        window.scrollTo(0, 0);
        void refresh();
      } else if (dialog.open) dialog.close();
    },
  };
}
