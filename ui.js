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

    function HtmlFrame({ preview, writable, onAction, t, language }) {
      const iframe = useRef(null);
          const [token] = useState(() => Array.from(crypto.getRandomValues(new Uint8Array(16)),
            byte => byte.toString(16).padStart(2, '0')).join(''));
      const emptyLabel = t('empty');
      const srcDoc = useMemo(() => frameDocument(preview, token, writable, emptyLabel, language),
        [preview, token, writable, emptyLabel, language]);
      useEffect(() => {
        function receive(event) {
          const action = readFrameAction(event, iframe.current?.contentWindow, token, preview.actions);
          if (writable && action) onAction(action);
        }
        window.addEventListener('message', receive);
        return () => window.removeEventListener('message', receive);
      }, [token, preview, writable, onAction]);
      return h('iframe', {
        title: preview.title, ref: iframe, sandbox: 'allow-scripts', referrerPolicy: 'no-referrer', srcDoc,
        style: { display: 'block', width: '100%', height: 240, border: 0, marginTop: 8 },
      });
    }

    return {
      inject: ['slots', 'sessions', 'locale'],
      apply(ctx) {
        ctx.effect(() => ctx.locale.register(name, dictionaries), 'HTML preview translations');

        function PreviewCard({ preview, binding, writable, t }) {
          const heading = useId();
          const frameRegion = useId();
          const messageId = useId();
          const confirmation = useRef(null);
          const openControl = useRef(null);
          const returnFocus = useRef(null);
          const sending = useRef(false);
          const [open, setOpen] = useState(false);
          const [pending, setPending] = useState(null);
          const [status, setStatus] = useState('');
          const [queued, setQueued] = useState('');
          useEffect(() => {
            if (pending) confirmation.current?.focus();
            else returnFocus.current?.focus();
          }, [pending]);

          async function send(action) {
            if (!writable || sending.current || ctx.sessions.binding(binding.sessionId) !== binding) return;
            sending.current = true;
            setStatus('sending');
            try {
              const result = await binding.session.prompt([{ type: 'text', text: action.message }], 'queue');
              if (!result.ok) throw result.error;
              setQueued(action.label);
              setPending(null);
              setStatus('queued');
            } catch {
              setStatus('failed');
            } finally {
              sending.current = false;
            }
          }

          const busy = status === 'sending';
          const isHtml = preview.kind === 'html';
          function toggle() {
            setPending(null);
            setOpen(!open);
          }
          function selectAction(action, trigger) {
            if (!writable || sending.current) return;
            returnFocus.current = trigger ?? openControl.current;
            setStatus('');
            setPending(action);
          }

          return h('section', {
            'aria-labelledby': heading,
            style: { marginBlock: 8, padding: 12, borderRadius: 10, overflowWrap: 'anywhere',
              border: '1px solid var(--dsw-alias-border-l2)', color: 'var(--dsw-alias-label-primary)' },
          }, h('div', { id: heading, style: { fontWeight: 600 } }, preview.title),
          h('div', { style: rowStyle }, isHtml
            ? button(t(open ? 'close' : 'open'), toggle, busy, { ref: openControl, 'aria-expanded': open, 'aria-controls': frameRegion })
            : preview.actions.map(action => button(action.label, event => {
              if (action.label === action.message) void send(action);
              else selectAction(action, event.currentTarget);
            }, !writable, { key: action.id, 'aria-disabled': busy }))),
          isHtml && h('div', { id: frameRegion, hidden: !open }, open && h(HtmlFrame, { preview, writable, t,
            language: t('open') === dictionaries.zh.open ? 'zh' : 'en',
            onAction: selectAction })),
          pending && writable && h('div', null,
            h('p', { id: messageId, style: { marginBlock: 8, whiteSpace: 'pre-wrap', unicodeBidi: 'plaintext' } }, pending.message),
            h('div', { style: rowStyle },
              button(t('confirm'), () => void send(pending), false, {
                ref: confirmation, 'aria-describedby': messageId, 'aria-disabled': busy,
              }),
              button(t('cancel'), () => setPending(null), busy))),
          h('div', { role: 'status', style: { marginTop: status || !writable ? 8 : 0,
            fontSize: '0.875em', color: 'var(--dsw-alias-label-secondary)' } },
          !writable && preview.actions.length ? t('readOnly') : status === 'queued' ? `${t('queued')} · ${queued}` : status ? t(status) : ''));
        }

        function TurnPreviews({ seq, turn, sessionId, useAccess, t }) {
          const writable = useAccess('session/prompt');
          const binding = ctx.sessions.binding(sessionId);
          const source = binding?.eventSource;
          const closed = turn.status === 'closed';
          const cards = useSyncExternalStore(closed && source
            ? listener => source.subscribe(listener)
            : subscribeNone,
            () => closed ? cardsInTurn(source?.getSnapshot(), turn.turn) : EMPTY);
          // Tail seq can be the final assistant message. The turn identity is the grouping key.
          if (!binding || !Number.isInteger(seq) || turn.status !== 'closed') return null;
          return cards.map(({ seq: cardSeq, preview }) => h(PreviewCard, {
            key: `${sessionId}:${cardSeq}`, preview, binding, writable, t,
          }));
        }

        ctx.slots.inject('conversation.chat.turnTail', () => ctx.slots.register({
          name: 'conversation.chat.turnTail', id: name, locale: name,
        }, TurnPreviews));
      },
    };
  },
});
