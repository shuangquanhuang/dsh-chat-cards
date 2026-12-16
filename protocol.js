const TOOL_NAME = 'show_chat_preview';
const CHANNEL = 'dsh-chat-preview/v1';
const EMPTY = Object.freeze([]);
const HTML_LIMIT = 16000;
const RICH_HTML_LIMIT = 64000;
const PREVIEW_TEXT_LIMIT = 400000;
const RICH_HEIGHT_MIN = 160;
const RICH_HEIGHT_MAX = 1200;

function boundedText(value, max) {
  return typeof value === 'string' && value.length <= max && value.trim() !== '';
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
    if (!action || typeof action.id !== 'string' || !/^[a-z][a-z0-9-]{0,31}$/.test(action.id)
      || ids.has(action.id) || !boundedText(action.label, 64) || !boundedText(action.message, 240)) return null;
    ids.add(action.id);
    actions.push({ id: action.id, label: action.label.trim(), message: action.message.trim() });
  }
  if (new Set(actions.map(action => action.label)).size !== actions.length) return null;
  return {
    version: 1, kind: value.kind, title: value.title.trim(), actions,
    ...(value.kind === 'html' || value.kind === 'rich' ? { html: value.html } : {}),
  };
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
        calls.set(data.callId, { name: data.name, turn: data.turn });
        continue;
      }
      let content;
      let turn;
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
      } else if (type === 'tool/ptc-dispatch') {
        if (data.name !== TOOL_NAME || data.isError !== false) continue;
        turn = data.turn ?? (typeof data.rootCallId === 'string' ? calls.get(data.rootCallId)?.turn : undefined);
        content = data.content;
      } else continue;
      if (!Number.isInteger(turn)) continue;
      if (!Number.isSafeInteger(seq) || seq < 0 || seenSeq.has(seq)) continue;
      if (!Array.isArray(content)) continue;
      let text;
      for (const part of content) {
        if (part && typeof part === 'object' && part.type === 'text') {
          if (typeof part.text === 'string') text = part.text;
          break;
        }
      }
      if (typeof text !== 'string' || text.length > PREVIEW_TEXT_LIMIT) continue;
      let preview;
      try {
        preview = normalizePreview(JSON.parse(text));
      } catch {
        continue;
      }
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

function readFrameAction(event, frame, token, actions) {
  if (!frame || event.source !== frame || event.origin !== 'null') return undefined;
  const { data } = event;
  if (!data || typeof data !== 'object' || Object.keys(data).length !== 3
    || data.channel !== CHANNEL || data.token !== token || typeof data.action !== 'string') return undefined;
  return actions.find(action => action.id === data.action);
}

function readFrameHeight(event, frame, token) {
  if (!frame || event.source !== frame || event.origin !== 'null') return undefined;
  const { data } = event;
  if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length !== 3
    || data.channel !== CHANNEL || data.token !== token
    || typeof data.height !== 'number' || !Number.isFinite(data.height)) return undefined;
  return Math.min(RICH_HEIGHT_MAX, Math.max(RICH_HEIGHT_MIN, Math.round(data.height)));
}

export { TOOL_NAME, CHANNEL, EMPTY, HTML_LIMIT, RICH_HTML_LIMIT, RICH_HEIGHT_MIN, RICH_HEIGHT_MAX, normalizePreview, collectPreviews, readFrameAction, readFrameHeight };
