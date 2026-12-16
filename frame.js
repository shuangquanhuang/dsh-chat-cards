import { CHANNEL, STATE_LIMIT, TEXT_VALUE_LIMIT } from './protocol.js';
import { blockElement, BLOCK_STYLE } from './blocks.js';

/** Apply the host theme now and whenever the host posts a new one. Runs inside the frame. */
function themeBootstrap({ theme, token, channel }) {
  const root = document.documentElement;
  function apply(next) {
    if (!next || typeof next !== 'object') return;
    if (next.scheme === 'light' || next.scheme === 'dark') root.style.colorScheme = next.scheme;
    for (const [name, value] of Object.entries(next.vars ?? {})) {
      if (name.startsWith('--dsh-')) root.style.setProperty(name, value);
    }
    // A wallpaper can make the host background see-through. The page keeps that, but authors also use --dsh-bg
    // as the text color on an accent, so it must stay solid there.
    const background = next.vars?.['--dsh-bg'];
    if (!background) return;
    root.style.color = background;
    const seeThrough = /^rgba|\//.test(getComputedStyle(root).color);
    root.style.color = '';
    root.style.setProperty('--dsh-page', background);
    root.style.setProperty('--dsh-bg', seeThrough ? 'Canvas' : background);
  }
  apply(theme);
  window.addEventListener('message', ({ source, data }) => {
    if (source === parent && data?.channel === channel && data.token === token) apply(data.theme);
  });
}

/** Draw one declared chart from validated data. Runs inside the frame. */
function chartElement(chart) {
  const zh = document.documentElement.lang === 'zh';
  const height = 200;
  const plot = { top: 18, bottom: 24, right: 12 };
  const ns = 'http://www.w3.org/2000/svg';
  const { labels, series, unit, type } = chart;
  const stacked = type === 'stacked';
  const donut = type === 'donut';
  const number = new Intl.NumberFormat(zh ? 'zh-CN' : 'en', { maximumFractionDigits: 2 });
  const totals = labels.map((_, index) => series.reduce((sum, item) => sum + item.values[index], 0));
  const all = stacked ? totals : series.flatMap(item => item.values);
  const compact = new Intl.NumberFormat(zh ? 'zh-CN' : 'en', { notation: 'compact', maximumFractionDigits: 2 });
  const axis = all.some(value => Math.abs(value) >= 10000) ? compact : number;

  function html(tag, className, text) {
    const element = document.createElement(tag);
    if (className) element.className = className;
    if (text !== undefined) element.textContent = text;
    return element;
  }
  function svg(tag, attributes, target, text) {
    const element = document.createElementNS(ns, tag);
    for (const [name, value] of Object.entries(attributes)) element.setAttribute(name, value);
    if (text !== undefined) element.textContent = text;
    target.append(element);
    return element;
  }
  function textWidth(text) {
    let width = 0;
    for (const char of text) width += char.codePointAt(0) > 0x2e7f ? 12 : 7;
    return width;
  }
  function shorten(text, width) {
    if (textWidth(text) <= width) return text;
    let result = '';
    for (const char of text) {
      if (textWidth(`${result}${char}…`) > width) break;
      result += char;
    }
    return `${result}…`;
  }
  function scale() {
    let low = Math.min(...all);
    let high = Math.max(...all);
    if (type !== 'line') { low = Math.min(0, low); high = Math.max(0, high); }
    if (low === high) { low -= type === 'line' ? Math.abs(low) / 10 || 1 : 0; high += Math.abs(high) / 10 || 1; }
    const raw = (high - low) / 4;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = power * [1, 2, 2.5, 5, 10].find(factor => raw <= factor * power * 1.000001);
    low = Math.floor(low / step) * step;
    high = Math.ceil(high / step) * step;
    const ticks = Array.from({ length: Math.round((high - low) / step) + 1 },
      (_, index) => Number((low + index * step).toPrecision(12)));
    return { low, high, ticks };
  }

  const figure = html('figure', 'dsh-chart');
  // Models often end the title with the unit already, sometimes a longer form of it.
  const titled = !unit || /[（(]([^（）()]*)[）)]\s*$/.exec(chart.title)?.[1].includes(unit);
  figure.append(html('figcaption', '', titled ? chart.title : `${chart.title} (${unit})`));
  const whole = donut ? series[0].values.reduce((sum, value) => sum + value, 0) : 0;
  const share = index => `${number.format(series[0].values[index])}${unit ? ` ${unit}` : ''} (${Math.round(series[0].values[index] / whole * 1000) / 10}%)`;
  if (series.length > 1 || donut) {
    const legend = html('div', 'dsh-legend');
    (donut ? labels.map((label, index) => `${label} ${share(index)}`) : series.map(item => item.name)).forEach((name, index) => {
      const entry = html('span', '', name);
      const swatch = html('i');
      swatch.style.background = `var(--dsh-series-${index + 1})`;
      entry.prepend(swatch);
      legend.append(entry);
    });
    figure.append(legend);
  }
  const stage = html('div', 'dsh-chart-stage');
  const tooltip = html('div', 'dsh-tooltip');
  tooltip.hidden = true;
  figure.append(stage);

  const { low, high, ticks } = scale();
  const y = value => plot.top + (high - value) / (high - low) * (height - plot.top - plot.bottom);
  let drawnWidth = 0;
  function frame(width, tall) {
    const picture = document.createElementNS(ns, 'svg');
    for (const [name, value] of Object.entries({ width, height: tall, viewBox: `0 0 ${width} ${tall}`, role: 'img', 'aria-label': chart.title })) {
      picture.setAttribute(name, value);
    }
    return picture;
  }
  function tip(title, lines, x, top, width) {
    tooltip.replaceChildren(html('strong', '', title), ...lines.map(line => html('div', '', line)));
    tooltip.hidden = false;
    const half = tooltip.offsetWidth / 2;
    tooltip.style.left = `${Math.max(0, Math.min(width - half * 2, x - half))}px`;
    tooltip.style.top = `${top}px`;
  }
  const valueLines = index => series.map(item => `${item.name}: ${number.format(item.values[index])}${unit ? ` ${unit}` : ''}`);

  /** Ring segments with a two-pixel gap; the legend carries every value. */
  function drawDonut(width) {
    const picture = frame(width, height);
    const centerX = width / 2;
    const centerY = height / 2;
    const around = 2 * Math.PI * 70;
    let start = 0;
    series[0].values.forEach((value, index) => {
      const length = value / whole * around;
      if (length > 0) {
        const only = length >= around - 0.01;
        const ring = svg('circle', { cx: centerX, cy: centerY, r: 70, fill: 'none', stroke: `var(--dsh-series-${index + 1})`, 'stroke-width': 28,
          'stroke-dasharray': only ? 'none' : `${Math.max(1, length - 2)} ${around}`, 'stroke-dashoffset': -start,
          transform: `rotate(-90 ${centerX} ${centerY})` }, picture);
        const show = () => tip(labels[index], [share(index)], centerX, 0, width);
        ring.addEventListener('pointermove', show);
        ring.addEventListener('pointerdown', show);
        ring.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      }
      start += length;
    });
    svg('text', { class: 'dsh-total', x: centerX, y: centerY + 6, 'text-anchor': 'middle' }, picture, shorten(axis.format(whole), 96));
    stage.replaceChildren(picture, tooltip);
  }

  /** Horizontal bars suit long labels and rankings. */
  function drawRows(width) {
    const bar = 14;
    const row = bar * series.length + 2 * (series.length - 1) + 12;
    const tall = row * labels.length;
    const left = Math.min(width * 0.36, Math.max(...labels.map(textWidth))) + 10;
    const right = Math.max(...all.map(value => textWidth(axis.format(value)))) + 10;
    const top = Math.max(...all) || 1;
    const picture = frame(width, tall);
    labels.forEach((label, index) => {
      const y0 = index * row + 6;
      svg('text', { x: left - 8, y: y0 + (row - 12) / 2 + 4, 'text-anchor': 'end' }, picture, shorten(label, left - 10));
      series.forEach((item, order) => {
        const value = item.values[index];
        const length = Math.max(0, width - left - right) * value / top;
        const y1 = y0 + order * (bar + 2);
        const radius = Math.min(4, length);
        svg('path', { fill: `var(--dsh-series-${order + 1})`,
          d: `M${left} ${y1}H${left + length - radius}q${radius} 0 ${radius} ${radius}v${bar - 2 * radius}q0 ${radius} ${-radius} ${radius}H${left}Z` }, picture);
        svg('text', { class: 'dsh-value', x: left + length + 5, y: y1 + bar - 3 }, picture, axis.format(value));
      });
    });
    const show = event => {
      const index = Math.min(labels.length - 1, Math.max(0, Math.floor((event.clientY - stage.getBoundingClientRect().top) / row)));
      tip(labels[index], valueLines(index), width, index * row, width);
    };
    picture.addEventListener('pointermove', show);
    picture.addEventListener('pointerdown', show);
    picture.addEventListener('pointerleave', () => { tooltip.hidden = true; });
    stage.style.minHeight = '0';
    stage.replaceChildren(picture, tooltip);
  }

  function draw() {
    const width = Math.floor(stage.clientWidth);
    if (!width || width === drawnWidth) return;
    drawnWidth = width;
    tooltip.hidden = true;
    if (donut) { drawDonut(width); return; }
    if (type === 'hbar') { drawRows(width); return; }
    const left = Math.max(...ticks.map(tick => textWidth(axis.format(tick)))) + 10;
    const band = Math.max(1, width - left - plot.right) / labels.length;
    const center = index => left + band * (index + 0.5);
    const picture = frame(width, height);
    for (const tick of ticks) {
      svg('line', { x1: left, x2: width - plot.right, y1: y(tick), y2: y(tick), class: tick === 0 ? 'dsh-zero' : 'dsh-grid' }, picture);
      svg('text', { x: left - 6, y: y(tick) + 4, 'text-anchor': 'end' }, picture, axis.format(tick));
    }
    const labelWidth = Math.min(96, Math.max(...labels.map(textWidth)));
    const every = Math.max(1, Math.ceil((labelWidth + 8) / band));
    labels.forEach((label, index) => {
      if (index % every) return;
      svg('text', { x: center(index), y: height - 6, 'text-anchor': 'middle' }, picture, shorten(label, every * band - 4));
    });
    const marker = svg('rect', { class: 'dsh-band', y: plot.top, height: height - plot.top - plot.bottom, width: band, x: left, visibility: 'hidden' }, picture);
    if (stacked) {
      const bar = Math.max(1, Math.min(32, band * 0.6));
      labels.forEach((_, index) => {
        let below = 0;
        series.forEach((item, order) => {
          const value = item.values[index];
          if (!value) return;
          const bottom = y(below) - (below ? 2 : 0);
          below += value;
          svg('rect', { fill: `var(--dsh-series-${order + 1})`, x: center(index) - bar / 2, width: bar,
            y: Math.min(y(below), bottom - 1), height: Math.max(1, bottom - y(below)) }, picture);
        });
        const text = axis.format(totals[index]);
        if (textWidth(text) <= band - 4) svg('text', { class: 'dsh-value', x: center(index), y: y(below) - 5, 'text-anchor': 'middle' }, picture, text);
      });
    } else if (type === 'bar') {
      const bar = Math.max(1, Math.min(24, (band * 0.72 - 2 * (series.length - 1)) / series.length));
      const group = bar * series.length + 2 * (series.length - 1);
      series.forEach((item, order) => item.values.forEach((value, index) => {
        const x = center(index) - group / 2 + order * (bar + 2);
        const end = y(value);
        const base = y(0);
        const radius = Math.min(4, bar / 2, Math.abs(end - base));
        const turn = value < 0 ? -radius : radius;
        svg('path', { fill: `var(--dsh-series-${order + 1})`,
          d: `M${x} ${base}V${end + turn}Q${x} ${end} ${x + radius} ${end}H${x + bar - radius}Q${x + bar} ${end} ${x + bar} ${end + turn}V${base}Z` }, picture);
        const text = axis.format(value);
        if (series.length === 1 && textWidth(text) <= band - 4) {
          svg('text', { class: 'dsh-value', x: center(index), y: end + (value < 0 ? 13 : -5), 'text-anchor': 'middle' }, picture, text);
        }
      }));
    } else {
      series.forEach((item, order) => {
        const color = `var(--dsh-series-${order + 1})`;
        if (type === 'area') {
          svg('polygon', { fill: color, opacity: 0.14, points: [`${center(0)},${y(0)}`,
            ...item.values.map((value, index) => `${center(index)},${y(value)}`), `${center(labels.length - 1)},${y(0)}`].join(' ') }, picture);
        }
        svg('polyline', { fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
          points: item.values.map((value, index) => `${center(index)},${y(value)}`).join(' ') }, picture);
        svg('circle', { class: 'dsh-dot', cx: center(labels.length - 1), cy: y(item.values.at(-1)), r: 4, fill: color }, picture);
      });
    }
    function show(event) {
      const index = Math.min(labels.length - 1, Math.max(0, Math.floor((event.clientX - stage.getBoundingClientRect().left - left) / band)));
      marker.setAttribute('x', left + index * band);
      marker.setAttribute('visibility', 'visible');
      tip(labels[index], valueLines(index), center(index), 0, width);
    }
    picture.addEventListener('pointermove', show);
    picture.addEventListener('pointerdown', show);
    picture.addEventListener('pointerleave', () => { tooltip.hidden = true; marker.setAttribute('visibility', 'hidden'); });
    stage.replaceChildren(picture, tooltip);
  }
  new ResizeObserver(draw).observe(stage);

  const details = html('details', 'dsh-chart-data');
  details.append(html('summary', '', zh ? '查看数据' : 'View data'));
  const table = html('table');
  const head = html('tr');
  head.append(html('th'), ...series.map(item => html('th', '', item.name)));
  table.append(head, ...labels.map((label, index) => {
    const row = html('tr');
    row.append(html('th', '', label), ...series.map(item => html('td', '', number.format(item.values[index]))));
    return row;
  }));
  details.append(table);
  figure.append(details);
  return figure;
}

function previewBootstrap({ html, actions, token, channel, writable, emptyLabel }) {
  const tags = new Set(('article aside b blockquote br button caption code dd div dl dt em figcaption figure '
    + 'h1 h2 h3 h4 hr i kbd li ol p pre s section small span strong table tbody td th thead tr ul').split(' '));
  const labels = new Map(actions.map(action => [action.id, action.label]));
  const source = document.createElement('template');
  source.innerHTML = html;
  const root = document.querySelector('main');
  let count = 0;

  function copy(nodes, target, depth) {
    if (depth > 24) return;
    for (const node of nodes) {
      if (++count > 800) return;
      if (node.nodeType === Node.TEXT_NODE) {
        target.append(document.createTextNode(node.textContent));
        continue;
      }
      if (node.namespaceURI !== 'http://www.w3.org/1999/xhtml' || !tags.has(node.localName)) continue;
      const element = document.createElement(node.localName);
      if (node.localName === 'button') {
        const id = node.getAttribute('data-action');
        if (!labels.has(id)) continue;
        element.type = 'button';
        element.disabled = !writable;
        element.textContent = labels.get(id);
        element.addEventListener('click', event => {
          if (!event.isTrusted) return;
          parent.postMessage({ channel, token, action: id }, '*');
        });
      } else {
        copy(node.childNodes, element, depth + 1);
      }
      target.append(element);
    }
  }

  copy(source.content.childNodes, root, 0);
  if (!root.textContent.trim()) {
    const empty = document.createElement('p');
    empty.textContent = emptyLabel;
    root.append(empty);
  }
}

/** Freeze the form while its values are being confirmed or after they were sent. Runs inside the frame. */
function applyLock({ locked, done }, inputs, buttons, writable) {
  for (const [input, disabled] of inputs) {
    input.toggleAttribute('data-locked', locked);
    // Read-only text can still be selected and copied. Other controls have no read-only mode.
    if (input.type === 'text' || input.type === 'number') input.readOnly = locked;
    else input.disabled = locked || disabled;
  }
  for (const [button, id] of buttons) button.disabled = !writable || done.includes(id);
}

function richBootstrap({ html, actions, autoActions, fields, blocks, charts, palette, state, limits, token, channel, writable, emptyLabel }, drawChart, drawBlock, applyLock) {
  const tags = new Set(('article aside b blockquote br button caption code dd details div dl dt em '
    + 'figcaption figure h1 h2 h3 h4 hr i input kbd label li ol output p pre s section small span strong '
    + 'style summary table tbody td th thead tr ul').split(' '));
  const labels = new Map(actions.map(action => [action.id, action.label]));
  const source = document.createElement('template');
  source.innerHTML = html ?? '';
  const root = document.querySelector('main');
  if (palette) root.dataset.palette = palette;
  let count = 0;
  const fieldById = new Map(fields.map(field => [field.id, field]));
  const controls = new Map(fields.map(field => [field.id, []]));
  const pendingCharts = new Map(charts.map(chart => [chart.id, chart]));
  const pendingBlocks = new Map(blocks.map(block => [block.id, block]));
  const unplacedActions = new Set(labels.keys());
  const buttons = [];

  function collectValues() {
    const values = {};
    for (const field of fields) {
      const elements = controls.get(field.id);
      if (field.type === 'choice') values[field.id] = elements.find(element => element.checked)?.value ?? null;
      else if (field.type === 'multi') {
        const checked = new Set(elements.filter(element => element.checked).map(element => element.value));
        values[field.id] = [...checked];
      } else {
        const [element] = elements;
        if (!element.reportValidity()) return null;
        values[field.id] = field.type === 'number' ? (element.value === '' ? null : element.valueAsNumber)
          : element.value.replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, limits.text);
      }
    }
    return values;
  }

  function actionButton(id) {
    const element = document.createElement('button');
    element.type = 'button';
    element.disabled = !writable;
    element.textContent = labels.get(id);
    element.addEventListener('click', event => {
      if (!event.isTrusted) return;
      const values = fields.length ? collectValues() : undefined;
      if (values === null) return;
      parent.postMessage({ channel, token, action: id, ...(values ? { values } : {}) }, '*');
    });
    unplacedActions.delete(id);
    buttons.push([element, id]);
    return element;
  }

  /** Limits come from the declared field, never from the author's markup. */
  function bindControl(element, field) {
    controls.get(field.id).push(element);
    if (field.type === 'number') {
      for (const name of ['min', 'max']) if (field[name] !== undefined) element.setAttribute(name, field[name]);
      element.step = field.step ?? 'any';
    } else if (field.type === 'text') element.maxLength = limits.text;
  }

  function acceptInput(type, name, value) {
    const field = fieldById.get(name);
    if (type === 'radio' || type === 'checkbox') {
      return !field || (field.type === (type === 'radio' ? 'choice' : 'multi')
        && field.options.some(option => option.value === value));
    }
    const expected = type === 'number' || type === 'range' ? 'number' : type === 'text' ? 'text' : null;
    return expected !== null && field?.type === expected && controls.get(field.id).length === 0;
  }

  /** Radio or checkbox of a declared option, placed by a built-in block. */
  function bindOption(id, value) {
    const field = fieldById.get(id);
    const input = document.createElement('input');
    input.name = id;
    input.type = field.type === 'choice' ? 'radio' : 'checkbox';
    input.value = value;
    bindControl(input, field);
    return input;
  }

  /** Plain control for a declared field the author did not place. */
  function defaultField(field) {
    const group = document.createElement(field.options ? 'fieldset' : 'label');
    group.className = 'dsh-field';
    const caption = document.createElement(field.options ? 'legend' : 'span');
    caption.textContent = field.label;
    group.append(caption);
    for (const option of field.options ?? [null]) {
      const input = document.createElement('input');
      input.name = field.id;
      input.type = field.type === 'choice' ? 'radio' : field.type === 'multi' ? 'checkbox' : field.type;
      bindControl(input, field);
      if (!option) { group.append(input); continue; }
      input.value = option.value;
      const label = document.createElement('label');
      label.append(input, option.label);
      group.append(label);
    }
    return group;
  }

  function copyAttributes(element, node, names) {
    for (const name of names) {
      const value = node.getAttribute(name);
      if (value !== null) element.setAttribute(name, value);
    }
  }

  function copy(nodes, target, depth) {
    if (depth > 30) return;
    for (const node of nodes) {
      if (++count > 1600) return;
      if (node.nodeType === Node.TEXT_NODE) {
        target.append(document.createTextNode(node.textContent));
        continue;
      }
      if (node.nodeType !== Node.ELEMENT_NODE || node.namespaceURI !== 'http://www.w3.org/1999/xhtml'
        || !tags.has(node.localName)) continue;
      if (node.localName === 'style') {
        const element = document.createElement('style');
        element.textContent = node.textContent;
        target.append(element);
        continue;
      }
      if (node.localName === 'button') {
        const id = node.getAttribute('data-action');
        if (!labels.has(id)) continue;
        const element = actionButton(id);
        copyAttributes(element, node, ['class', 'id', 'style', 'title']);
        for (const attribute of node.attributes) {
          if (attribute.name.startsWith('aria-')) element.setAttribute(attribute.name, attribute.value);
        }
        target.append(element);
        continue;
      }
      if (node.localName === 'input'
        && !acceptInput(node.getAttribute('type'), node.getAttribute('name'), node.getAttribute('value'))) continue;
      const chart = pendingCharts.get(node.getAttribute('data-chart'));
      if (chart) {
        pendingCharts.delete(chart.id);
        target.append(drawChart(chart));
        continue;
      }
      const block = pendingBlocks.get(node.getAttribute('data-block'));
      if (block) {
        pendingBlocks.delete(block.id);
        target.append(drawBlock(block, bindOption));
        continue;
      }
      const element = document.createElement(node.localName);
      copyAttributes(element, node, ['class', 'id', 'style', 'title', 'lang', 'dir', 'role']);
      for (const attribute of node.attributes) {
        if (attribute.name.startsWith('aria-')) element.setAttribute(attribute.name, attribute.value);
      }
      if (node.localName === 'input') {
        element.type = node.getAttribute('type');
        const field = fieldById.get(node.getAttribute('name'));
        if (field) bindControl(element, field);
        copyAttributes(element, node, ['name', 'value']);
        if (field && !field.options && !element.hasAttribute('aria-label')) element.setAttribute('aria-label', field.label);
        if (node.hasAttribute('checked')) {
          element.setAttribute('checked', '');
          element.checked = true;
        }
        if (node.hasAttribute('disabled')) element.setAttribute('disabled', '');
      } else if (node.localName === 'label' || node.localName === 'output') {
        copyAttributes(element, node, ['for']);
      } else if (node.localName === 'details') {
        if (node.hasAttribute('open')) element.setAttribute('open', '');
      } else if (node.localName === 'ol') {
        copyAttributes(element, node, ['start']);
      } else if (node.localName === 'td' || node.localName === 'th') {
        copyAttributes(element, node, ['colspan', 'rowspan', 'scope']);
      }
      copy(node.childNodes, element, depth + 1);
      target.append(element);
    }
  }

  copy(source.content.childNodes, root, 0);
  for (const block of pendingBlocks.values()) root.append(drawBlock(block, bindOption));
  for (const chart of pendingCharts.values()) root.append(drawChart(chart));
  root.append(...fields.filter(field => controls.get(field.id).length === 0).map(defaultField));
  if (autoActions && unplacedActions.size) {
    const row = document.createElement('div');
    row.className = 'dsh-actions';
    row.append(...[...unplacedActions].map(actionButton));
    root.append(row);
  }

  const inputs = [...controls.values()].flat().map(input => [input, input.disabled]);
  window.addEventListener('message', ({ source, data }) => {
    if (source === parent && data?.channel === channel && data.token === token && data.lock) applyLock(data.lock, inputs, buttons, writable);
  });

  const viewControls = [...root.querySelectorAll('input, details')];
  const isToggle = element => element.type === 'radio' || element.type === 'checkbox';
  const readState = () => viewControls.map(element => (element.localName === 'details' ? element.open
    : isToggle(element) ? element.checked : element.value.slice(0, limits.text)));
  if (Array.isArray(state) && state.length === viewControls.length) {
    viewControls.forEach((element, index) => {
      const value = state[index];
      if (element.localName === 'details') element.open = value === true;
      else if (isToggle(element)) element.checked = value === true;
      else if (typeof value === 'string') element.value = value;
    });
  }
  function showOutputs() {
    for (const output of root.querySelectorAll('output[for]')) {
      const field = fieldById.get(output.getAttribute('for'));
      if (field && !field.options) output.textContent = controls.get(field.id)[0].value;
    }
  }
  let lastState = JSON.stringify(readState());
  function reportState() {
    showOutputs();
    const next = readState();
    const key = JSON.stringify(next);
    if (key === lastState || next.length > limits.state) return;
    lastState = key;
    parent.postMessage({ channel, token, state: next }, '*');
  }
  showOutputs();
  for (const type of ['input', 'change', 'toggle']) root.addEventListener(type, reportState, true);
  if (!root.textContent.trim()) {
    const empty = document.createElement('p');
    empty.textContent = emptyLabel;
    root.append(empty);
  }

  let lastHeight = -1;
  let queued = false;
  function report() {
    queued = false;
    const body = document.body;
    if (!body || !root) return;
    const style = getComputedStyle(body);
    const margins = (parseFloat(style.marginTop) || 0) + (parseFloat(style.marginBottom) || 0);
    const height = Math.ceil(body.scrollHeight + margins);
    if (height === lastHeight) return;
    lastHeight = height;
    parent.postMessage({ channel, token, height }, '*');
  }
  function schedule() {
    if (queued) return;
    queued = true;
    requestAnimationFrame(report);
  }
  if (typeof ResizeObserver === 'function') new ResizeObserver(schedule).observe(document.body);
  window.addEventListener('load', schedule, { once: true });
  window.addEventListener('resize', schedule);
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(schedule, () => {});
  schedule();
}

const THEME_STYLE = `:root { color-scheme: light dark; font: 14px system-ui, sans-serif;
        --dsh-page: Canvas; --dsh-bg: Canvas; --dsh-surface: Canvas; --dsh-fg: CanvasText; --dsh-muted: GrayText;
        --dsh-border: color-mix(in srgb, CanvasText 18%, transparent); --dsh-accent: light-dark(#257de0, #338ced);
        --dsh-success: light-dark(#008a17, #0aac23); --dsh-warning: light-dark(#f2a600, #d28e05); --dsh-danger: light-dark(#ec4647, #eb6263); }`;
const RICH_STYLE = `
      :root { --dsh-series-1: light-dark(#257de0, #338ced); --dsh-series-2: light-dark(#f47230, #e76624);
        --dsh-series-3: light-dark(#00b894, #00a888); --dsh-series-4: light-dark(#f2a600, #d28e05);
        --dsh-series-5: light-dark(#8b5cf6, #9b7bf0); --dsh-series-6: light-dark(#d6457f, #d9568c); }
      .dsh-chart { margin: 12px 0; } .dsh-chart figcaption { font-weight: 600; margin-bottom: 4px; }
      .dsh-chart-stage { position: relative; min-height: 200px; } .dsh-chart svg { display: block; }
      .dsh-chart text { font: 11px system-ui, sans-serif; fill: var(--dsh-muted); }
      .dsh-chart .dsh-value { fill: var(--dsh-fg); }
      .dsh-chart .dsh-total { font-size: 18px; font-weight: 650; fill: var(--dsh-fg); }
      .dsh-grid, .dsh-zero { stroke: var(--dsh-border); } .dsh-zero { stroke: var(--dsh-muted); }
      .dsh-band { fill: var(--dsh-fg); opacity: .06; } .dsh-dot { stroke: var(--dsh-bg); stroke-width: 2; }
      .dsh-legend { display: flex; flex-wrap: wrap; gap: 4px 14px; font-size: 12px; color: var(--dsh-muted); }
      .dsh-legend i { display: inline-block; width: 10px; height: 10px; border-radius: 3px; margin-inline-end: 5px; }
      .dsh-tooltip { position: absolute; top: 0; pointer-events: none; padding: 6px 8px; border-radius: 6px; font-size: 12px;
        background: var(--dsh-bg); color: var(--dsh-fg); border: 1px solid var(--dsh-border); max-width: 100%; box-sizing: border-box; }
      .dsh-chart-data { font-size: 12px; color: var(--dsh-muted); overflow-x: auto; }
      .dsh-chart-data th, .dsh-chart-data td { padding: 3px 8px; text-align: end; font-variant-numeric: tabular-nums; }
      .dsh-field { display: flex; flex-wrap: wrap; align-items: center; gap: 6px 14px; margin: 12px 0; padding: 0; border: 0; }
      .dsh-field legend, .dsh-field > span { font-weight: 600; padding: 0; margin-bottom: 4px; }
      .dsh-field input:not([type=radio], [type=checkbox]), .dsh-actions button { font: inherit; padding: 6px 10px; border-radius: 8px;
        border: 1px solid var(--dsh-border); background: var(--dsh-page); color: var(--dsh-fg); max-width: 100%; box-sizing: border-box; }
      .dsh-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }
      main input[data-locked], main label:has(input[data-locked]), main button:disabled { cursor: not-allowed; }
      main input[data-locked]:not([type=radio], [type=checkbox]), main button:disabled { opacity: .6; }`;

function framePayload(preview, token, writable, emptyLabel, { theme = null, state = null } = {}) {
  return JSON.stringify({
    html: preview.html,
    actions: preview.actions.map(({ id, label }) => ({ id, label })),
    // HTML on its own may leave an action out on purpose; a card drawn from data has no other place for its buttons.
    autoActions: Boolean(preview.fields || preview.blocks || preview.charts),
    fields: preview.fields ?? [], blocks: preview.blocks ?? [], charts: preview.charts ?? [], palette: preview.theme ?? null,
    limits: { text: TEXT_VALUE_LIMIT, state: STATE_LIMIT },
    channel: CHANNEL, token, writable, emptyLabel, theme, state,
  }).replaceAll('<', '\\u003c');
}

function richDocument(preview, token, writable, emptyLabel, language = 'en', view) {
  const payload = framePayload(preview, token, writable, emptyLabel, view);
  const csp = "default-src 'none'; script-src 'nonce-" + token + "'; style-src 'unsafe-inline'; "
    + "img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'";
  return `<!doctype html><html lang="${language === 'zh' ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      ${THEME_STYLE}${RICH_STYLE}${BLOCK_STYLE}
      html, body { margin: 0; }
      body { background: var(--dsh-page); color: var(--dsh-fg); overflow-wrap: anywhere; }
      main { display: flow-root; }
    </style></head><body><main></main><script nonce="${token}">
      const payload = ${payload};
      (${themeBootstrap.toString()})(payload);
      (${richBootstrap.toString()})(payload, ${chartElement.toString()}, ${blockElement.toString()}, ${applyLock.toString()});
    </script></body></html>`;
}

function frameDocument(preview, token, writable, emptyLabel, language = 'en', view = undefined) {
  if (preview.kind === 'rich') return richDocument(preview, token, writable, emptyLabel, language, view);
  const payload = framePayload(preview, token, writable, emptyLabel, view);
  const csp = `default-src 'none'; script-src 'nonce-${token}'; style-src 'nonce-${token}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="${language === 'zh' ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style nonce="${token}">
      ${THEME_STYLE}
      body { margin: 0; padding: 12px; background: var(--dsh-page); color: var(--dsh-fg); overflow-wrap: anywhere; }
      h1, h2, h3, h4 { margin-block: .45em; } p { margin-block: .5em; }
      pre { white-space: pre-wrap; } table { border-collapse: collapse; max-width: 100%; }
      td, th { padding: .35em .55em; border: 1px solid var(--dsh-border); text-align: start; }
      button { font: inherit; padding: .4em .75em; margin: .15em .4em .15em 0; }
    </style></head><body><main></main><script nonce="${token}">
      const payload = ${payload};
      (${themeBootstrap.toString()})(payload);
      (${previewBootstrap.toString()})(payload);
    </script></body></html>`;
}

export { frameDocument, themeBootstrap, applyLock };
