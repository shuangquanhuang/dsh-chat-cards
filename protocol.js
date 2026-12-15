const TOOL_NAME = 'show_chat_preview';
const CHANNEL = 'dsh-chat-preview/v1';
const EMPTY = Object.freeze([]);

function boundedText(value, max) {
  return typeof value === 'string' && value.length <= max && value.trim() !== '';
}

function normalizePreview(value) {
  if (!value || value.version !== 1 || !boundedText(value.title, 160)) return null;
  if (value.kind !== 'choices' && value.kind !== 'html') return null;
  if (!Array.isArray(value.actions) || value.actions.length > 5) return null;
  if (value.kind === 'choices' && value.actions.length < 2) return null;
  if (value.kind === 'html' && !boundedText(value.html, 16000)) return null;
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
    ...(value.kind === 'html' ? { html: value.html } : {}),
  };
}

function collectPreviews(entries) {
  const calls = new Map();
  const byTurn = new Map();
  for (const entry of entries) {
    if (entry.type !== 'event') continue;
    const { type, data, seq, surfaceOp } = entry.event;
    if (type === 'tool/call') {
      calls.set(data.callId, data);
      continue;
    }
    let content;
    let turn;
    if (type === 'tool/result' && surfaceOp === 'append' && data.message?.isError !== true) {
      const call = calls.get(data.message?.source?.callId);
      if (call?.name !== TOOL_NAME) continue;
      turn = data.turn;
      content = data.message.content;
    } else if (type === 'tool/ptc-dispatch' && data.name === TOOL_NAME && data.isError === false) {
      turn = data.turn ?? calls.get(data.rootCallId)?.turn;
      content = data.content;
    }
    if (!Number.isInteger(turn)) continue;
    const text = content?.find(part => part.type === 'text')?.text;
    if (typeof text !== 'string' || text.length > 100000) continue;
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

export { TOOL_NAME, CHANNEL, EMPTY, normalizePreview, collectPreviews, readFrameAction };
