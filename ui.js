window.__ModuleLoader__.load({
  id: 'dsh-chat-cards',
  factory(require) {
    const { createElement: h, useId, useEffect, useMemo, useRef, useState, useSyncExternalStore } = require('react');
    /* Shared preview code */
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
