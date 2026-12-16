/** Build one declared block from validated data, text only. Runs inside the frame. */
function blockElement(block, bindOption) {
  function node(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function add(target, tag, className, text) {
    if (text === undefined) return;
    target.append(node(tag, className, text));
  }

  const section = node('section', `dsh-block dsh-${block.type}`);
  if (block.tone) section.dataset.tone = block.tone;
  if (block.title) section.append(node('h3', '', block.title));
  if (block.type === 'callout') {
    section.setAttribute('role', 'note');
    section.append(node('p', '', block.text));
    return section;
  }
  if (block.type === 'table') {
    const table = node('table');
    const row = (cells, tag) => {
      const line = node('tr');
      line.append(...cells.map(cell => node(tag, '', cell)));
      return line;
    };
    const head = node('thead');
    const body = node('tbody');
    head.append(row(block.columns, 'th'));
    body.append(...block.rows.map(cells => row(cells, 'td')));
    table.append(head, body);
    const scroll = node('div', 'dsh-scroll');
    scroll.append(table);
    section.append(scroll);
    return section;
  }

  if (block.type === 'tree') {
    const lists = [node('ul')];
    for (const item of block.items) {
      const entry = node('li');
      const head = node('div', 'dsh-node');
      head.append(node('span', '', item.label));
      add(head, 'span', 'dsh-badge', item.badge);
      add(head, 'span', 'dsh-note', item.note);
      entry.append(head);
      lists.length = item.level + 1;
      const parent = lists[item.level];
      if (item.level > 0 && !parent.parentNode) lists[item.level - 1].lastChild.append(parent);
      parent.append(entry);
      lists.push(node('ul'));
    }
    section.append(lists[0]);
    return section;
  }

  const list = node(block.type === 'steps' ? 'ol' : 'div', 'dsh-items');
  for (const item of block.items) {
    if (block.type === 'facts') {
      const row = node('div');
      row.append(node('span', 'dsh-note', item.label), node('span', '', item.value));
      list.append(row);
      continue;
    }
    const control = block.field ? bindOption(block.field, item.value) : null;
    const card = node(block.type === 'steps' ? 'li' : control ? 'label' : 'div', 'dsh-item');
    if (item.tone) card.dataset.tone = item.tone;
    if (item.state) {
      card.dataset.state = item.state;
      const zh = document.documentElement.lang === 'zh';
      const names = zh ? { done: '已完成', active: '进行中', todo: '未开始', failed: '失败' }
        : { done: 'Done', active: 'In progress', todo: 'Not started', failed: 'Failed' };
      const mark = node('span', 'dsh-mark', { done: '✓', active: '●', todo: '', failed: '✕' }[item.state]);
      mark.setAttribute('role', 'img');
      mark.setAttribute('aria-label', names[item.state]);
      card.append(mark);
    }
    if (block.type === 'stats') {
      add(card, 'div', 'dsh-note', item.label);
      add(card, 'div', 'dsh-number', item.value);
      add(card, 'div', 'dsh-change', item.note);
    } else if (block.type === 'progress') {
      const head = node('div', 'dsh-row');
      head.append(node('span', '', item.label), node('span', 'dsh-note', `${item.percent}%`));
      const track = node('div', 'dsh-track');
      track.setAttribute('role', 'progressbar');
      track.setAttribute('aria-label', item.label);
      track.setAttribute('aria-valuemin', '0');
      track.setAttribute('aria-valuemax', '100');
      track.setAttribute('aria-valuenow', item.percent);
      const bar = node('i');
      bar.style.width = `${item.percent}%`;
      track.append(bar);
      card.append(head, track);
      add(card, 'div', 'dsh-note', item.note);
    } else {
      const body = node('div', 'dsh-body');
      const head = node('div', 'dsh-row');
      head.append(node('strong', '', item.label));
      add(head, 'span', 'dsh-badge', item.badge);
      body.append(head);
      add(body, 'div', 'dsh-note', item.note);
      if (item.points) {
        const points = node('ul');
        points.append(...item.points.map(point => node('li', '', point)));
        body.append(points);
      }
      if (control) card.append(control);
      card.append(body);
    }
    list.append(card);
  }
  section.append(list);
  return section;
}

// Light and dark accents, each at least 4.5:1 against the matching background.
const PALETTES = {
  ocean: ['#0b63bd', '#5aa9ff'], forest: ['#1f7a3d', '#5cc47c'], sunset: ['#b0440c', '#ff9d5c'],
  violet: ['#6d3fd1', '#b39bff'], rose: ['#b8255f', '#ff8ab3'], graphite: ['#4a5260', '#b4bdca'],
};

const BLOCK_STYLE = `${Object.entries(PALETTES).map(([name, [light, dark]]) => `
      main[data-palette=${name}] { --dsh-accent: light-dark(${light}, ${dark}); }`).join('')}
      main[data-palette] { --dsh-surface: color-mix(in srgb, var(--dsh-accent) 9%, var(--dsh-page));
        --dsh-border: color-mix(in srgb, var(--dsh-accent) 30%, var(--dsh-page)); accent-color: var(--dsh-accent); }
      .dsh-block { margin: 12px 0; line-height: 1.5; } .dsh-block h3 { margin: 0 0 8px; font-size: 14px; }
      .dsh-block p { margin: 0; } .dsh-items { display: grid; gap: 8px; margin: 0; padding: 0; list-style: none; }
      .dsh-stats .dsh-items { grid-template-columns: repeat(auto-fit, minmax(130px, 1fr)); }
      .dsh-options .dsh-items { grid-template-columns: repeat(auto-fit, minmax(190px, 1fr)); }
      .dsh-stats .dsh-item, .dsh-options .dsh-item, .dsh-callout { padding: 10px 12px; border-radius: 10px;
        border: 1px solid var(--dsh-border); background: var(--dsh-surface); }
      .dsh-options .dsh-item { display: flex; gap: 8px; align-items: flex-start; } label.dsh-item { cursor: pointer; }
      .dsh-item:has(input:checked) { border-color: var(--dsh-accent); box-shadow: 0 0 0 1px var(--dsh-accent); }
      .dsh-item:has(input:focus-visible) { outline: 2px solid var(--dsh-accent); outline-offset: 2px; }
      .dsh-body { min-width: 0; flex: 1; } .dsh-body ul { margin: 6px 0 0; padding-inline-start: 18px; }
      .dsh-note { color: var(--dsh-muted); font-size: 13px; } .dsh-number { font-size: 22px; font-weight: 650; }
      .dsh-change { font-size: 12px; } .dsh-row { display: flex; gap: 8px; justify-content: space-between; align-items: baseline; }
      .dsh-body > .dsh-row { flex-wrap: wrap; gap: 2px 8px; }
      .dsh-badge { padding: 0 7px; border-radius: 999px; font-size: 12px; white-space: nowrap; color: var(--dsh-accent); border: 1px solid currentColor; }
      .dsh-steps .dsh-item { display: flex; gap: 10px; } .dsh-mark { flex: none; width: 20px; height: 20px; border-radius: 50%;
        display: grid; place-items: center; font-size: 11px; border: 2px solid var(--dsh-border); box-sizing: border-box; }
      [data-state=done] .dsh-mark, [data-state=active] .dsh-mark { border-color: var(--dsh-accent); color: var(--dsh-accent); }
      [data-state=failed] .dsh-mark { border-color: var(--dsh-danger); color: var(--dsh-danger); }
      [data-state=todo] strong { font-weight: 400; color: var(--dsh-muted); }
      .dsh-track { height: 8px; margin: 4px 0; border-radius: 4px; overflow: hidden; background: color-mix(in srgb, var(--dsh-fg) 12%, transparent); }
      .dsh-track i { display: block; height: 100%; border-radius: 4px; background: var(--dsh-accent); }
      .dsh-facts .dsh-items { gap: 0; } .dsh-facts .dsh-items > div { display: flex; gap: 16px; justify-content: space-between;
        padding: 6px 0; border-bottom: 1px solid var(--dsh-border); } .dsh-facts .dsh-items span + span { text-align: end; }
      .dsh-scroll { overflow-x: auto; } .dsh-table table { border-collapse: collapse; width: 100%; }
      .dsh-table th, .dsh-table td { padding: 6px 10px; text-align: start; border-bottom: 1px solid var(--dsh-border); }
      .dsh-table th { background: var(--dsh-surface); } .dsh-callout { border-inline-start: 4px solid var(--dsh-accent); }
      .dsh-callout[data-tone=good] { border-inline-start-color: var(--dsh-success); }
      .dsh-callout[data-tone=warn] { border-inline-start-color: var(--dsh-warning); }
      .dsh-callout[data-tone=bad] { border-inline-start-color: var(--dsh-danger); }
      .dsh-tree ul { margin: 0; padding: 0; list-style: none; } .dsh-tree ul ul { padding-inline-start: 26px; }
      .dsh-tree li { position: relative; } .dsh-node { display: inline-flex; flex-wrap: wrap; gap: 2px 8px; align-items: baseline; max-width: 100%;
        box-sizing: border-box; margin: 3px 0; padding: 3px 10px; border: 1px solid var(--dsh-border); border-radius: 8px; background: var(--dsh-surface); }
      .dsh-node > * { min-width: 0; overflow-wrap: anywhere; } .dsh-tree > ul > li > .dsh-node { border-color: var(--dsh-accent); font-weight: 600; }
      .dsh-tree ul ul > li::before, .dsh-tree ul ul > li:not(:last-child)::after { position: absolute; inset-inline-start: -14px; top: 0; content: "";
        border: 0 solid color-mix(in srgb, var(--dsh-muted) 55%, transparent); border-inline-start-width: 1px; }
      .dsh-tree ul ul > li::before { width: 13px; height: 18px; border-bottom-width: 1px; } .dsh-tree ul ul > li:not(:last-child)::after { bottom: 0; }
      .dsh-item[data-tone] .dsh-change::before { display: inline-block; width: 8px; height: 8px; border-radius: 50%; margin-inline-end: 5px; content: ""; }
      [data-tone=good] .dsh-change::before { background: var(--dsh-success); }
      [data-tone=warn] .dsh-change::before { background: var(--dsh-warning); }
      [data-tone=bad] .dsh-change::before { background: var(--dsh-danger); }`;

export { blockElement, BLOCK_STYLE };
