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

export { TOOL_NAME, CHANNEL, EMPTY, HTML_LIMIT, RICH_HTML_LIMIT, RICH_HEIGHT_MIN, RICH_HEIGHT_MAX, TEXT_VALUE_LIMIT, STATE_LIMIT, THEMES, COMMAND, NOT_RUN, FAILED, NOTHING_RUNNING, OPERATION_PHASES, normalizePreview, normalizeOperation, buildCommand, quoteCommand, displayCommand, collectPreviews, collectActivity, collectTruncations, requestIdFor, parseCardCommand, readFrameAction, readFrameHeight, readFrameState, composeMessage };
