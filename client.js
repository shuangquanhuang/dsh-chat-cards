window.__ModuleLoader__.load({
  id: 'dsh-chat-cards',
  factory(require) {
    const { createElement: h, useId, useEffect, useMemo, useRef, useState, useSyncExternalStore } = require('react');
const TOOL_NAME = 'show_chat_preview';
const CHANNEL = 'dsh-chat-preview/v1';
const EMPTY = Object.freeze([]);
const COMMAND = 'chat-card';
const COMMAND_VERBS = ['dismiss', 'restore', 'run', 'undo', 'check', 'cancel'];
/** Fixed openings of command results, so a reload can tell what happened. */
const NOT_RUN = 'Not run: ';
const FAILED = 'Failed: ';
const NOTHING_RUNNING = 'Nothing is running.';
/** Phases in which each operation verb makes sense. A succeeded operation must be undone before it runs again. */
const OPERATION_PHASES = {
  run: ['idle', 'failed', 'unconfirmed', 'undone'],
  undo: ['succeeded', 'failed', 'unconfirmed'],
  check: ['succeeded', 'failed', 'unconfirmed', 'undone'],
};
const REQUEST_PREFIX = 'dsh-chat-preview';
const HTML_LIMIT = 16000;
const RICH_HTML_LIMIT = 64000;
/** Output tokens that are plenty for any card, so running out means the model thought too long. */
const AMPLE_OUTPUT = 32768;
const PREVIEW_TEXT_LIMIT = 400000;
const RICH_HEIGHT_MIN = 160;
const RICH_HEIGHT_MAX = 1200;
const TEXT_VALUE_LIMIT = 200;
const STATE_LIMIT = 400;
const THEMES = Object.freeze(['ocean', 'forest', 'sunset', 'violet', 'rose', 'graphite']);
const TONES = ['good', 'warn', 'bad'];
const STEP_STATES = ['done', 'active', 'todo', 'failed'];
const CHART_TYPES = ['bar', 'line', 'stacked', 'area', 'hbar', 'donut'];
const ID_PATTERN = /^[a-z][a-z0-9_-]{0,31}$/;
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
  if (!CHART_TYPES.includes(type) || !boundedText(title, 80)) return null;
  if (unit !== undefined && !boundedText(unit, 16)) return null;
  if (!Array.isArray(labels) || labels.length < 1 || labels.length > 24
    || !labels.every(label => boundedText(label, 40))) return null;
  if (!Array.isArray(series) || series.length < 1 || series.length > 4) return null;
  if (!series.every(item => item && boundedText(item.name, 40) && Array.isArray(item.values)
    && item.values.length === labels.length
    && item.values.every(number => Number.isFinite(number) && Math.abs(number) <= 1e15))) return null;
  // Areas, stacks and shares misread negative parts; a donut also needs one small, non-empty whole.
  if (type !== 'bar' && type !== 'line' && series.some(item => item.values.some(number => number < 0))) return null;
  if (type === 'donut' && (series.length > 1 || labels.length > 6 || !series[0].values.some(number => number > 0))) return null;
  return {
    id, type, title: title.trim(), ...(unit === undefined ? {} : { unit: unit.trim() }), labels: [...labels],
    series: series.map(item => ({ name: item.name.trim(), values: [...item.values] })),
  };
}

const PLACEHOLDER = /\{([a-z][a-z0-9_-]*)\}/g;
// Line breaks, controls, and invisible or direction-changing characters could make a command read differently than it runs.
const DECEPTIVE = /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/;

function normalizeCommand(argv, params) {
  if (!Array.isArray(argv) || argv.length < 1 || argv.length > 40
    || !argv.every(arg => typeof arg === 'string' && arg.length <= 1000 && !DECEPTIVE.test(arg)) || !argv[0].trim()) return null;
  if (argv[0].match(PLACEHOLDER)) return null;
  const used = argv.flatMap(arg => [...arg.matchAll(PLACEHOLDER)].map(match => match[1]));
  return used.every(id => params.some(param => param.id === id)) ? { argv: [...argv], used: new Set(used) } : null;
}

/** An operation the host configuration defined. `values` fixes parameters; declared fields supply the others. */
function normalizeOperation(operation, fields = EMPTY) {
  if (!operation || typeof operation !== 'object' || !ID_PATTERN.test(String(operation.id)) || !boundedText(operation.label, 64)) return null;
  const texts = optionalTexts(operation, { description: 240 });
  const params = normalizeList(operation.params ?? [], 8, normalizeField);
  if (!texts || !params || params.some(param => param.type === 'multi')) return null;
  const result = { id: operation.id, label: operation.label.trim(), ...texts, params };
  for (const verb of ['command', 'undo', 'check']) {
    if (verb !== 'command' && operation[verb] === undefined) continue;
    const command = normalizeCommand(operation[verb], params);
    if (!command || (verb === 'command' && command.used.size !== params.length)) return null;
    result[verb] = command.argv;
  }
  const values = operation.values ?? {};
  if (typeof values !== 'object' || !Object.keys(values).every(id => params.some(param => param.id === id))) return null;
  for (const param of params) {
    if (Object.hasOwn(values, param.id) ? argumentOf(param, values[param.id]) === null
      : fields !== null && !fields.some(field => field.id === param.id && field.type === param.type)) return null;
  }
  return { ...result, values: { ...values } };
}

/** One parameter as a command argument, or null when it is missing or unsafe to show and pass. */
function argumentOf(param, value) {
  if (value === null || value === undefined || !validValue(param, value)) return null;
  const text = String(value);
  if (param.type === 'text' && (!text.trim() || text.trim().startsWith('-') || DECEPTIVE.test(text))) return null;
  return text;
}

/** The exact argument list for one verb, or null when a value is missing or not allowed. */
function buildCommand(operation, verb, values) {
  const template = operation[verb === 'run' ? 'command' : verb];
  if (!Array.isArray(template) || !values || typeof values !== 'object') return null;
  const open = operation.params.filter(param => !Object.hasOwn(operation.values, param.id));
  if (Object.keys(values).length !== open.length || !open.every(param => Object.hasOwn(values, param.id))) return null;
  const texts = new Map(operation.params.map(param => [param.id, argumentOf(param, { ...values, ...operation.values }[param.id])]));
  if ([...texts.values()].includes(null)) return null;
  return template.map(arg => arg.replace(PLACEHOLDER, (_, id) => texts.get(id)));
}

/** POSIX shell form of an argument list: every argument is single-quoted, so the shell expands nothing. */
function quoteCommand(argv) {
  return argv.map(arg => `'${arg.replaceAll("'", `'\\''`)}'`).join(' ');
}

/** The same list as people write it: plain words stay bare, everything else is quoted. */
function displayCommand(argv) {
  return argv.map(arg => (/^[\w@%+=:,./-]+$/.test(arg) ? arg : quoteCommand([arg]))).join(' ');
}

/** Copy optional bounded texts; null when one is present but invalid. */
function optionalTexts(source, limits) {
  const result = {};
  for (const [key, max] of Object.entries(limits)) {
    if (source[key] === undefined) continue;
    if (!boundedText(source[key], max)) return null;
    result[key] = source[key].trim();
  }
  return result;
}

function normalizeItem(item, type) {
  if (!item || typeof item !== 'object' || !boundedText(item.label, 80)) return null;
  const texts = optionalTexts(item, type === 'options' ? { value: 64, badge: 24, note: 300 }
    : type === 'tree' ? { badge: 24, note: 120 } : type === 'facts' ? { value: 300 } : type === 'stats' ? { value: 40, note: 120 } : { note: 300 });
  if (!texts || ((type === 'stats' || type === 'facts') && !texts.value)) return null;
  // Option values identify a declared choice, so they stay untrimmed.
  const result = { label: item.label.trim(), ...texts, ...(type === 'options' && texts.value ? { value: item.value } : {}) };
  if (type === 'stats' && item.tone !== undefined) {
    if (!TONES.includes(item.tone)) return null;
    result.tone = item.tone;
  }
  if (type === 'steps') {
    result.state = item.state ?? 'todo';
    if (!STEP_STATES.includes(result.state)) return null;
  }
  if (type === 'progress') {
    if (!Number.isFinite(item.percent) || item.percent < 0 || item.percent > 100) return null;
    result.percent = item.percent;
  }
  if (type === 'options' && item.points !== undefined) {
    if (!Array.isArray(item.points) || item.points.length > 8 || !item.points.every(point => boundedText(point, 160))) return null;
    result.points = item.points.map(point => point.trim());
  }
  return result;
}

/**
 * Outline levels become exact depths: each entry hangs under the nearest shallower entry above it, so an
 * outline that starts at 1 or skips a level still has one reading.
 */
function normalizeTree(items) {
  const open = [];
  const result = [];
  for (const item of items) {
    const entry = normalizeItem(item, 'tree');
    const level = item?.level === undefined ? 0 : item.level;
    if (!entry || !Number.isInteger(level) || level < 0 || level > 8) return null;
    while (open.length && open.at(-1) >= level) open.pop();
    result.push({ ...entry, level: open.length });
    open.push(level);
  }
  return result;
}

/** One built-in layout block. Unknown keys are dropped; every kept value is plain text or a bounded number. */
function normalizeBlock(block, fields) {
  const { id, type, items, columns, rows, field } = block;
  const title = optionalTexts(block, { title: 80 });
  if (!title) return null;
  const result = { id, type, ...title };
  if (type === 'callout') {
    if (!boundedText(block.text, 600) || (block.tone !== undefined && !TONES.includes(block.tone))) return null;
    return { ...result, text: block.text.trim(), ...(block.tone ? { tone: block.tone } : {}) };
  }
  if (type === 'table') {
    const cell = text => typeof text === 'string' && text.length <= 200;
    if (!Array.isArray(columns) || columns.length < 1 || columns.length > 8 || !columns.every(cell)
      || !Array.isArray(rows) || rows.length > 40
      || !rows.every(row => Array.isArray(row) && row.length === columns.length && row.every(cell))) return null;
    return { ...result, columns: [...columns], rows: rows.map(row => [...row]) };
  }
  if (type === 'tree') {
    const outline = Array.isArray(items) && items.length >= 1 && items.length <= 60 ? normalizeTree(items) : null;
    return outline && { ...result, items: outline };
  }
  if (!['stats', 'options', 'steps', 'progress', 'facts'].includes(type)) return null;
  if (!Array.isArray(items) || items.length < 1 || items.length > 12) return null;
  result.items = items.map(item => normalizeItem(item, type));
  if (!result.items.every(Boolean)) return null;
  if (type === 'options' && field !== undefined) {
    const declared = fields?.find(candidate => candidate.id === field && candidate.options);
    const values = result.items.map(item => item.value);
    if (!declared || !unique(values) || values.length !== declared.options.length
      || !declared.options.every(option => values.includes(option.value))) return null;
    result.field = field;
  }
  return result;
}

function normalizePreview(value) {
  if (!value || value.version !== 1 || !boundedText(value.title, 160)) return null;
  if (value.kind !== 'choices' && value.kind !== 'html' && value.kind !== 'rich') return null;
  if (!Array.isArray(value.actions) || value.actions.length > 5) return null;
  if (value.kind === 'choices' && value.actions.length < 2) return null;
  if (value.kind === 'html' && !boundedText(value.html, HTML_LIMIT)) return null;
  const hasHtml = value.kind === 'html' || (value.kind === 'rich' && value.html !== undefined);
  if (value.kind === 'rich' && hasHtml && !boundedText(value.html, RICH_HTML_LIMIT)) return null;
  const actions = [];
  const ids = new Set();
  for (const action of value.actions) {
    if (!action || typeof action.id !== 'string' || !ID_PATTERN.test(action.id)
      || ids.has(action.id) || !boundedText(action.label, 64) || !boundedText(action.message, 240)) return null;
    ids.add(action.id);
    actions.push({ id: action.id, label: action.label.trim(), message: action.message.trim() });
  }
  const operations = value.actions.map(action => action.operation);
  if (new Set(actions.map(action => action.label)).size !== actions.length) return null;
  const fields = normalizeList(value.fields, 8, normalizeField);
  const charts = normalizeList(value.charts, 4, normalizeChart);
  if (fields === null || charts === null) return null;
  const blocks = normalizeList(value.blocks, 8, block => normalizeBlock(block, fields));
  if (blocks === null) return null;
  const { theme, id } = value;
  if (id !== undefined && (typeof id !== 'string' || !ID_PATTERN.test(id))) return null;
  if (theme !== undefined && !THEMES.includes(theme)) return null;
  for (const [index, operation] of operations.entries()) {
    if (operation === undefined) continue;
    const accepted = normalizeOperation(operation, fields);
    if (!accepted) return null;
    actions[index].operation = accepted;
  }
  const drawn = fields?.length || charts?.length || blocks?.length;
  if (value.kind !== 'rich' ? drawn || theme !== undefined : !hasHtml && !drawn) return null;
  const bound = (blocks ?? []).filter(block => block.field).map(block => block.field);
  if (!unique(bound)) return null;
  if (fields?.length && !actions.length) return null;
  return {
    version: 1, ...(id ? { id } : {}), kind: value.kind, title: value.title.trim(), actions,
    ...(theme ? { theme } : {}),
    ...(hasHtml ? { html: value.html } : {}),
    ...(blocks?.length ? { blocks } : {}),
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
  // Commands are only believed from metadata, which the host's tool wrote.
  const plain = card => (card?.actions.some(action => action.operation) ? null : card);
  const preview = plain(parsePreview(text));
  if (preview || typeof text !== 'string' || !text.includes(SPILL_MARK)) return preview;
  return plain(typeof callArguments === 'string' ? parsePreview(callArguments) : normalizePreview(callArguments));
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
  return supersede(byTurn);
}

/** Only the newest card of an id stays usable; older ones leave their own turn or are marked. */
function supersede(byTurn) {
  const latest = new Map();
  for (const cards of byTurn.values()) {
    for (const { seq, preview } of cards) if (preview.id) latest.set(preview.id, Math.max(seq, latest.get(preview.id) ?? -1));
  }
  if (!latest.size) return byTurn;
  for (const [turn, cards] of byTurn) {
    const isOld = card => card.preview.id && latest.get(card.preview.id) !== card.seq;
    const updatedHere = id => cards.some(card => card.preview.id === id && !isOld(card));
    byTurn.set(turn, cards.filter(card => !isOld(card) || !updatedHere(card.preview.id))
      .map(card => (isOld(card) ? { ...card, superseded: true } : card)));
  }
  return byTurn;
}

/** Stable identity of one send. The host accepts a request id once per session, across reloads and devices. */
function requestIdFor(cardSeq, actionId, attempt) {
  return `${REQUEST_PREFIX}:${cardSeq}:${attempt}:${actionId}`;
}

function parseRequestId(source) {
  if (source?.kind !== 'user' || typeof source.rpcId !== 'string') return null;
  const [prefix, card, attempt, action, ...rest] = source.rpcId.split(':');
  if (prefix !== REQUEST_PREFIX || rest.length || !/^\d{1,15}$/.test(card) || !/^\d{1,4}$/.test(attempt) || !ID_PATTERN.test(action)) return null;
  return { card: Number(card), attempt: Number(attempt), action };
}

/** Arguments of the plugin's host command: a verb and one JSON object. */
function parseCardCommand(args) {
  const match = typeof args === 'string' && args.length <= 20000 ? /^\s*([a-z]+)\s+(\{.*\})\s*$/s.exec(args) : null;
  if (!match || !COMMAND_VERBS.includes(match[1])) return null;
  let input;
  try { input = JSON.parse(match[2]); } catch { return null; }
  if (!Number.isSafeInteger(input.card) || input.card < 0) return null;
  const verb = match[1];
  if (verb === 'dismiss' || verb === 'restore') return { verb, card: input.card };
  if (typeof input.action !== 'string' || !ID_PATTERN.test(input.action)) return null;
  return { verb, card: input.card, action: input.action, values: input.values, argv: input.argv };
}

/** Next state of one operation when a command settles. Anything unexplained stays unconfirmed. */
function settleOperation(operation, { kind, text = '' }) {
  const { verb, before } = operation.busy;
  const settled = { ...operation, busy: null, last: verb, text };
  if (kind === 'error' && text.startsWith(NOT_RUN)) return { ...settled, phase: before.phase, values: before.values };
  if (verb === 'check') return { ...settled, phase: before.phase };
  if (kind === 'success') return { ...settled, phase: verb === 'undo' ? 'undone' : 'succeeded' };
  return { ...settled, phase: verb === 'run' && text.startsWith(FAILED) ? 'failed' : 'unconfirmed' };
}

/** What the user already did with each card, read back from the session log. */
function collectActivity(entries) {
  const cards = new Map();
  const commands = new Map();
  let queued = [];
  let openTurn = null;
  if (!Array.isArray(entries)) return cards;
  function cardOf(seq) {
    let card = cards.get(seq);
    if (!card) {
      card = { dismissed: false, actions: new Map(), operations: new Map() };
      cards.set(seq, card);
    }
    return card;
  }
  function record(message, phase, seq) {
    const request = parseRequestId(message?.source);
    if (!request) return null;
    const { actions } = cardOf(request.card);
    const known = actions.get(request.action);
    if (known && known.attempt > request.attempt) return null;
    const next = { phase, attempt: request.attempt, seq, turn: phase === 'processing' ? openTurn : null };
    actions.set(request.action, next);
    return next;
  }
  function splice({ target, start, removedCount = 0, inserted, outcome }, seq) {
    if (!Number.isInteger(start) || !Array.isArray(inserted)) return;
    queued = queued.filter(item => {
      if (item.target !== target || item.index < start) return true;
      if (item.index >= start + removedCount) {
        item.index += inserted.length - removedCount;
        return true;
      }
      Object.assign(item.state, outcome === 'canceled' ? { phase: 'withdrawn' } : { phase: 'processing', turn: openTurn });
      return false;
    });
    inserted.forEach((message, offset) => {
      const state = record(message, 'queued', seq);
      if (state) queued.push({ target, index: start + offset, state });
    });
  }
  function startCommand({ commandId, name: commandName, args }) {
    if (commandName !== COMMAND) return;
    const command = parseCardCommand(args);
    if (!command) return;
    commands.set(commandId, command);
    const { verb } = command;
    if (verb !== 'run' && verb !== 'undo' && verb !== 'check') return;
    const { operations } = cardOf(command.card);
    const operation = operations.get(command.action) ?? { phase: 'idle', values: undefined, busy: null, last: null, text: '' };
    // The host refuses a second command while one runs, so the first keeps the state.
    if (operation.busy) return;
    const before = { phase: operation.phase, values: operation.values };
    operations.set(command.action, { ...operation, busy: { commandId, verb, before },
      ...(verb === 'run' ? { phase: 'running', values: command.values } : {}) });
  }
  function finishCommand(result) {
    const command = commands.get(result.commandId);
    if (!command) return;
    const card = cardOf(command.card);
    const operation = card.operations.get(command.action);
    if (command.verb === 'dismiss' || command.verb === 'restore') {
      if (result.kind === 'success') card.dismissed = command.verb === 'dismiss';
    } else if (command.verb === 'cancel') {
      // Nothing was running any more: the outcome was lost, for example with a host restart.
      if (operation?.busy && result.kind === 'success' && result.text === NOTHING_RUNNING) {
        const { verb, before } = operation.busy;
        card.operations.set(command.action, { ...operation, busy: null, last: verb, text: '',
          phase: verb === 'check' ? before.phase : 'unconfirmed' });
      }
    } else if (operation?.busy?.commandId === result.commandId) {
      card.operations.set(command.action, settleOperation(operation, result));
    }
  }
  for (const entry of entries) {
    try {
      if (entry?.type !== 'event') continue;
      const { type, data, seq } = entry.event;
      if (type === 'turn/start') openTurn = data.turn;
      else if (type === 'turn/end') {
        const phase = { completed: 'done', error: 'errored' }[data.reason?.kind] ?? 'stopped';
        for (const { actions } of cards.values()) {
          // A window that starts mid-turn has no turn/start, so an unknown turn is the one ending now.
          for (const state of actions.values()) {
            if (state.phase === 'processing' && (state.turn === null || state.turn === data.turn)) state.phase = phase;
          }
        }
        openTurn = null;
      } else if (type === 'agent/inbox/spliced') splice(data, seq);
      else if (type === 'user/message') record(data, 'processing', seq);
      else if (type === 'command/run') startCommand(data);
      else if (type === 'command/done') finishCommand(data);
    } catch {
      continue;
    }
  }
  return cards;
}

/**
 * Turns the output limit cut while the model worked on a card, with the likely remedy: raise a small limit, or
 * think less when plenty was already spent. Weak models often draft the markup without ever naming the tool.
 */
function collectTruncations(entries) {
  const turns = new Map();
  const lost = new Map();
  if (!Array.isArray(entries)) return lost;
  for (const entry of entries) {
    try {
      if (entry?.type !== 'event') continue;
      const { type, data } = entry.event;
      if (type !== 'tool/call' && type !== 'assistant/message' && type !== 'turn/end') continue;
      const turn = turns.get(data.turn) ?? { card: false, tokens: 0 };
      turns.set(data.turn, turn);
      if (type === 'tool/call') turn.card ||= data.name === TOOL_NAME;
      else if (type === 'assistant/message') {
        turn.tokens = data.usage?.outputTokens;
        turn.card ||= data.message.content.some(part => part && (part.name === TOOL_NAME || (part.type === 'reasoning'
          && typeof part.text === 'string' && (part.text.includes(TOOL_NAME)
            || (/<(?:div|style|span|ul)\b/i.test(part.text) && /卡片|预览|\bpreview\b|\bcards?\b/i.test(part.text))))));
      } else if (data.reason?.kind === 'max-tokens' && turn.card) lost.set(data.turn, turn.tokens >= AMPLE_OUTPUT ? 'thinking' : 'limit');
    } catch {
      continue;
    }
  }
  return lost;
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


    const name = 'dsh-chat-cards';
    const dictionaries = {
      en: {
        open: 'Open HTML preview', close: 'Close preview', confirm: 'Confirm and send', cancel: 'Cancel', edit: 'Back to editing',
        review: 'Check before sending', notSent: 'Not sent yet', reviewRun: 'Check before running', notRun: 'Not run yet',
        readOnly: 'This session is read-only.', sending: 'Sending…', queued: 'Queued',
        failed: 'Couldn’t send. Try again.', empty: 'The preview contains no supported content.', unset: '(not set)',
        processing: 'Sent, waiting for the reply', done: 'Sent, the reply is in the conversation',
        errored: 'Sent, but the reply failed', stopped: 'Sent, but the reply was cut short',
        dismiss: 'Not needed', restore: 'Restore', dismissed: 'Marked as not needed.',
        superseded: 'Replaced by a newer version of this card.', commandFailed: 'Couldn’t record this. Try again.',
        runOperation: 'Run this command', cancelOperation: 'Stop', undoOperation: 'Undo', checkOperation: 'Check status',
        'lost.limit': 'The model hit its output limit before the card was ready. Ask it to try again with the built-in blocks. If this keeps happening, set a larger maxTokens for this model in the DSH configuration, or lower its reasoning effort.',
        'lost.thinking': 'The model used its whole output limit before the card was ready. Lower its reasoning effort or ask for a simpler card, then try again. A larger limit is unlikely to help.',
        writing: 'Preparing an interactive card…', ready: 'Card ready below the reply', rejected: 'The card was rejected',
        missingValues: 'Fill in every parameter first. Text can’t start with “-”.', runs: 'Runs on this computer:',
        'op.running': 'Running…', 'op.succeeded': 'Finished', 'op.failed': 'Failed', 'op.undone': 'Undone', 'op.idle': 'Didn’t run',
        'op.unconfirmed': 'Result unconfirmed. Check the real state before running it again.',
      },
      zh: {
        open: '打开 HTML 预览', close: '关闭预览', confirm: '确认发送', cancel: '取消', edit: '返回修改',
        review: '确认要发送的内容', notSent: '尚未发送', reviewRun: '确认要运行的操作', notRun: '尚未运行',
        readOnly: '当前会话为只读。', sending: '正在发送…', queued: '已加入发送队列',
        failed: '发送失败，请重试。', empty: '预览中没有可显示的内容。', unset: '（未填写）',
        processing: '已发送，正在等待回复', done: '已发送，回复见对话',
        errored: '已发送，但回复出错', stopped: '已发送，但回复没有完成',
        dismiss: '暂不需要', restore: '恢复', dismissed: '已标记为暂不需要。',
        superseded: '这张卡片已有更新的版本。', commandFailed: '没能记录，请重试。',
        runOperation: '运行这条命令', cancelOperation: '停止', undoOperation: '撤销', checkOperation: '检查状态',
        'lost.limit': '模型用完了单次输出上限，卡片没来得及生成。可以让它用内置模块重试。如果经常出现，请在 DSH 配置里给这个模型设置更大的 maxTokens，或调低思考强度。',
        'lost.thinking': '模型用完了单次输出上限，卡片没来得及生成。请调低思考强度，或要求更简单的卡片，然后重试。再提高上限多半没有用。',
        writing: '正在准备交互卡片…', ready: '卡片已就绪，显示在回复下方', rejected: '卡片未通过校验',
        missingValues: '请先填好所有参数，文本不能以“-”开头。', runs: '将在这台电脑上运行：',
        'op.running': '正在运行…', 'op.succeeded': '已完成', 'op.failed': '运行失败', 'op.undone': '已撤销', 'op.idle': '没有运行',
        'op.unconfirmed': '结果未确认。再次运行前请先检查实际状态。',
      },
    };
    const buttonStyle = {
      font: 'inherit', color: 'inherit', border: '1px solid var(--dsw-alias-border-l2)',
      background: 'var(--dsw-alias-bg-module-platform)', borderRadius: 10, cursor: 'pointer',
      minHeight: 34, padding: '5px 14px', maxWidth: '100%', overflowWrap: 'anywhere',
    };
    const quietButtonStyle = { ...buttonStyle, border: 0, background: 'none', color: 'var(--dsw-alias-label-secondary)', fontSize: '0.875em' };
    const codeStyle = {
      margin: '8px 0', padding: 8, borderRadius: 8, maxHeight: 220, overflow: 'auto', whiteSpace: 'pre-wrap', overflowWrap: 'anywhere',
      unicodeBidi: 'plaintext', fontFamily: 'ui-monospace, monospace', fontSize: '0.875em', background: 'var(--dsw-alias-bg-module-platform)',
    };
    const messageStyle = { whiteSpace: 'pre-wrap', unicodeBidi: 'plaintext' };
    const rowStyle = { display: 'flex', gap: 6, flexWrap: 'wrap', marginTop: 8 };
    const subscribeNone = () => () => {};
    const windowCache = new WeakMap();

    function readWindow(snapshot) {
      let view = windowCache.get(snapshot);
      if (!view) {
        view = { cards: collectPreviews(snapshot.entries), activity: collectActivity(snapshot.entries),
          lost: collectTruncations(snapshot.entries) };
        windowCache.set(snapshot, view);
      }
      return view;
    }
    const EMPTY_WINDOW = { cards: new Map(), activity: new Map(), lost: new Map() };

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
      const { style = buttonStyle, ...rest } = options;
      return h('button', { type: 'button', onClick, disabled, ...rest,
        style: disabled ? { ...style, opacity: 0.5, cursor: 'not-allowed' } : style }, label);
    }

    const isDark = () => window.document?.body?.hasAttribute('data-ds-dark-theme') === true;
    function watchScheme(listener) {
      if (typeof window.MutationObserver !== 'function' || !window.document?.body) return () => {};
      const observer = new window.MutationObserver(listener);
      observer.observe(window.document.body, { attributes: true, attributeFilter: ['data-ds-dark-theme'] });
      return () => observer.disconnect();
    }
    /** The card's accent with a solid text color for it. Wallpapers may make host backgrounds see-through, never these. */
    function accentOf(theme, dark) {
      const box = dark ? 'rgba(0, 0, 0, .22)' : 'rgba(255, 255, 255, .8)';
      if (PALETTES[theme]) return { box, fill: PALETTES[theme][dark ? 1 : 0], text: dark ? '#121212' : '#fff' };
      return { box, fill: 'var(--dsw-alias-button-info-fill, #3b6fe0)', text: 'var(--dsw-alias-label-on-color, #fff)' };
    }

    /** The last step before anything leaves the card: exactly what will be sent or run, and one main button. */
    function Review({ accent, title, badge, describedBy, children, actions }) {
      const heading = useId();
      return h('div', { role: 'group', 'aria-labelledby': heading, style: {
        marginTop: 14, padding: 16, borderRadius: 14, fontSize: 14, lineHeight: 1.6,
        border: `1px solid color-mix(in srgb, ${accent.fill} 45%, transparent)`,
        background: `color-mix(in srgb, ${accent.fill} 9%, transparent)`,
      } },
      h('div', { style: { display: 'flex', flexWrap: 'wrap', alignItems: 'center', gap: '4px 10px' } },
        h('span', { id: heading, style: { fontSize: 15, fontWeight: 650 } }, title),
        h('span', { style: { padding: '1px 9px', borderRadius: 999, fontSize: 12, fontWeight: 600,
          color: accent.text, background: accent.fill } }, badge)),
      h('div', { id: describedBy, style: {
        margin: '12px 0 14px', padding: '12px 14px', borderRadius: 10, maxHeight: 360, overflow: 'auto', overflowWrap: 'anywhere',
        background: accent.box,
      } }, children),
      h('div', { style: { display: 'flex', flexWrap: 'wrap', gap: 10 } }, actions));
    }

    function HtmlFrame({ preview, writable, access, onAction, onResize, t, language, height, stateKey, lock }) {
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
      // Compared as text, so an unrelated render sends nothing.
      const lockKey = JSON.stringify(lock);
      function sendLock() {
        if (preview.kind !== 'rich') return;
        iframe.current?.contentWindow?.postMessage({ channel: CHANNEL, token: tokenRef.current, lock: JSON.parse(lockKey) }, '*');
      }
      useEffect(sendLock, [lockKey]);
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
        title: preview.title, ref: iframe, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer', srcDoc, onLoad() { sendTheme(); sendLock(); },
        style: { display: 'block', width: '100%', height: preview.kind === 'rich' ? height : 240, border: 0, marginTop: 8 },
      });
    }

    /** Readable text of unfinished HTML. It is only ever shown as text. */
    function plainText(html) {
      return html.replace(/<style\b[\s\S]*?(?:<\/style\s*>|$)/gi, ' ').replace(/<[^>]*(?:>|$)/g, ' ')
        .replace(/&(nbsp|lt|gt|quot|amp);/g, (_, entity) => ({ nbsp: ' ', lt: '<', gt: '>', quot: '"', amp: '&' })[entity])
        .replace(/\s+/g, ' ').trim().slice(0, 600);
    }

    /** Progress of the tool call itself. Plain text without controls: the card becomes usable after the reply. */
    function CallProgress({ phase, block, t }) {
      const { args } = block;
      const word = value => (typeof value === 'string' && value.trim() ? value.slice(0, 200) : null);
      const list = key => {
        const value = args.value(key);
        return Array.isArray(value) ? value.filter(item => item && typeof item === 'object').slice(0, 12) : [];
      };
      const title = word(args.text('title'));
      const muted = { color: 'var(--dsw-alias-label-secondary)', fontSize: '0.875em' };
      const failed = phase === 'result' && block.isError === true;
      const state = h('div', { role: 'status', style: muted }, t(failed ? 'rejected' : phase === 'result' ? 'ready' : 'writing'));
      const head = title && h('div', { style: { fontWeight: 600 } }, title);
      const style = { marginBlock: 4, overflowWrap: 'anywhere' };
      if (phase === 'result') {
        const reason = failed && Array.isArray(block.content) ? word(block.content.find(part => part?.type === 'text')?.text) : null;
        return h('div', { style }, head, state, reason && h('div', { style: muted }, reason));
      }
      const html = args.text('html');
      const sections = [...list('blocks'), ...list('charts'), ...list('fields')].map(item => {
        const parts = [...(Array.isArray(item.items) ? item.items : []).map(entry => word(entry?.label)),
          ...(Array.isArray(item.columns) ? item.columns : []).map(word), word(item.text)].filter(Boolean);
        return [word(item.title) ?? word(item.label), parts.join(' · ')].filter(Boolean).join(': ');
      }).filter(Boolean);
      const actions = list('actions').map(action => word(action.label)).filter(Boolean);
      return h('div', { style }, head, html && h('div', null, plainText(html)),
        ...sections.map((text, index) => h('div', { key: index }, text)),
        actions.length > 0 && h('div', { style: muted }, actions.join(' / ')), state);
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
          function set(requestId, next) {
            if (states.get(requestId) === next) return;
            states = new Map(states);
            states.set(requestId, next);
            for (const listener of [...listeners]) listener();
          }
          return {
            subscribe(listener) {
              listeners.add(listener);
              return () => { listeners.delete(listener); };
            },
            getSnapshot() { return states; },
            submit(requestId, action) {
              const current = states.get(requestId);
              if (current === 'sending' || current === 'queued') return;
              set(requestId, 'sending');
              let pending;
              try {
                pending = binding.session.prompt([{ type: 'text', text: action.message }], 'queue', undefined, requestId);
              } catch {
                set(requestId, 'failed');
                return;
              }
              Promise.resolve(pending).then(result => {
                set(requestId, result && result.ok === true ? 'queued' : 'failed');
              }, () => { set(requestId, 'failed'); });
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

        function PreviewCard({ preview, binding, writable: permitted, commandable, access, commandAccess, cardSeq, superseded, activity, t }) {
          const accent = accentOf(preview.theme, useSyncExternalStore(watchScheme, isDark));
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
          const [recording, setRecording] = useState(null);
          const [launching, setLaunching] = useState(null);
          const [notice, setNotice] = useState(null);
          const dismissed = activity?.dismissed === true;
          const usable = !superseded && !dismissed;
          const writable = permitted && usable;
          /** The log outlives this page, so it wins over what this page remembers. */
          function sendState(actionId, sent = activity?.actions.get(actionId)) {
            const attempt = sent ? sent.attempt + (sent.phase === 'withdrawn' ? 1 : 0) : 0;
            const requestId = requestIdFor(cardSeq, actionId, attempt);
            const phase = sent && sent.phase !== 'withdrawn' ? sent.phase : store.getSnapshot().get(requestId);
            return { requestId, phase, blocked: phase !== undefined && phase !== 'failed' };
          }
          function liveSendState(actionId) {
            return sendState(actionId, readWindow(binding.eventSource.getSnapshot()).activity.get(cardSeq)?.actions.get(actionId));
          }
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
              if (pendingRef.current !== null && (access.getSnapshot() !== true
                || (pendingRef.current.verb && commandAccess.getSnapshot() !== true))) {
                pendingRef.current = null;
                setPending(null);
              }
            }
            invalidate();
            const unsubscribe = [access, commandAccess].map(source => source.subscribe(invalidate));
            return () => {
              alive.current = false;
              for (const stop of unsubscribe) stop();
            };
          }, [access, commandAccess]);
          useEffect(() => {
            const current = pendingRef.current;
            if (current && (!usable || (sendState(current.id).blocked && sendState(current.id).phase !== 'sending'))) updatePending(null);
          }, [states, activity, usable]);

          function allowed() {
            return usable && access.getSnapshot() === true && ctx.sessions.binding(binding.sessionId) === binding;
          }
          /** Write through the plugin's logged host command. The log, not this page, then shows the result. */
          function record(verb, input, settle) {
            if (!alive.current || superseded || access.getSnapshot() !== true || commandAccess.getSnapshot() !== true
              || ctx.sessions.binding(binding.sessionId) !== binding) return false;
            const finish = ok => { if (alive.current) settle(ok); };
            Promise.resolve().then(() => binding.session.command(`/${COMMAND} ${verb} ${JSON.stringify({ card: cardSeq, ...input })}`))
              .then(result => finish(result?.ok === true && result.value?.matched === true), () => finish(false));
            return true;
          }
          function decide(verb) {
            if (recording !== 'busy' && record(verb, {}, ok => setRecording(ok ? null : 'failed'))) setRecording('busy');
          }
          /** Ask for confirmation of the exact command. The host derives it again and refuses any difference. */
          function selectOperation(action, verb, trigger) {
            if (!alive.current || !allowed() || commandAccess.getSnapshot() !== true || launching !== null) return;
            const { operation } = preview.actions.find(candidate => candidate.id === action.id);
            const state = readWindow(binding.eventSource.getSnapshot()).activity.get(cardSeq)?.operations.get(action.id);
            if (state?.busy || !OPERATION_PHASES[verb].includes(state?.phase ?? 'idle')) return;
            const open = operation.params.filter(param => !Object.hasOwn(operation.values, param.id));
            const values = verb === 'run' ? Object.fromEntries(open.map(param => [param.id, action.values?.[param.id]])) : state.values;
            const argv = buildCommand(operation, verb, values);
            setNotice(argv ? null : 'missingValues');
            if (!argv) { updatePending(null); return; }
            returnFocus.current = trigger ?? openControl.current;
            updatePending({ id: action.id, verb, argv, values, label: operation.label, message: verb === 'run' ? action.message : t(`${verb}Operation`) });
          }
          function launch(operation) {
            if (pendingRef.current !== operation || !allowed()) return;
            const { id, verb, argv, values } = operation;
            if (!record(verb, { action: id, values, argv }, ok => {
              setLaunching(null);
              setNotice(ok ? null : 'commandFailed');
            })) return;
            setLaunching(id);
            updatePending(null);
          }
          function attemptSend(action, fromConfirmation = false) {
            if (!alive.current || !allowed()) return;
            if (fromConfirmation && pendingRef.current !== action) return;
            const { requestId, blocked } = liveSendState(action.id);
            if (blocked) return;
            setLastActionId(action.id);
            store.submit(requestId, action);
          }

          const newest = preview.actions.filter(action => activity?.actions.has(action.id))
            .sort((a, b) => activity.actions.get(b.id).seq - activity.actions.get(a.id).seq)[0];
          const shownAction = preview.actions.find(action => action.id === lastActionId) ?? newest;
          const shownState = shownAction && sendState(shownAction.id).phase;
          const status = notice ? t(notice) : superseded ? t('superseded') : dismissed ? t('dismissed')
            : recording === 'failed' ? t('commandFailed')
            : !permitted && preview.actions.length ? t('readOnly')
            : shownState === 'sending' || shownState === 'failed' ? t(shownState)
            : shownState ? `${t(shownState)} · ${shownAction.label}` : '';
          const untouched = launching === null && !activity?.operations.size && !preview.actions.some(action => sendState(action.id).blocked);
          /** Actions that cannot run again now. */
          const done = preview.actions.filter(action => {
            if (!action.operation) return sendState(action.id).blocked;
            const state = activity?.operations.get(action.id);
            return launching === action.id || Boolean(state?.busy) || !OPERATION_PHASES.run.includes(state?.phase ?? 'idle');
          }).map(action => action.id);
          // The form keeps showing what was submitted. Canceling, a failed send or a withdrawn message opens it again.
          // While one message is being confirmed, the confirmation has the only live button.
          const lock = { locked: superseded || pending !== null || done.length > 0,
            done: pending === null ? done : preview.actions.map(action => action.id) };
          const isHtml = preview.kind === 'html';
          const isRich = preview.kind === 'rich';
          const mainButtonStyle = { ...buttonStyle, border: '1px solid transparent', fontWeight: 600, color: accent.text, background: accent.fill };
          const tone = notice || recording === 'failed' || ['failed', 'errored', 'stopped'].includes(shownState) ? 'var(--dsw-alias-state-error-primary)'
            : shownState === 'done' ? 'var(--dsw-alias-state-success-primary)' : shownState ? accent.fill : null;
          function toggle() {
            updatePending(null);
            setOpen(!open);
          }
          function selectAction(action, trigger) {
            if (action.operation) { selectOperation(action, 'run', trigger); return; }
            if (!alive.current || !allowed()) return;
            if (liveSendState(action.id).blocked) return;
            returnFocus.current = trigger ?? openControl.current;
            setLastActionId(null);
            updatePending({ ...action, message: composeMessage(action, preview.fields, t('unset')) });
          }

          return h('section', {
            'aria-labelledby': heading,
            style: { marginBlock: 8, padding: 16, borderRadius: 14, overflowWrap: 'anywhere',
              border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-primary)' },
          }, h('div', { id: heading, style: { fontSize: 15, fontWeight: 650 } }, preview.title),
          !isRich && !dismissed && (isHtml || usable) && h('div', { style: rowStyle }, isHtml
            ? button(t(open ? 'close' : 'open'), toggle, false, { ref: openControl, 'aria-expanded': open, 'aria-controls': frameRegion })
            : preview.actions.map(action => {
              const disabled = !writable || done.includes(action.id) || Boolean(action.operation && (!commandable || launching !== null));
              return button(action.label, event => {
                if (action.label === action.message && !action.operation) attemptSend(action);
                else selectAction(action, event.currentTarget);
              }, disabled, { key: action.id, 'aria-disabled': disabled });
            })),
          (isHtml || isRich) && !dismissed && h('div', { id: frameRegion, hidden: isHtml && !open }, (isRich || open) && h(HtmlFrame, { preview, writable, t, lock,
            access, height: frameHeight, stateKey: JSON.stringify([binding.sessionId, cardSeq]), onResize: isRich ? setFrameHeight : undefined,
            language: t('open') === dictionaries.zh.open ? 'zh' : 'en',
            onAction: selectAction })),
          preview.actions.filter(action => action.operation && (launching === action.id || activity?.operations.has(action.id))).map(action => {
            const { operation } = action;
            const state = activity?.operations.get(action.id);
            const busy = launching === action.id || Boolean(state?.busy);
            const offers = verb => !busy && usable && permitted && commandable && operation[verb] && OPERATION_PHASES[verb].includes(state.phase);
            return h('div', { key: `operation:${action.id}`, style: { marginTop: 8 } },
              h('div', null, `${operation.label} · ${t(busy ? 'op.running' : `op.${state.phase}`)}`),
              !busy && state.text && h('pre', { style: codeStyle }, state.text),
              h('div', { style: rowStyle },
                busy && permitted && commandable && button(t('cancelOperation'),
                  () => { record('cancel', { action: action.id }, ok => { if (!ok) setNotice('commandFailed'); }); }),
                ...['check', 'undo'].map(verb => offers(verb)
                  && button(t(`${verb}Operation`), event => selectOperation(action, verb, event.currentTarget), false, { key: verb }))));
          }),
          pending?.verb && writable && commandable && h(Review, { accent, title: t('reviewRun'), badge: t('notRun'), describedBy: messageId,
            actions: [
              button(t('runOperation'), () => launch(pending), false, { key: 'run', ref: confirmation, 'aria-describedby': messageId, style: mainButtonStyle }),
              button(t(preview.fields ? 'edit' : 'cancel'), () => updatePending(null), false, { key: 'cancel' }),
            ] },
          h('div', { style: messageStyle }, `${pending.label}: ${pending.message}`),
          h('div', { style: { marginTop: 10 } }, t('runs')), h('pre', { style: { ...codeStyle, margin: '4px 0 0' } }, displayCommand(pending.argv))),
          pending && !pending.verb && writable && h(Review, { accent, title: t('review'), badge: t('notSent'), describedBy: messageId,
            actions: [
              button(t('confirm'), () => attemptSend(pending, true), sendState(pending.id).blocked, { key: 'send',
                ref: confirmation, 'aria-describedby': messageId, 'aria-disabled': sendState(pending.id).blocked, style: mainButtonStyle }),
              button(t(preview.fields ? 'edit' : 'cancel'), () => updatePending(null), sendState(pending.id).phase === 'sending', { key: 'cancel' }),
            ] }, h('div', { style: messageStyle }, pending.message)),
          permitted && commandable && preview.actions.length > 0 && !superseded && (dismissed || (untouched && !pending))
            && h('div', { style: { ...rowStyle, justifyContent: 'flex-end' } },
              button(t(dismissed ? 'restore' : 'dismiss'), () => decide(dismissed ? 'restore' : 'dismiss'), recording === 'busy',
                { style: quietButtonStyle })),
          h('div', { role: 'status', style: { display: 'flex', alignItems: 'baseline', gap: 8, marginTop: status ? 10 : 0,
            fontSize: 13, color: 'var(--dsw-alias-label-secondary)' } },
          status && tone && h('span', { 'aria-hidden': true, style: { flex: 'none', width: 7, height: 7, borderRadius: 999, background: tone } }),
          status && h('span', null, status)));
        }

        function TurnPreviews({ seq, turn, sessionId, t }) {
          const access = ctx.remoteAccess.source('session', sessionId, 'session/prompt');
          const writable = useSyncExternalStore(
            listener => access.subscribe(listener),
            () => access.getSnapshot() === true,
          );
          const commandAccess = ctx.remoteAccess.source('session', sessionId, 'commands/execute');
          const commandable = useSyncExternalStore(
            listener => commandAccess.subscribe(listener),
            () => commandAccess.getSnapshot() === true,
          );
          const binding = useSyncExternalStore(
            listener => ctx.sessions.list.subscribe(listener),
            () => ctx.sessions.binding(sessionId),
          );
          const source = binding?.eventSource;
          const closed = turn.status === 'closed';
          const { cards, activity, lost } = useSyncExternalStore(closed && source
            ? listener => source.subscribe(listener)
            : subscribeNone,
            () => closed && source ? readWindow(source.getSnapshot()) : EMPTY_WINDOW);
          // Tail seq can be the final assistant message. The turn identity is the grouping key.
          if (!binding || !Number.isInteger(seq) || !closed) return null;
          const identity = bindingKey(binding);
          const shown = cards.get(turn.turn) ?? EMPTY;
          if (!shown.length && lost.has(turn.turn)) {
            return h('div', { role: 'note', style: { marginTop: 8, fontSize: '0.875em', color: 'var(--dsw-alias-label-secondary)' } },
              t(`lost.${lost.get(turn.turn)}`));
          }
          return shown.map(({ seq: cardSeq, preview, superseded = false }) => h(PreviewCard, {
            key: `${sessionId}:${identity}:${cardSeq}`, preview, binding, writable, access, cardSeq, t,
            superseded, commandAccess, commandable, activity: activity.get(cardSeq),
          }));
        }

        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: name, locale: name,
        }, TurnPreviews));
        ctx.slots.inject('tool.call.toolview', () => ctx.slots.register({
          name: 'tool.call.toolview', key: TOOL_NAME, locale: name,
        }, CallProgress));
      },
    };
  },
});
