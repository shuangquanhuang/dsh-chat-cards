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

function richBootstrap({ html, actions, token, channel, writable, emptyLabel }) {
  const tags = new Set(('article aside b blockquote br button caption code dd details div dl dt em '
    + 'figcaption figure h1 h2 h3 h4 hr i input kbd label li ol p pre s section small span strong '
    + 'style summary table tbody td th thead tr ul').split(' '));
  const labels = new Map(actions.map(action => [action.id, action.label]));
  const source = document.createElement('template');
  source.innerHTML = html;
  const root = document.querySelector('main');
  let count = 0;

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
        const element = document.createElement('button');
        element.type = 'button';
        element.disabled = !writable;
        element.textContent = labels.get(id);
        copyAttributes(element, node, ['class', 'id', 'style', 'title']);
        for (const attribute of node.attributes) {
          if (attribute.name.startsWith('aria-')) element.setAttribute(attribute.name, attribute.value);
        }
        element.addEventListener('click', event => {
          if (!event.isTrusted) return;
          parent.postMessage({ channel, token, action: id }, '*');
        });
        target.append(element);
        continue;
      }
      if (node.localName === 'input') {
        const type = node.getAttribute('type');
        if (type !== 'radio' && type !== 'checkbox') continue;
      }
      const element = document.createElement(node.localName);
      copyAttributes(element, node, ['class', 'id', 'style', 'title', 'lang', 'dir', 'role']);
      for (const attribute of node.attributes) {
        if (attribute.name.startsWith('aria-')) element.setAttribute(attribute.name, attribute.value);
      }
      if (node.localName === 'input') {
        element.type = node.getAttribute('type');
        copyAttributes(element, node, ['name', 'value']);
        if (node.hasAttribute('checked')) {
          element.setAttribute('checked', '');
          element.checked = true;
        }
        if (node.hasAttribute('disabled')) element.setAttribute('disabled', '');
      } else if (node.localName === 'label') {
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

function richDocument(preview, token, writable, emptyLabel, language = 'en') {
  const payload = JSON.stringify({
    html: preview.html,
    actions: preview.actions.map(({ id, label }) => ({ id, label })),
    channel: CHANNEL, token, writable, emptyLabel,
  }).replaceAll('<', '\\u003c');
  const csp = "default-src 'none'; script-src 'nonce-" + token + "'; style-src 'unsafe-inline'; "
    + "img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'";
  return `<!doctype html><html lang="${language === 'zh' ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      :root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
      html, body { margin: 0; }
      body { background: Canvas; color: CanvasText; overflow-wrap: anywhere; }
      main { display: block; }
    </style></head><body><main></main><script nonce="${token}">
      (${richBootstrap.toString()})(${payload});
    </script></body></html>`;
}

function frameDocument(preview, token, writable, emptyLabel, language = 'en') {
  if (preview.kind === 'rich') return richDocument(preview, token, writable, emptyLabel, language);
  const payload = JSON.stringify({
    html: preview.html,
    actions: preview.actions.map(({ id, label }) => ({ id, label })),
    channel: CHANNEL, token, writable, emptyLabel,
  }).replaceAll('<', '\\u003c');
  const csp = `default-src 'none'; script-src 'nonce-${token}'; style-src 'nonce-${token}'; base-uri 'none'; form-action 'none'`;
  return `<!doctype html><html lang="${language === 'zh' ? 'zh' : 'en'}"><head><meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="${csp}">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style nonce="${token}">
      :root { color-scheme: light dark; font: 14px system-ui, sans-serif; }
      body { margin: 0; padding: 12px; background: Canvas; color: CanvasText; overflow-wrap: anywhere; }
      h1, h2, h3, h4 { margin-block: .45em; } p { margin-block: .5em; }
      pre { white-space: pre-wrap; } table { border-collapse: collapse; max-width: 100%; }
      td, th { padding: .35em .55em; border: 1px solid GrayText; text-align: start; }
      button { font: inherit; padding: .4em .75em; margin: .15em .4em .15em 0; }
    </style></head><body><main></main><script nonce="${token}">
      (${previewBootstrap.toString()})(${payload});
    </script></body></html>`;
}


    const name = 'local-html-preview';
    const dictionaries = {
      en: {
        open: 'Open HTML preview', close: 'Close preview', confirm: 'Send this message', cancel: 'Cancel',
        readOnly: 'This session is read-only.', sending: 'Sending…', queued: 'Queued',
        failed: 'Couldn’t send. Try again.', empty: 'The preview contains no supported content.',
      },
      zh: {
        open: '打开 HTML 预览', close: '关闭预览', confirm: '发送这条消息', cancel: '取消',
        readOnly: '当前会话为只读。', sending: '正在发送…', queued: '已加入发送队列',
        failed: '发送失败，请重试。', empty: '预览中没有可显示的内容。',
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

    function button(label, onClick, disabled = false, options = {}) {
      return h('button', { type: 'button', style: buttonStyle, onClick, disabled, ...options }, label);
    }

    function HtmlFrame({ preview, writable, access, onAction, onResize, t, language, height }) {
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
      const srcDoc = useMemo(() => frameDocument(preview, token, writable, emptyLabel, language),
        [preview, token, writable, emptyLabel, language]);
      useEffect(() => {
        function receive(event) {
          const frame = iframe.current?.contentWindow;
          const action = readFrameAction(event, frame, token, preview.actions);
          if (action && access.getSnapshot() === true) onAction(action);
          const nextHeight = readFrameHeight(event, frame, token);
          if (nextHeight !== undefined) onResize?.(nextHeight);
        }
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
      }, [token, preview, access, onAction, onResize]);
      return h('iframe', {
        title: preview.title, ref: iframe, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer', srcDoc,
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
            updatePending(action);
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
            access, height: frameHeight, onResize: isRich ? setFrameHeight : undefined,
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
