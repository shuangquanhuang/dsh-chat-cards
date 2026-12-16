window.__ModuleLoader__.load({
  id: '@local/dsh-html-preview',
  factory(require) {
    const { createElement: h, useId, useEffect, useMemo, useRef, useState, useSyncExternalStore } = require('react');
const TOOL_NAME = 'show_chat_preview';
const CHANNEL = 'dsh-chat-preview/v1';
const EMPTY = Object.freeze([]);
const HTML_LIMIT = 16000;
const RICH_HTML_LIMIT = 64000;
const PREVIEW_TEXT_LIMIT = 400000;
const RICH_HEIGHT_MIN = 160;
const RICH_HEIGHT_MAX = 1200;
const TEXT_VALUE_LIMIT = 200;
const STATE_LIMIT = 400;
const ID_PATTERN = /^[a-z][a-z0-9-]{0,31}$/;
// Written by the host's spill policy when it replaces an oversized result text.
const SPILL_MARK = 'Full formatted result stored at:';

function boundedText(value, max) {
  return typeof value === 'string' && value.length <= max && value.trim() !== '';
}

function unique(values) {
  return new Set(values).size === values.length;
}

/** Normalize a bounded list with unique ids; undefined means absent, null means invalid. */
function normalizeList(list, max, normalize) {
  if (list === undefined) return undefined;
  if (!Array.isArray(list) || list.length > max) return null;
  const items = list.map(item => (item && typeof item === 'object' && typeof item.id === 'string'
    && ID_PATTERN.test(item.id) ? normalize(item) : null));
  return items.every(Boolean) && unique(items.map(item => item.id)) ? items : null;
}

function normalizeField({ id, label, type, options, min, max, step }) {
  if (!boundedText(label, 64)) return null;
  const field = { id, label: label.trim(), type };
  if (type === 'text') return field;
  if (type === 'number') {
    for (const [key, number] of Object.entries({ min, max, step })) {
      if (number === undefined) continue;
      if (!Number.isFinite(number)) return null;
      field[key] = number;
    }
    return min > max || step <= 0 ? null : field;
  }
  if (type !== 'choice' && type !== 'multi') return null;
  if (!Array.isArray(options) || options.length < 1 || options.length > 12) return null;
  if (!options.every(option => option && boundedText(option.value, 64) && boundedText(option.label, 64))) return null;
  field.options = options.map(option => ({ value: option.value, label: option.label.trim() }));
  return unique(field.options.map(option => option.value)) ? field : null;
}

function normalizeChart({ id, type, title, unit, labels, series }) {
  if ((type !== 'bar' && type !== 'line') || !boundedText(title, 80)) return null;
  if (unit !== undefined && !boundedText(unit, 16)) return null;
  if (!Array.isArray(labels) || labels.length < 1 || labels.length > 24
    || !labels.every(label => boundedText(label, 40))) return null;
  if (!Array.isArray(series) || series.length < 1 || series.length > 4) return null;
  if (!series.every(item => item && boundedText(item.name, 40) && Array.isArray(item.values)
    && item.values.length === labels.length
    && item.values.every(number => Number.isFinite(number) && Math.abs(number) <= 1e15))) return null;
  return {
    id, type, title: title.trim(), ...(unit === undefined ? {} : { unit: unit.trim() }), labels: [...labels],
    series: series.map(item => ({ name: item.name.trim(), values: [...item.values] })),
  };
}

function normalizePreview(value) {
  if (!value || value.version !== 1 || !boundedText(value.title, 160)) return null;
  if (value.kind !== 'choices' && value.kind !== 'html' && value.kind !== 'rich') return null;
  if (!Array.isArray(value.actions) || value.actions.length > 5) return null;
  if (value.kind === 'choices' && value.actions.length < 2) return null;
  if (value.kind === 'html' && !boundedText(value.html, HTML_LIMIT)) return null;
  if (value.kind === 'rich' && !boundedText(value.html, RICH_HTML_LIMIT)) return null;
  const actions = [];
  const ids = new Set();
  for (const action of value.actions) {
    if (!action || typeof action.id !== 'string' || !ID_PATTERN.test(action.id)
      || ids.has(action.id) || !boundedText(action.label, 64) || !boundedText(action.message, 240)) return null;
    ids.add(action.id);
    actions.push({ id: action.id, label: action.label.trim(), message: action.message.trim() });
  }
  if (new Set(actions.map(action => action.label)).size !== actions.length) return null;
  const fields = normalizeList(value.fields, 8, normalizeField);
  const charts = normalizeList(value.charts, 4, normalizeChart);
  if (fields === null || charts === null) return null;
  if (value.kind !== 'rich' && (fields?.length || charts?.length)) return null;
  if (fields?.length && !actions.length) return null;
  return {
    version: 1, kind: value.kind, title: value.title.trim(), actions,
    ...(value.kind === 'html' || value.kind === 'rich' ? { html: value.html } : {}),
    ...(fields?.length ? { fields } : {}),
    ...(charts?.length ? { charts } : {}),
  };
}

function parsePreview(text) {
  if (typeof text !== 'string' || text.length > PREVIEW_TEXT_LIMIT) return null;
  try {
    return normalizePreview(JSON.parse(text));
  } catch {
    return null;
  }
}

/** Metadata is authoritative. Older results only have text, which the host may have truncated. */
function resultPreview(meta, content, callArguments) {
  if (meta !== undefined && meta !== null) return normalizePreview(meta);
  if (!Array.isArray(content)) return null;
  const text = content.find(part => part && typeof part === 'object' && part.type === 'text')?.text;
  const preview = parsePreview(text);
  if (preview || typeof text !== 'string' || !text.includes(SPILL_MARK)) return preview;
  return typeof callArguments === 'string' ? parsePreview(callArguments) : normalizePreview(callArguments);
}

function collectPreviews(entries) {
  const calls = new Map();
  const byTurn = new Map();
  const seenSeq = new Set();
  if (!Array.isArray(entries)) return byTurn;
  for (const entry of entries) {
    try {
      if (!entry || typeof entry !== 'object' || entry.type !== 'event') continue;
      const event = entry.event;
      if (!event || typeof event !== 'object') continue;
      const { type, data, seq, surfaceOp } = event;
      if (!data || typeof data !== 'object') continue;
      if (type === 'tool/call') {
        if (typeof data.callId !== 'string' || data.callId.length === 0) continue;
        calls.set(data.callId, { name: data.name, turn: data.turn, arguments: data.arguments });
        continue;
      }
      let content;
      let turn;
      let callArguments;
      if (type === 'tool/result') {
        if (surfaceOp !== 'append') continue;
        const message = data.message;
        if (!message || typeof message !== 'object' || message.isError === true) continue;
        const callId = message.source?.callId;
        if (typeof callId !== 'string') continue;
        const call = calls.get(callId);
        if (call?.name !== TOOL_NAME) continue;
        turn = data.turn;
        content = message.content;
        callArguments = call.arguments;
      } else if (type === 'tool/ptc-dispatch') {
        if (data.name !== TOOL_NAME || data.isError !== false) continue;
        turn = data.turn ?? (typeof data.rootCallId === 'string' ? calls.get(data.rootCallId)?.turn : undefined);
        content = data.content;
        callArguments = data.arguments;
      } else continue;
      if (!Number.isInteger(turn)) continue;
      if (!Number.isSafeInteger(seq) || seq < 0 || seenSeq.has(seq)) continue;
      const preview = resultPreview(data.meta, content, callArguments);
      if (!preview) continue;
      const cards = byTurn.get(turn) ?? [];
      cards.push({ seq, preview });
      byTurn.set(turn, cards);
      seenSeq.add(seq);
    } catch {
      continue;
    }
  }
  return byTurn;
}

/** Data of a message from the bound opaque frame carrying exactly the expected keys. */
function frameData(event, frame, token, keys) {
  if (!frame || event.source !== frame || event.origin !== 'null') return undefined;
  const { data } = event;
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== keys.length + 2
    || data.channel !== CHANNEL || data.token !== token || !keys.every(key => Object.hasOwn(data, key))) return undefined;
  return data;
}

function validValue(field, value) {
  if (field.type === 'text') {
    return typeof value === 'string' && value.length <= TEXT_VALUE_LIMIT && !/[\u0000-\u001f\u007f]/.test(value);
  }
  if (field.type === 'number') {
    return value === null || (Number.isFinite(value) && !(value < field.min) && !(value > field.max));
  }
  const known = item => field.options.some(option => option.value === item);
  if (field.type === 'choice') return value === null || known(value);
  return Array.isArray(value) && value.every(known) && unique(value);
}

/** The declared action; on cards with fields, a copy that also carries the validated values. */
function readFrameAction(event, frame, token, actions, fields = EMPTY) {
  const data = frameData(event, frame, token, fields.length ? ['action', 'values'] : ['action']);
  const action = data && actions.find(candidate => candidate.id === data.action);
  if (!action || !fields.length) return action;
  const { values } = data;
  if (!values || typeof values !== 'object' || Object.keys(values).length !== fields.length
    || !fields.every(field => Object.hasOwn(values, field.id) && validValue(field, values[field.id]))) return undefined;
  return { ...action, values };
}

function readFrameHeight(event, frame, token) {
  const height = frameData(event, frame, token, ['height'])?.height;
  if (!Number.isFinite(height)) return undefined;
  return Math.min(RICH_HEIGHT_MAX, Math.max(RICH_HEIGHT_MIN, Math.round(height)));
}

/** View state of the frame's controls in document order: on/off or entered text. */
function readFrameState(event, frame, token) {
  const state = frameData(event, frame, token, ['state'])?.state;
  if (!Array.isArray(state) || state.length > STATE_LIMIT || !state.every(item => typeof item === 'boolean'
    || (typeof item === 'string' && item.length <= TEXT_VALUE_LIMIT))) return undefined;
  return state;
}

/** Full text shown for confirmation and then sent unchanged. */
function composeMessage(action, fields, unset) {
  if (!fields?.length || !action.values) return action.message;
  const lines = fields.map(field => {
    const value = action.values[field.id];
    const text = field.options
      ? field.options.filter(option => [value].flat().includes(option.value)).map(option => option.label).join(', ')
      : value === null ? '' : String(value).trim();
    return `- ${field.label}: ${text || unset}`;
  });
  return `${action.message}\n\n${lines.join('\n')}`;
}



/** Apply the host theme now and whenever the host posts a new one. Runs inside the frame. */
function themeBootstrap({ theme, token, channel }) {
  const root = document.documentElement;
  function apply(next) {
    if (!next || typeof next !== 'object') return;
    if (next.scheme === 'light' || next.scheme === 'dark') root.style.colorScheme = next.scheme;
    for (const [name, value] of Object.entries(next.vars ?? {})) {
      if (name.startsWith('--dsh-')) root.style.setProperty(name, value);
    }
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
  const { labels, series, unit } = chart;
  const number = new Intl.NumberFormat(zh ? 'zh-CN' : 'en', { maximumFractionDigits: 2 });
  const all = series.flatMap(item => item.values);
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
    if (chart.type === 'bar') { low = Math.min(0, low); high = Math.max(0, high); }
    if (low === high) { low -= chart.type === 'bar' ? 0 : Math.abs(low) / 10 || 1; high += Math.abs(high) / 10 || 1; }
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
  figure.append(html('figcaption', '', unit ? `${chart.title} (${unit})` : chart.title));
  if (series.length > 1) {
    const legend = html('div', 'dsh-legend');
    series.forEach((item, index) => {
      const entry = html('span', '', item.name);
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
  function draw() {
    const width = Math.floor(stage.clientWidth);
    if (!width || width === drawnWidth) return;
    drawnWidth = width;
    tooltip.hidden = true;
    const left = Math.max(...ticks.map(tick => textWidth(axis.format(tick)))) + 10;
    const band = Math.max(1, width - left - plot.right) / labels.length;
    const center = index => left + band * (index + 0.5);
    const picture = document.createElementNS(ns, 'svg');
    for (const [name, value] of Object.entries({ width, height, viewBox: `0 0 ${width} ${height}`, role: 'img', 'aria-label': chart.title })) {
      picture.setAttribute(name, value);
    }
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
    if (chart.type === 'bar') {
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
        svg('polyline', { fill: 'none', stroke: color, 'stroke-width': 2, 'stroke-linejoin': 'round', 'stroke-linecap': 'round',
          points: item.values.map((value, index) => `${center(index)},${y(value)}`).join(' ') }, picture);
        svg('circle', { class: 'dsh-dot', cx: center(labels.length - 1), cy: y(item.values.at(-1)), r: 4, fill: color }, picture);
      });
    }
    function show(event) {
      const index = Math.min(labels.length - 1, Math.max(0, Math.floor((event.clientX - stage.getBoundingClientRect().left - left) / band)));
      marker.setAttribute('x', left + index * band);
      marker.setAttribute('visibility', 'visible');
      tooltip.replaceChildren(html('strong', '', labels[index]),
        ...series.map(item => html('div', '', `${item.name}: ${number.format(item.values[index])}${unit ? ` ${unit}` : ''}`)));
      tooltip.hidden = false;
      const half = tooltip.offsetWidth / 2;
      tooltip.style.left = `${Math.max(0, Math.min(width - half * 2, center(index) - half))}px`;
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

function richBootstrap({ html, actions, fields, charts, state, limits, token, channel, writable, emptyLabel }, drawChart) {
  const tags = new Set(('article aside b blockquote br button caption code dd details div dl dt em '
    + 'figcaption figure h1 h2 h3 h4 hr i input kbd label li ol output p pre s section small span strong '
    + 'style summary table tbody td th thead tr ul').split(' '));
  const labels = new Map(actions.map(action => [action.id, action.label]));
  const source = document.createElement('template');
  source.innerHTML = html;
  const root = document.querySelector('main');
  let count = 0;
  const fieldById = new Map(fields.map(field => [field.id, field]));
  const controls = new Map(fields.map(field => [field.id, []]));
  const pendingCharts = new Map(charts.map(chart => [chart.id, chart]));
  const unplacedActions = new Set(labels.keys());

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
  for (const chart of pendingCharts.values()) root.append(drawChart(chart));
  if (fields.length) {
    root.append(...fields.filter(field => controls.get(field.id).length === 0).map(defaultField));
    if (unplacedActions.size) {
      const row = document.createElement('div');
      row.className = 'dsh-actions';
      row.append(...[...unplacedActions].map(actionButton));
      root.append(row);
    }
  }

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
        --dsh-bg: Canvas; --dsh-surface: Canvas; --dsh-fg: CanvasText; --dsh-muted: GrayText;
        --dsh-border: color-mix(in srgb, CanvasText 18%, transparent); --dsh-accent: light-dark(#257de0, #338ced);
        --dsh-success: light-dark(#008a17, #0aac23); --dsh-warning: light-dark(#f2a600, #d28e05); --dsh-danger: light-dark(#ec4647, #eb6263); }`;
const RICH_STYLE = `
      :root { --dsh-series-1: light-dark(#257de0, #338ced); --dsh-series-2: light-dark(#f47230, #e76624);
        --dsh-series-3: light-dark(#00b894, #00a888); --dsh-series-4: light-dark(#f2a600, #d28e05); }
      .dsh-chart { margin: 12px 0; } .dsh-chart figcaption { font-weight: 600; margin-bottom: 4px; }
      .dsh-chart-stage { position: relative; min-height: 200px; } .dsh-chart svg { display: block; }
      .dsh-chart text { font: 11px system-ui, sans-serif; fill: var(--dsh-muted); }
      .dsh-chart .dsh-value { fill: var(--dsh-fg); }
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
        border: 1px solid var(--dsh-border); background: var(--dsh-bg); color: var(--dsh-fg); max-width: 100%; box-sizing: border-box; }
      .dsh-actions { display: flex; flex-wrap: wrap; gap: 8px; margin: 12px 0; }`;

function framePayload(preview, token, writable, emptyLabel, { theme = null, state = null } = {}) {
  return JSON.stringify({
    html: preview.html,
    actions: preview.actions.map(({ id, label }) => ({ id, label })),
    fields: preview.fields ?? [], charts: preview.charts ?? [],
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
      ${THEME_STYLE}${RICH_STYLE}
      html, body { margin: 0; }
      body { background: var(--dsh-bg); color: var(--dsh-fg); overflow-wrap: anywhere; }
      main { display: flow-root; }
    </style></head><body><main></main><script nonce="${token}">
      const payload = ${payload};
      (${themeBootstrap.toString()})(payload);
      (${richBootstrap.toString()})(payload, ${chartElement.toString()});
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
      body { margin: 0; padding: 12px; background: var(--dsh-bg); color: var(--dsh-fg); overflow-wrap: anywhere; }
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


    const name = 'local-html-preview';
    const dictionaries = {
      en: {
        open: 'Open HTML preview', close: 'Close preview', confirm: 'Send this message', cancel: 'Cancel',
        readOnly: 'This session is read-only.', sending: 'Sending…', queued: 'Queued',
        failed: 'Couldn’t send. Try again.', empty: 'The preview contains no supported content.', unset: '(not set)',
      },
      zh: {
        open: '打开 HTML 预览', close: '关闭预览', confirm: '发送这条消息', cancel: '取消',
        readOnly: '当前会话为只读。', sending: '正在发送…', queued: '已加入发送队列',
        failed: '发送失败，请重试。', empty: '预览中没有可显示的内容。', unset: '（未填写）',
      },
    };
    const buttonStyle = {
      font: 'inherit', color: 'inherit', border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-module-platform)', borderRadius: 8,
      minHeight: 32, padding: '4px 10px', maxWidth: '100%', overflowWrap: 'anywhere',
    };
    const rowStyle = { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 };
    const subscribeNone = () => () => {};
    const windowCache = new WeakMap();

    function cardsInTurn(snapshot, turn) {
      if (!snapshot) return EMPTY;
      let cards = windowCache.get(snapshot);
      if (!cards) {
        cards = collectPreviews(snapshot.entries);
        windowCache.set(snapshot, cards);
      }
      return cards.get(turn) ?? EMPTY;
    }

    const STATE_KEY = 'dsh-chat-preview:state:v1';
    const STATE_CARDS = 50;
    /** Control state of recent cards, oldest first. Storage is best effort; memory covers this page. */
    const viewStates = new Map();
    function readViewState(key) {
      if (viewStates.has(key)) return viewStates.get(key);
      try {
        const saved = JSON.parse(window.localStorage.getItem(STATE_KEY));
        return (Array.isArray(saved) ? saved : []).find(entry => Array.isArray(entry) && entry[0] === key)?.[1] ?? null;
      } catch {
        return null;
      }
    }
    function writeViewState(key, state) {
      viewStates.delete(key);
      viewStates.set(key, state);
      if (viewStates.size > STATE_CARDS) viewStates.delete(viewStates.keys().next().value);
      try {
        let saved = null;
        try { saved = JSON.parse(window.localStorage.getItem(STATE_KEY)); } catch { /* Replace a damaged record. */ }
        const others = (Array.isArray(saved) ? saved : []).filter(entry => Array.isArray(entry) && entry[0] !== key);
        window.localStorage.setItem(STATE_KEY, JSON.stringify([...others, [key, state]].slice(-STATE_CARDS)));
      } catch { /* Storage may be blocked or full. */ }
    }

    const THEME_TOKENS = {
      '--dsh-bg': '--dsw-alias-bg-base', '--dsh-surface': '--dsw-alias-bg-module-platform',
      '--dsh-fg': '--dsw-alias-label-primary', '--dsh-muted': '--dsw-alias-label-secondary',
      '--dsh-border': '--dsw-alias-border-l2', '--dsh-success': '--dsw-alias-state-success-primary',
      '--dsh-warning': '--dsw-alias-state-warn-primary', '--dsh-danger': '--dsw-alias-state-error-primary',
      '--dsh-accent': '--dsw-alias-state-business-primary',
    };
    function readTheme() {
      const body = window.document?.body;
      if (!body) return null;
      const style = window.getComputedStyle(body);
      const vars = {};
      for (const [name, token] of Object.entries(THEME_TOKENS)) {
        const value = style.getPropertyValue(token).trim();
        if (value) vars[name] = value;
      }
      return { scheme: body.hasAttribute('data-ds-dark-theme') ? 'dark' : 'light', vars };
    }

    function button(label, onClick, disabled = false, options = {}) {
      return h('button', { type: 'button', style: buttonStyle, onClick, disabled, ...options }, label);
    }

    function HtmlFrame({ preview, writable, access, onAction, onResize, t, language, height, stateKey }) {
      const iframe = useRef(null);
      const tokenRef = useRef(null);
      const tokenWritable = useRef(null);
      if (tokenRef.current === null || tokenWritable.current !== writable) {
        tokenRef.current = Array.from(crypto.getRandomValues(new Uint8Array(16)),
          byte => byte.toString(16).padStart(2, '0')).join('');
        tokenWritable.current = writable;
      }
      const token = tokenRef.current;
      const emptyLabel = t('empty');
      const srcDoc = useMemo(() => frameDocument(preview, token, writable, emptyLabel, language,
        { theme: readTheme(), state: readViewState(stateKey) }), [preview, token, writable, emptyLabel, language, stateKey]);
      function sendTheme() {
        iframe.current?.contentWindow?.postMessage({ channel: CHANNEL, token: tokenRef.current, theme: readTheme() }, '*');
      }
      useEffect(() => {
        if (typeof window.MutationObserver !== 'function') return undefined;
        const observer = new window.MutationObserver(sendTheme);
        observer.observe(window.document.documentElement, { attributes: true });
        observer.observe(window.document.body, { attributes: true });
        return () => observer.disconnect();
      }, []);
      useEffect(() => {
        function receive(event) {
          const frame = iframe.current?.contentWindow;
          const action = readFrameAction(event, frame, token, preview.actions, preview.fields);
          if (action && access.getSnapshot() === true) onAction(action);
          const nextHeight = readFrameHeight(event, frame, token);
          if (nextHeight !== undefined) onResize?.(nextHeight);
          const state = preview.kind === 'rich' ? readFrameState(event, frame, token) : undefined;
          if (state) writeViewState(stateKey, state);
        }
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
      }, [token, preview, access, onAction, onResize, stateKey]);
      return h('iframe', {
        title: preview.title, ref: iframe, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer', srcDoc, onLoad: sendTheme,
        style: { display: 'block', width: '100%', height: preview.kind === 'rich' ? height : 240, border: 0, marginTop: 8 },
      });
    }

    return {
      inject: ['slots', 'sessions', 'locale', 'remoteAccess'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(name, dictionaries), 'HTML preview translations');
        const bindingIds = new WeakMap();
        let nextBindingId = 0;
        const actionStores = new WeakMap();

        function bindingKey(binding) {
          let identity = bindingIds.get(binding);
          if (identity === undefined) {
            identity = ++nextBindingId;
            bindingIds.set(binding, identity);
          }
          return identity;
        }

        function createActionStore(binding) {
          let states = new Map();
          const listeners = new Set();
          function set(actionId, next) {
            if (states.get(actionId) === next) return;
            states = new Map(states);
            states.set(actionId, next);
            for (const listener of [...listeners]) listener();
          }
          return {
            subscribe(listener) {
              listeners.add(listener);
              return () => { listeners.delete(listener); };
            },
            getSnapshot() { return states; },
            submit(action) {
              const current = states.get(action.id);
              if (current === 'sending' || current === 'queued') return;
              set(action.id, 'sending');
              let pending;
              try {
                pending = binding.session.prompt([{ type: 'text', text: action.message }], 'queue');
              } catch {
                set(action.id, 'failed');
                return;
              }
              Promise.resolve(pending).then(result => {
                set(action.id, result && result.ok === true ? 'queued' : 'failed');
              }, () => { set(action.id, 'failed'); });
            },
          };
        }

        function storeFor(binding, cardSeq) {
          let cards = actionStores.get(binding);
          if (!cards) {
            cards = new Map();
            actionStores.set(binding, cards);
          }
          let store = cards.get(cardSeq);
          if (!store) {
            store = createActionStore(binding);
            cards.set(cardSeq, store);
          }
          return store;
        }

        function PreviewCard({ preview, binding, writable, access, cardSeq, t }) {
          const heading = useId();
          const frameRegion = useId();
          const messageId = useId();
          const confirmation = useRef(null);
          const openControl = useRef(null);
          const returnFocus = useRef(null);
          const alive = useRef(true);
          const pendingRef = useRef(null);
          const store = storeFor(binding, cardSeq);
          const states = useSyncExternalStore(store.subscribe, store.getSnapshot);
          const [open, setOpen] = useState(preview.kind === 'rich');
          const [frameHeight, setFrameHeight] = useState(360);
          const [pending, setPending] = useState(null);
          const [lastActionId, setLastActionId] = useState(null);
          function updatePending(next) {
            pendingRef.current = next;
            setPending(next);
          }
          useEffect(() => {
            if (pending) confirmation.current?.focus();
            else returnFocus.current?.focus();
          }, [pending]);
          useEffect(() => {
            alive.current = true;
            function invalidate() {
              if (access.getSnapshot() !== true && pendingRef.current !== null) {
                pendingRef.current = null;
                setPending(null);
              }
            }
            invalidate();
            const unsubscribe = access.subscribe(invalidate);
            return () => {
              alive.current = false;
              unsubscribe();
            };
          }, [access]);
          useEffect(() => {
            const current = pendingRef.current;
            if (current && states.get(current.id) === 'queued') updatePending(null);
          }, [states]);

          function allowed() {
            return access.getSnapshot() === true && ctx.sessions.binding(binding.sessionId) === binding;
          }
          function attemptSend(action, fromConfirmation = false) {
            if (!alive.current || !allowed()) return;
            if (fromConfirmation && pendingRef.current !== action) return;
            const state = store.getSnapshot().get(action.id);
            if (state === 'sending' || state === 'queued') return;
            setLastActionId(action.id);
            store.submit(action);
          }

          const lastState = lastActionId === null ? undefined : states.get(lastActionId);
          const lastAction = lastActionId === null ? undefined : preview.actions.find(action => action.id === lastActionId);
          const status = !writable && preview.actions.length ? t('readOnly')
            : lastState === 'queued' ? `${t('queued')} · ${lastAction?.label ?? ''}`
            : lastState === 'sending' ? t('sending')
            : lastState === 'failed' ? t('failed') : '';
          const isHtml = preview.kind === 'html';
          const isRich = preview.kind === 'rich';
          function toggle() {
            updatePending(null);
            setOpen(!open);
          }
          function selectAction(action, trigger) {
            if (!alive.current || !allowed()) return;
            const state = store.getSnapshot().get(action.id);
            if (state === 'sending' || state === 'queued') return;
            returnFocus.current = trigger ?? openControl.current;
            setLastActionId(null);
            updatePending({ ...action, message: composeMessage(action, preview.fields, t('unset')) });
          }

          return h('section', {
            'aria-labelledby': heading,
            style: { marginBlock: 8, padding: 12, borderRadius: 10, overflowWrap: 'anywhere',
              border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-primary)' },
          }, h('div', { id: heading, style: { fontWeight: 600 } }, preview.title),
          !isRich && h('div', { style: rowStyle }, isHtml
            ? button(t(open ? 'close' : 'open'), toggle, false, { ref: openControl, 'aria-expanded': open, 'aria-controls': frameRegion })
            : preview.actions.map(action => {
              const state = states.get(action.id);
              const disabled = !writable || state === 'sending' || state === 'queued';
              return button(action.label, event => {
                if (action.label === action.message) attemptSend(action);
                else selectAction(action, event.currentTarget);
              }, disabled, { key: action.id, 'aria-disabled': disabled });
            })),
          (isHtml || isRich) && h('div', { id: frameRegion, hidden: isHtml && !open }, (isRich || open) && h(HtmlFrame, { preview, writable, t,
            access, height: frameHeight, stateKey: JSON.stringify([binding.sessionId, cardSeq]), onResize: isRich ? setFrameHeight : undefined,
            language: t('open') === dictionaries.zh.open ? 'zh' : 'en',
            onAction: selectAction })),
          pending && writable && h('div', null,
            h('p', { id: messageId, style: { marginBlock: 8, whiteSpace: 'pre-wrap', unicodeBidi: 'plaintext' } }, pending.message),
            h('div', { style: rowStyle },
              button(t('confirm'), () => attemptSend(pending, true),
                states.get(pending.id) === 'sending' || states.get(pending.id) === 'queued', {
                ref: confirmation, 'aria-describedby': messageId,
                'aria-disabled': states.get(pending.id) === 'sending' || states.get(pending.id) === 'queued',
              }),
              button(t('cancel'), () => updatePending(null), states.get(pending.id) === 'sending'))),
          h('div', { role: 'status', style: { marginTop: status || !writable ? 8 : 0,
            fontSize: '0.875em', color: 'var(--dsw-alias-label-secondary)' } },
          status));
        }

        function TurnPreviews({ seq, turn, sessionId, t }) {
          const access = ctx.remoteAccess.source('session', sessionId, 'session/prompt');
          const writable = useSyncExternalStore(
            listener => access.subscribe(listener),
            () => access.getSnapshot() === true,
          );
          const binding = useSyncExternalStore(
            listener => ctx.sessions.list.subscribe(listener),
            () => ctx.sessions.binding(sessionId),
          );
          const source = binding?.eventSource;
          const closed = turn.status === 'closed';
          const cards = useSyncExternalStore(closed && source
            ? listener => source.subscribe(listener)
            : subscribeNone,
            () => closed && source ? cardsInTurn(source.getSnapshot(), turn.turn) : EMPTY);
          // Tail seq can be the final assistant message. The turn identity is the grouping key.
          if (!binding || !Number.isInteger(seq) || !closed) return null;
          const identity = bindingKey(binding);
          return cards.map(({ seq: cardSeq, preview }) => h(PreviewCard, {
            key: `${sessionId}:${identity}:${cardSeq}`, preview, binding, writable, access, cardSeq, t,
          }));
        }

        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: name, locale: name,
        }, TurnPreviews));
      },
    };
  },
});
