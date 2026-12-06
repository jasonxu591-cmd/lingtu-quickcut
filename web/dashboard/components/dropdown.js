let nextId = 0;

export function createDropdown({ label, options, value, onChange }) {
  const root = document.createElement('div');
  root.className = 'dropdown';
  const trigger = document.createElement('button');
  trigger.type = 'button';
  trigger.className = 'dropdown-trigger';
  trigger.setAttribute('role', 'combobox');
  trigger.setAttribute('aria-label', label);
  trigger.setAttribute('aria-expanded', 'false');
  const caption = document.createElement('span');
  trigger.append(caption);

  const menu = document.createElement('ul');
  menu.className = 'dropdown-menu';
  menu.id = `dropdown-${++nextId}`;
  menu.popover = 'auto';
  menu.setAttribute('role', 'listbox');
  menu.setAttribute('aria-label', label);
  trigger.setAttribute('aria-controls', menu.id);
  trigger.setAttribute('popovertarget', menu.id);
  root.append(trigger, menu);

  let selected = Math.max(0, options.findIndex(option => option.value === value));
  let active = selected;
  let listeners;
  const items = options.map((option, index) => {
    const item = document.createElement('li');
    item.textContent = option.label;
    item.id = `${menu.id}-${index}`;
    item.setAttribute('role', 'option');
    item.setAttribute('aria-selected', String(index === selected));
    item.addEventListener('pointerdown', event => {
      if (event.pointerType === 'mouse') event.preventDefault();
    });
    item.addEventListener('click', () => choose(index));
    menu.append(item);
    return item;
  });
  caption.textContent = options[selected].label;

  function positionMenu() {
    const anchor = trigger.getBoundingClientRect();
    const gutter = 10;
    const gap = 5;
    const width = Math.min(Math.max(anchor.width, 208), innerWidth - gutter * 2);
    const left = Math.max(gutter, Math.min(anchor.right - width, innerWidth - gutter - width));
    menu.style.width = `${width}px`;
    menu.style.left = `${left}px`;

    const height = Math.min(menu.scrollHeight + 2, 260);
    const below = innerHeight - anchor.bottom - gap - gutter;
    const above = anchor.top - gap - gutter;
    const opensAbove = height > below && above > below;
    const available = Math.min(height, Math.max(0, opensAbove ? above : below));
    menu.style.maxHeight = `${available}px`;
    menu.style.top = `${opensAbove ? anchor.top - gap - available : anchor.bottom + gap}px`;
  }

  function setActive(index) {
    items[active].removeAttribute('data-active');
    active = Math.max(0, Math.min(index, items.length - 1));
    const item = items[active];
    item.dataset.active = '';
    trigger.setAttribute('aria-activedescendant', item.id);
    item.scrollIntoView({ block: 'nearest' });
  }

  function show(index = selected) {
    trigger.focus({ preventScroll: true });
    menu.showPopover({ source: trigger });
    positionMenu();
    setActive(index);
    listeners = new AbortController();
    window.addEventListener('resize', positionMenu, { signal: listeners.signal });
    window.addEventListener('scroll', positionMenu, { signal: listeners.signal, passive: true });
  }

  function choose(index) {
    const changed = selected !== index;
    items[selected].setAttribute('aria-selected', 'false');
    selected = index;
    items[selected].setAttribute('aria-selected', 'true');
    caption.textContent = options[selected].label;
    menu.hidePopover();
    trigger.focus({ preventScroll: true });
    if (changed) onChange(options[selected].value);
  }

  menu.addEventListener('beforetoggle', event => {
    const expanded = event.newState === 'open';
    trigger.setAttribute('aria-expanded', String(expanded));
    if (!expanded) {
      listeners?.abort();
      items[active].removeAttribute('data-active');
      trigger.removeAttribute('aria-activedescendant');
    }
  });
  trigger.addEventListener('click', event => {
    event.preventDefault();
    if (menu.matches(':popover-open')) menu.hidePopover();
    else show();
  });
  trigger.addEventListener('keydown', event => {
    const expanded = menu.matches(':popover-open');
    switch (event.key) {
      case 'ArrowDown':
      case 'ArrowUp':
        if (expanded) setActive(active + (event.key === 'ArrowDown' ? 1 : -1));
        else show();
        break;
      case 'Home':
      case 'End': {
        const edge = event.key === 'Home' ? 0 : items.length - 1;
        if (expanded) setActive(edge);
        else show(edge);
        break;
      }
      case 'Enter':
      case ' ':
        if (expanded) choose(active);
        else show();
        break;
      case 'Escape':
        if (!expanded) return;
        menu.hidePopover();
        break;
      case 'Tab':
        if (expanded) menu.hidePopover();
        return;
      default:
        return;
    }
    event.preventDefault();
  });

  return { root, trigger };
}
