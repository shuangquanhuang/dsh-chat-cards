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

export { TOOL_NAME, CHANNEL, EMPTY, HTML_LIMIT, RICH_HTML_LIMIT, RICH_HEIGHT_MIN, RICH_HEIGHT_MAX, TEXT_VALUE_LIMIT, STATE_LIMIT, normalizePreview, collectPreviews, readFrameAction, readFrameHeight, readFrameState, composeMessage };
