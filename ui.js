window.__ModuleLoader__.load({
  id: '@local/dsh-html-preview',
  factory(require) {
    const { createElement: h, useId, useEffect, useMemo, useRef, useState, useSyncExternalStore } = require('react');
    /* Shared preview code */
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
