import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import { apply } from './index.js';
import {
  CHANNEL, TOOL_NAME, normalizePreview, collectPreviews, readFrameAction, readFrameHeight, readFrameState, composeMessage,
} from './protocol.js';
import { frameDocument } from './frame.js';

const first = { id: 'summary', label: '摘要', message: '请给摘要' };
const second = { id: 'detail', label: '详细', message: '请详细解释' };
const choices = { version: 1, kind: 'choices', title: '下一步', actions: [first, second] };

test('host normalizes valid versioned previews and rejects ambiguous actions', async () => {
  let tool;
  apply({ tools: { register: registered => { tool = registered; } } });
  assert.equal(tool.name, TOOL_NAME);
  assert.deepEqual(await tool.execute({ ...choices, title: ' 下一步 ' }), choices);
  assert.equal(normalizePreview({ ...choices, version: 2 }), null);
  assert.equal(normalizePreview({ ...choices, actions: [first, first] }), null);
  assert.equal(normalizePreview({ ...choices, actions: [first, { ...second, label: ' 摘要 ' }] }), null);
  await assert.rejects(tool.execute({ ...choices, kind: 'html', html: 'x'.repeat(16001) }));
});

test('replays only successful durable results for the preview tool, grouped by turn', () => {
  const event = (seq, type, data, surfaceOp) => ({ type: 'event', event: { type, seq, data, surfaceOp } });
  const content = [{ type: 'text', text: JSON.stringify(choices) }];
  const result = (seq, callId, isError = false, surfaceOp = 'append') => event(seq, 'tool/result', {
    turn: 3, message: { source: { callId }, content, isError },
  }, surfaceOp);
  const cards = collectPreviews([
    event(1, 'tool/call', { turn: 3, callId: 'wrong', name: 'other' }), result(2, 'wrong'),
    event(3, 'tool/call', { turn: 3, callId: 'right', name: TOOL_NAME }), result(4, 'right'),
    result(5, 'right', true), result(6, 'right', false, 'replace'),
    event(7, 'tool/call', { turn: 4, callId: 'root', name: 'run_code' }),
    event(8, 'tool/ptc-dispatch', { rootCallId: 'root', name: TOOL_NAME, isError: false, content }),
  ]);
  assert.deepEqual(cards.get(3), [{ seq: 4, preview: choices }]);
  assert.deepEqual(cards.get(4), [{ seq: 8, preview: choices }]);
});

test('frame dispatch accepts only an allowlisted action from the bound opaque frame', () => {
  const frame = {};
  const data = { channel: CHANNEL, token: 'nonce', action: first.id };
  const event = { source: frame, origin: 'null', data };
  const read = candidate => readFrameAction(candidate, frame, 'nonce', choices.actions);
  assert.equal(read(event), first);
  assert.equal(read({ ...event, source: {} }), undefined);
  assert.equal(read({ ...event, origin: 'https://example.org' }), undefined);
  assert.equal(read({ ...event, data: { ...data, token: 'other' } }), undefined);
  assert.equal(read({ ...event, data: { ...data, action: 'missing' } }), undefined);
  assert.equal(read({ ...event, data: { ...data, sessionId: 'other' } }), undefined);
});

test('frame serializes HTML inside the trusted bootstrap and omits message bodies', () => {
  const document = frameDocument({ ...choices, html: '<script>untrusted()</script><p>Hello</p>' },
    'abcdef', true, 'Empty preview');
  assert.equal(document.match(/<\/script>/g)?.length, 1);
  assert.ok(document.includes('\\u003cscript>untrusted()\\u003c/script>'));
  assert.ok(document.includes("default-src 'none'; script-src 'nonce-abcdef'"));
  assert.ok(!document.includes(first.message));
});

// Thin test host and tiny hooks renderer for exercising the generated client bundle.
const clientSource = readFileSync(new URL('./client.js', import.meta.url), 'utf8');
const flushMicrotasks = () => new Promise(resolve => setImmediate(resolve));

function createRenderRuntime() {
  let root = null;
  let current = null;
  let pendingEffects = [];
  let dirty = false;
  let scheduled = false;
  let rendering = false;
  let ids = 0;

  function schedule() {
    if (!root) return;
    dirty = true;
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => {
      scheduled = false;
      flush();
    });
  }
  function hook(factory) {
    const fiber = current;
    const index = fiber.hookIndex++;
    if (index >= fiber.hooks.length) fiber.hooks[index] = factory();
    return fiber.hooks[index];
  }
  const react = {
    createElement(type, props, ...children) {
      const next = { ...(props ?? {}) };
      if (children.length === 1) next.children = children[0];
      else if (children.length > 1) next.children = children;
      return { type, props: next };
    },
    useId() {
      return hook(() => ({ id: `:r${++ids}:` })).id;
    },
    useRef(initial) {
      return hook(() => ({ current: initial }));
    },
    useState(initial) {
      const fiber = current;
      const slot = hook(() => ({ value: typeof initial === 'function' ? initial() : initial }));
      function setState(next) {
        if (!fiber.mounted) return;
        const value = typeof next === 'function' ? next(slot.value) : next;
        if (Object.is(value, slot.value)) return;
        slot.value = value;
        schedule();
      }
      return [slot.value, setState];
    },
    useEffect(effect, deps) {
      const fiber = current;
      const slot = hook(() => ({ init: true, deps: null, cleanup: null }));
      const changed = slot.init || !deps || !slot.deps || deps.length !== slot.deps.length
        || deps.some((value, index) => !Object.is(value, slot.deps[index]));
      if (!changed) return;
      slot.init = false;
      slot.deps = deps ? deps.slice() : null;
      pendingEffects.push({ fiber, slot, effect });
    },
    useMemo(factory, deps) {
      const slot = hook(() => ({ init: true, deps: null, value: undefined }));
      const changed = slot.init || !deps || !slot.deps || deps.length !== slot.deps.length
        || deps.some((value, index) => !Object.is(value, slot.deps[index]));
      if (changed) {
        slot.init = false;
        slot.deps = deps ? deps.slice() : null;
        slot.value = factory();
      }
      return slot.value;
    },
    useSyncExternalStore(subscribe, getSnapshot) {
      const fiber = current;
      const slot = hook(() => ({ unsubscribe: null }));
      if (slot.unsubscribe) slot.unsubscribe();
      const unsubscribe = subscribe(() => {
        if (fiber.mounted) schedule();
      });
      slot.unsubscribe = typeof unsubscribe === 'function' ? unsubscribe : null;
      return getSnapshot();
    },
  };

  function unmount(fiber) {
    if (!fiber || !fiber.mounted) return;
    fiber.mounted = false;
    for (const child of fiber.children) unmount(child);
    for (const slot of fiber.hooks) {
      if (typeof slot.cleanup === 'function') {
        const cleanup = slot.cleanup;
        slot.cleanup = null;
        cleanup();
      }
      if (typeof slot.unsubscribe === 'function') {
        const unsubscribe = slot.unsubscribe;
        slot.unsubscribe = null;
        unsubscribe();
      }
    }
    if (fiber.kind === 'host' && fiber.props.ref && typeof fiber.props.ref === 'object') {
      fiber.props.ref.current = null;
    }
  }
  function collect(value, out) {
    if (Array.isArray(value)) {
      for (const item of value) collect(item, out);
    } else if (value === null || value === undefined || typeof value === 'boolean') {
      return;
    } else if (typeof value === 'string' || typeof value === 'number') {
      out.push({ type: '#text', props: { value: String(value) } });
    } else {
      out.push(value);
    }
  }
  function createFiber(vnode, parent, key) {
    const type = vnode.type;
    const kind = type === '#text' ? 'text' : typeof type === 'function' ? 'comp' : 'host';
    return { kind, type, key, props: vnode.props ?? {}, parent, children: [], hooks: [], hookIndex: 0, mounted: true };
  }
  function reconcile(parent, vnodes) {
    const old = parent.children;
    const used = new Set();
    const next = [];
    for (let index = 0; index < vnodes.length; index++) {
      const vnode = vnodes[index];
      const rawKey = vnode.props && Object.prototype.hasOwnProperty.call(vnode.props, 'key')
        ? vnode.props.key : null;
      const key = rawKey === null || rawKey === undefined ? null : rawKey;
      let match = null;
      if (key !== null) {
        match = old.find(fiber => !used.has(fiber) && fiber.key === key && fiber.type === vnode.type) ?? null;
      } else {
        const candidate = old[index];
        if (candidate && !used.has(candidate) && candidate.key === null && candidate.type === vnode.type) match = candidate;
      }
      if (match) {
        used.add(match);
        match.props = vnode.props ?? {};
        next.push(match);
        renderFiber(match);
      } else {
        const fiber = createFiber(vnode, parent, key);
        next.push(fiber);
        renderFiber(fiber);
      }
    }
    for (const fiber of old) if (!used.has(fiber)) unmount(fiber);
    parent.children = next;
  }
  function renderFiber(fiber) {
    if (fiber.kind === 'text') return;
    if (fiber.kind === 'comp') {
      const previous = current;
      current = fiber;
      fiber.hookIndex = 0;
      let output;
      try {
        output = fiber.type(fiber.props);
      } finally {
        current = previous;
      }
      const vnodes = [];
      collect(output, vnodes);
      reconcile(fiber, vnodes);
      return;
    }
    if (!fiber.dom) {
      fiber.dom = {
        tag: fiber.type, props: fiber.props, contentWindow: fiber.type === 'iframe' ? {} : undefined,
        focus() {},
      };
    }
    fiber.dom.props = fiber.props;
    if (fiber.props.ref && typeof fiber.props.ref === 'object') fiber.props.ref.current = fiber.dom;
    const vnodes = [];
    collect(fiber.props.children, vnodes);
    reconcile(fiber, vnodes);
  }
  function flush() {
    if (!root) return;
    if (rendering) {
      dirty = true;
      return;
    }
    rendering = true;
    try {
      let guard = 0;
      do {
        dirty = false;
        pendingEffects = [];
        renderFiber(root);
        const effects = pendingEffects;
        pendingEffects = [];
        for (const { fiber, slot, effect } of effects) {
          if (!fiber.mounted) continue;
          if (slot.cleanup) {
            const cleanup = slot.cleanup;
            slot.cleanup = null;
            cleanup();
          }
          if (!fiber.mounted) continue;
          const cleanup = effect();
          slot.cleanup = typeof cleanup === 'function' ? cleanup : null;
        }
      } while (dirty && ++guard < 50);
    } finally {
      rendering = false;
    }
  }
  function mount(type, props) {
    root = { kind: 'comp', type, key: 'root', props, parent: null, children: [], hooks: [], hookIndex: 0, mounted: true };
    flush();
  }
  function nodes(scope = root) {
    const found = [];
    function visit(fiber) {
      if (!fiber || !fiber.mounted || fiber.kind === 'text') return;
      found.push(fiber);
      for (const child of fiber.children) visit(child);
    }
    visit(scope);
    return found;
  }
  function textOf(fiber) {
    if (!fiber) return '';
    if (fiber.kind === 'text') return fiber.props.value ?? '';
    return fiber.children.map(textOf).join('');
  }
  function click(fiber) {
    if (!fiber || fiber.props.disabled) return false;
    fiber.props.onClick?.({ currentTarget: fiber.dom });
    return true;
  }
  function invoke(fiber) {
    if (!fiber || typeof fiber.props.onClick !== 'function') return false;
    fiber.props.onClick({ currentTarget: fiber.dom });
    return true;
  }
  return {
    react, flush, mount, nodes, textOf, click, invoke,
    updateProps(patch) {
      if (!root) return;
      root.props = { ...root.props, ...patch };
      schedule();
    },
    unmount() {
      if (!root) return;
      const old = root;
      root = null;
      unmount(old);
    },
  };
}

function createHost({ sessionId = 'session-1' } = {}) {
  let promptImpl = async () => ({ ok: true, value: { accepted: true } });
  const promptCalls = [];
  const listListeners = new Set();
  const accessSources = new Map();
  const requestedAccess = [];
  function createSource(initialEntries = []) {
    let entries = [...initialEntries];
    let hasMore = false;
    let revision = 0;
    let snapshot = { entries, hasMore, revision, change: { kind: 'replace', entries } };
    const listeners = new Set();
    function commit(nextEntries, nextHasMore, change) {
      entries = [...nextEntries];
      hasMore = nextHasMore;
      revision += 1;
      snapshot = { entries, hasMore, revision, change };
      for (const listener of [...listeners]) listener();
    }
    return {
      getSnapshot: () => snapshot,
      subscribe(listener) {
        listeners.add(listener);
        return () => { listeners.delete(listener); };
      },
      replace(nextEntries, more = false) {
        commit(nextEntries, more, { kind: 'replace', entries: [...nextEntries] });
      },
      prepend(olderEntries, more = false) {
        commit([...olderEntries, ...entries], more, { kind: 'prepend', entries: [...olderEntries] });
      },
    };
  }
  function newBinding(initialEntries = []) {
    const eventSource = createSource(initialEntries);
    const binding = {
      sessionId,
      eventSource,
      ctx: {},
      session: {
        prompt(content, mode) {
          promptCalls.push({ binding, content, mode });
          return promptImpl(content, mode, binding);
        },
      },
    };
    return binding;
  }
  let binding = newBinding();
  const sessions = {
    binding(id) {
      return id === sessionId ? binding : undefined;
    },
    list: {
      getSnapshot: () => ({}),
      subscribe(listener) {
        listListeners.add(listener);
        return () => { listListeners.delete(listener); };
      },
    },
  };
  const remoteAccess = {
    source(kind, id, action) {
      requestedAccess.push([kind, id, action]);
      const key = `${kind}\0${id}\0${action}`;
      let source = accessSources.get(key);
      if (!source) {
        let value = true;
        const listeners = new Set();
        source = {
          getSnapshot: () => value,
          subscribe(listener) {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
          },
          set(next) {
            if (value === next) return;
            value = next;
            for (const listener of [...listeners]) listener();
          },
        };
        accessSources.set(key, source);
      }
      return source;
    },
  };
  function notifyList() {
    for (const listener of [...listListeners]) listener();
  }
  return {
    promptCalls,
    sessions,
    remoteAccess,
    requestedAccess,
    access: remoteAccess.source('session', sessionId, 'session/prompt'),
    get binding() { return binding; },
    get eventSource() { return binding.eventSource; },
    setPrompt(fn) { promptImpl = fn; },
    replaceBinding(initialEntries = []) {
      binding = newBinding(initialEntries);
      notifyList();
      return binding;
    },
    dropBinding() {
      binding = undefined;
      notifyList();
    },
    notifyList,
  };
}

function memoryStorage() {
  const values = new Map();
  return { getItem: key => values.get(key) ?? null, setItem(key, value) { values.set(key, String(value)); } };
}

function loadClient(react, storage = memoryStorage()) {
  let plugin;
  const messageListeners = new Set();
  const fakeWindow = {
    localStorage: storage,
    __ModuleLoader__: {
      load(definition) {
        plugin = definition.factory(() => react);
      },
    },
    addEventListener(type, listener) {
      if (type === 'message') messageListeners.add(listener);
    },
    removeEventListener(type, listener) {
      if (type === 'message') messageListeners.delete(listener);
    },
  };
  runInNewContext(clientSource, { window: fakeWindow, crypto: globalThis.crypto, console });
  return {
    plugin,
    dispatchMessage(event) {
      for (const listener of [...messageListeners]) listener(event);
    },
    messageListenerCount: () => messageListeners.size,
  };
}

const dictionary = {
  open: 'Open HTML preview', close: 'Close preview', confirm: 'Send this message', cancel: 'Cancel',
  readOnly: 'This session is read-only.', sending: 'Sending…', queued: 'Queued',
  failed: 'Couldn’t send. Try again.', empty: 'The preview contains no supported content.',
};

function mountPlugin({ sessionId = 'session-1', turn = { turn: 1, status: 'closed' }, seq = 2, entries = [], storage } = {}) {
  const runtime = createRenderRuntime();
  const loaded = loadClient(runtime.react, storage);
  const host = createHost({ sessionId });
  host.eventSource.replace(entries);
  const registrations = [];
  const locales = [];
  let injectedSlot;
  const ctx = {
    effect(fn) { return fn(); },
    locale: { register(name, dictionaries) { locales.push(dictionaries); return () => {}; } },
    slots: {
      inject(name, cb) { injectedSlot = name; return cb(); },
      register(meta, component) { registrations.push({ meta, component }); return () => {}; },
    },
    sessions: host.sessions,
    remoteAccess: host.remoteAccess,
  };
  loaded.plugin.apply(ctx);
  const t = key => locales[0]?.en[key] ?? key;
  runtime.mount(registrations[0].component, {
    seq, turn, sessionId, t, useAccess: action => host.remoteAccess.source('session', sessionId, action).getSnapshot(),
  });
  runtime.flush();
  const ui = {
    runtime, host, loaded, t, registrations, locales, injectedSlot, sessionId,
    settle: async () => {
      await flushMicrotasks();
      runtime.flush();
    },
    sections() {
      return runtime.nodes().filter(f => f.kind === 'host' && f.type === 'section');
    },
    card(title) {
      return ui.sections().find(section => runtime.textOf(section.children[0]) === title);
    },
    button(scope, label) {
      return runtime.nodes(scope).find(f => f.kind === 'host' && f.type === 'button' && runtime.textOf(f) === label);
    },
    status(scope) {
      const node = runtime.nodes(scope).find(f => f.kind === 'host' && f.props.role === 'status');
      return node ? runtime.textOf(node) : '';
    },
    iframe(scope) {
      return runtime.nodes(scope).find(f => f.kind === 'host' && f.type === 'iframe');
    },
  };
  return ui;
}

const makeEvent = (seq, type, data, surfaceOp) => ({ type: 'event', event: { type, seq, data, surfaceOp } });
const textParts = value => [{ type: 'text', text: typeof value === 'string' ? value : JSON.stringify(value) }];
const nativeCardEntries = (preview, { turn = 1, callId = 'card', start = 1 } = {}) => [
  makeEvent(start, 'tool/call', { turn, callId, name: TOOL_NAME }),
  makeEvent(start + 1, 'tool/result', {
    turn, message: { source: { callId }, content: textParts(preview), isError: false },
  }, 'append'),
];

test('replay skips malformed entries independently, dedupes legal seqs, and keeps attribution', () => {
  const call = (seq, callId, turn = 1, name = TOOL_NAME) => makeEvent(seq, 'tool/call', { turn, callId, name });
  const result = (seq, callId, { turn = 1, value = choices, isError = false, surfaceOp = 'append', content } = {}) =>
    makeEvent(seq, 'tool/result', {
      turn, message: { source: { callId }, content: content ?? textParts(value), isError },
    }, surfaceOp);
  const dispatch = (seq, data) => makeEvent(seq, 'tool/ptc-dispatch', { name: TOOL_NAME, isError: false, ...data });
  const other = { ...choices, title: '另一个' };
  const third = { ...choices, title: '第三个' };
  const throwingEntry = {};
  Object.defineProperty(throwingEntry, 'type', { get() { throw new Error('bad entry'); } });
  const throwingEvent = { type: 'event' };
  Object.defineProperty(throwingEvent, 'event', { get() { throw new Error('bad event'); } });
  let cards;
  assert.doesNotThrow(() => {
    cards = collectPreviews([
      null, undefined, 42, 'x', {}, { type: 'event' }, { type: 'event', event: null },
      { type: 'transient', event: { seq: 1 } }, throwingEntry, throwingEvent,
      { type: 'event', event: { type: 'tool/result', seq: 2, data: null, surfaceOp: 'append' } },
      call(3, 'good'), result(4, 'good'), result(4, 'good'),
      result(5, 'good', { surfaceOp: 'replace' }), result(6, 'good', { isError: true }),
      result(7, 'good', { value: 'not json' }), result(8, 'good', { value: { ...choices, version: 2 } }),
      result(9, 'missing'), result(10, 'good', { turn: 'bad' }),
      call(11, 'other', 2, 'other_tool'), result(12, 'other', { turn: 2 }),
      result(-1, 'good'), result('14', 'good'), result(15.5, 'good'),
      result(17, 'good', { content: 'not an array' }), result(18, 'good', { content: [null, { type: 'text', text: 7 }] }),
      call(20, 'root', 5, 'run_code'), dispatch(21, { turn: 5, content: textParts(other) }),
      dispatch(21, { turn: 5, content: textParts(other) }),
      call(30, 'root6', 6, 'run_code'), dispatch(31, { rootCallId: 'root6', content: textParts(third) }),
      makeEvent(32, 'tool/ptc-dispatch', { turn: 7, name: TOOL_NAME, isError: true, content: textParts(choices) }),
      dispatch(33, { rootCallId: 'missing', content: textParts(choices) }),
      dispatch(34, { turn: 7, name: 'other', content: textParts(choices) }),
    ]);
  });
  assert.deepEqual(cards.get(1), [{ seq: 4, preview: choices }]);
  assert.deepEqual(cards.get(5), [{ seq: 21, preview: other }]);
  assert.deepEqual(cards.get(6), [{ seq: 31, preview: third }]);
  assert.deepEqual([...cards.keys()].sort((a, b) => a - b), [1, 5, 6]);
  assert.equal(collectPreviews(null).size, 0);
  assert.equal(collectPreviews(undefined).size, 0);
});

test('generated client registers the turn tail and projects closed turns only', () => {
  const entries = [
    makeEvent(1, 'tool/call', { turn: 1, callId: 'c1', name: TOOL_NAME }),
    makeEvent(2, 'tool/result', { turn: 1, message: { source: { callId: 'c1' }, content: textParts(choices), isError: false } }, 'append'),
    makeEvent(3, 'tool/call', { turn: 1, callId: 'c2', name: TOOL_NAME }),
    makeEvent(4, 'tool/result', { turn: 1, message: { source: { callId: 'c2' }, content: textParts({ ...choices, title: '另一个' }), isError: false } }, 'append'),
    makeEvent(5, 'tool/call', { turn: 2, callId: 'root', name: 'run_code' }),
    makeEvent(6, 'tool/ptc-dispatch', { rootCallId: 'root', name: TOOL_NAME, isError: false, content: textParts({ ...choices, title: '第三个' }) }),
  ];
  const ui = mountPlugin({ entries, turn: { turn: 1, status: 'open' } });
  assert.ok(ui.loaded.plugin.inject.includes('remoteAccess'));
  assert.equal(ui.injectedSlot, 'conversation.chat.turnTail');
  assert.deepEqual({ ...ui.registrations[0].meta }, { name: 'conversation.chat.turnTail', id: 'local-html-preview', locale: 'local-html-preview' });
  assert.ok(ui.locales[0].en && ui.locales[0].zh);
  assert.equal(ui.sections().length, 0);
  ui.runtime.updateProps({ turn: { turn: 1, status: 'unknown' } });
  ui.runtime.flush();
  assert.equal(ui.sections().length, 0);
  ui.runtime.updateProps({ turn: { turn: 1, status: 'closed' } });
  ui.runtime.flush();
  assert.deepEqual(ui.sections().map(section => ui.runtime.textOf(section.children[0])), ['下一步', '另一个']);
  ui.runtime.updateProps({ turn: { turn: 2, status: 'closed' }, seq: 6 });
  ui.runtime.flush();
  assert.deepEqual(ui.sections().map(section => ui.runtime.textOf(section.children[0])), ['第三个']);
});

test('a tail page recovers after prepend and re-projects when the window is replaced', () => {
  const resultEntry = makeEvent(3, 'tool/result', {
    turn: 1, message: { source: { callId: 'native' }, content: textParts(choices), isError: false },
  }, 'append');
  const dispatchEntry = makeEvent(4, 'tool/ptc-dispatch', {
    rootCallId: 'root', name: TOOL_NAME, isError: false, content: textParts({ ...choices, title: 'PTC 卡' }),
  });
  const ui = mountPlugin({ entries: [resultEntry, dispatchEntry] });
  const titles = () => ui.sections().map(section => ui.runtime.textOf(section.children[0]));
  assert.deepEqual(titles(), []);
  ui.host.eventSource.prepend([
    makeEvent(1, 'tool/call', { turn: 1, callId: 'native', name: TOOL_NAME }),
    makeEvent(2, 'tool/call', { turn: 1, callId: 'root', name: 'run_code' }),
  ]);
  ui.runtime.flush();
  assert.deepEqual(titles(), ['下一步', 'PTC 卡']);
  ui.host.eventSource.replace([
    makeEvent(10, 'tool/call', { turn: 1, callId: 'replacement', name: TOOL_NAME }),
    makeEvent(11, 'tool/result', {
      turn: 1, message: { source: { callId: 'replacement' }, content: textParts({ ...choices, title: '另一个' }), isError: false },
    }, 'append'),
  ]);
  ui.runtime.flush();
  assert.deepEqual(titles(), ['另一个']);
  assert.equal(ui.host.promptCalls.length, 0);
  ui.host.eventSource.replace([]);
  ui.runtime.flush();
  assert.deepEqual(titles(), []);
});

test('HTML previews are read-only viewable and frame actions share live session permission', () => {
  const htmlPreview = {
    version: 1, kind: 'html', title: 'HTML 卡',
    html: '<p>Hello</p><button data-action="summary">摘要</button>',
    actions: [first, second],
  };
  const entries = [
    makeEvent(1, 'tool/call', { turn: 1, callId: 'html', name: TOOL_NAME }),
    makeEvent(2, 'tool/result', { turn: 1, message: { source: { callId: 'html' }, content: textParts(htmlPreview), isError: false } }, 'append'),
  ];
  const ui = mountPlugin({ entries });
  const card = () => ui.card('HTML 卡');
  const open = ui.button(card(), ui.t('open'));
  assert.ok(open && !open.props.disabled);
  assert.equal(ui.iframe(card()), undefined);
  assert.equal(ui.runtime.click(open), true);
  ui.runtime.flush();
  const iframe = ui.iframe(card());
  assert.ok(iframe);
  assert.equal(iframe.props.sandbox, 'allow-scripts');
  assert.equal(iframe.props.referrerPolicy, 'no-referrer');
  assert.ok(iframe.props.srcDoc.includes("default-src 'none'"));
  assert.ok(iframe.props.srcDoc.includes('"writable":true'));
  assert.equal(ui.loaded.messageListenerCount(), 1);
  const nonceOf = () => ui.iframe(card()).props.srcDoc.match(/script-src 'nonce-([^']+)'/)[1];
  const nonce = iframe.props.srcDoc.match(/script-src 'nonce-([^']+)'/)[1];
  const message = data => ui.loaded.dispatchMessage({ source: iframe.dom.contentWindow, origin: 'null', data });
  const valid = { channel: CHANNEL, token: nonce, action: first.id };
  message({ ...valid, token: 'wrong' });
  message({ ...valid, extra: true });
  ui.loaded.dispatchMessage({ source: {}, origin: 'null', data: valid });
  ui.loaded.dispatchMessage({ source: iframe.dom.contentWindow, origin: 'https://example.org', data: valid });
  ui.runtime.flush();
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  message(valid);
  ui.runtime.flush();
  assert.ok(ui.runtime.textOf(card()).includes(first.message));
  const confirm = ui.button(card(), ui.t('confirm'));
  assert.ok(confirm);
  ui.host.access.set(false);
  assert.equal(ui.runtime.invoke(confirm), true);
  message(valid);
  ui.runtime.flush();
  assert.equal(ui.host.promptCalls.length, 0);
  assert.ok(!ui.runtime.textOf(card()).includes(first.message));
  assert.equal(ui.status(card()), ui.t('readOnly'));
  assert.ok(ui.iframe(card()).props.srcDoc.includes('"writable":false'));
  ui.host.access.set(true);
  ui.runtime.flush();
  assert.equal(ui.status(card()), '');
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  assert.ok(ui.iframe(card()).props.srcDoc.includes('"writable":true'));
  assert.notEqual(nonceOf(), nonce);
  message(valid);
  ui.runtime.flush();
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  message({ ...valid, token: nonceOf() });
  ui.runtime.flush();
  assert.ok(ui.button(card(), ui.t('confirm')));
  ui.host.access.set(false);
  ui.runtime.flush();
  assert.equal(ui.runtime.click(ui.button(card(), ui.t('close'))), true);
  ui.runtime.flush();
  assert.equal(ui.iframe(card()), undefined);
  assert.equal(ui.loaded.messageListenerCount(), 0);
  assert.equal(ui.runtime.click(ui.button(card(), ui.t('open'))), true);
  ui.runtime.flush();
  assert.ok(ui.iframe(card()));
  assert.equal(ui.loaded.messageListenerCount(), 1);
  assert.equal(ui.host.promptCalls.length, 0);
});

test('revoking access disables choices and restores controls without reviving an invalidated confirmation', async () => {
  const ui = mountPlugin({ entries: nativeCardEntries(choices) });
  const card = () => ui.card('下一步');
  assert.equal(ui.runtime.click(ui.button(card(), first.label)), true);
  ui.runtime.flush();
  assert.ok(ui.button(card(), ui.t('confirm')));
  assert.ok(ui.runtime.textOf(card()).includes(first.message));
  ui.host.access.set(false);
  assert.equal(ui.runtime.invoke(ui.button(card(), ui.t('confirm'))), true);
  assert.equal(ui.host.promptCalls.length, 0);
  ui.runtime.flush();
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  assert.equal(ui.button(card(), first.label).props.disabled, true);
  assert.equal(ui.status(card()), ui.t('readOnly'));
  ui.host.access.set(true);
  ui.runtime.flush();
  assert.equal(ui.status(card()), '');
  assert.equal(ui.button(card(), first.label).props.disabled, false);
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  assert.ok(!ui.runtime.textOf(card()).includes(first.message));
  assert.equal(ui.runtime.click(ui.button(card(), first.label)), true);
  ui.runtime.flush();
  const confirm = ui.button(card(), ui.t('confirm'));
  assert.ok(confirm);
  assert.equal(ui.runtime.invoke(confirm), true);
  assert.equal(ui.runtime.invoke(confirm), true);
  assert.equal(ui.host.promptCalls.length, 1);
  assert.equal(ui.host.promptCalls[0].content.length, 1);
  assert.equal(ui.host.promptCalls[0].content[0].type, 'text');
  assert.equal(ui.host.promptCalls[0].content[0].text, first.message);
  assert.equal(ui.host.promptCalls[0].mode, 'queue');
  await ui.settle();
  assert.equal(ui.status(card()), `${ui.t('queued')} · ${first.label}`);
  assert.equal(ui.button(card(), first.label).props.disabled, true);
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
});

test('a new binding for the same session id isolates state and ignores the old late receipt', async () => {
  const oldEntries = nativeCardEntries({ ...choices, title: '旧会话卡' }, { callId: 'old', start: 1 });
  const newEntries = nativeCardEntries({ ...choices, title: '新绑定卡' }, { callId: 'new', start: 10 });
  const ui = mountPlugin({ entries: oldEntries });
  const oldBinding = ui.host.binding;
  const oldSource = oldBinding.eventSource;
  let resolveOld;
  const oldPrompt = new Promise(resolve => { resolveOld = resolve; });
  ui.host.setPrompt((content, mode, binding) => (binding.eventSource === oldSource
    ? oldPrompt : Promise.resolve({ ok: true, value: { accepted: true } })));
  const oldCard = () => ui.card('旧会话卡');
  const newCard = () => ui.card('新绑定卡');
  assert.equal(ui.runtime.click(ui.button(oldCard(), first.label)), true);
  ui.runtime.flush();
  assert.equal(ui.runtime.click(ui.button(oldCard(), ui.t('confirm'))), true);
  assert.equal(ui.host.promptCalls.length, 1);
  ui.host.replaceBinding(newEntries);
  await ui.settle();
  assert.equal(ui.card('旧会话卡'), undefined);
  assert.ok(newCard());
  assert.equal(ui.status(newCard()), '');
  assert.equal(ui.button(newCard(), first.label).props.disabled, false);
  assert.ok(!ui.runtime.textOf(newCard()).includes(first.message));
  resolveOld({ ok: true, value: { accepted: true } });
  await ui.settle();
  assert.equal(ui.host.promptCalls.length, 1);
  assert.equal(ui.status(newCard()), '');
  assert.equal(ui.button(newCard(), first.label).props.disabled, false);
  assert.equal(ui.runtime.click(ui.button(newCard(), first.label)), true);
  ui.runtime.flush();
  assert.equal(ui.runtime.click(ui.button(newCard(), ui.t('confirm'))), true);
  await ui.settle();
  assert.equal(ui.host.promptCalls.length, 2);
  assert.equal(ui.host.promptCalls[1].binding, ui.host.binding);
  assert.notEqual(ui.host.binding, oldBinding);
  assert.equal(ui.status(newCard()), `${ui.t('queued')} · ${first.label}`);
  assert.equal(ui.button(newCard(), first.label).props.disabled, true);
});

test('in-flight sends block duplicates, successful actions dedupe per binding/card, and other actions stay independent', async () => {
  const direct = {
    version: 1, kind: 'choices', title: '直接操作',
    actions: [{ id: 'alpha', label: 'Alpha', message: 'Alpha' }, { id: 'beta', label: 'Beta', message: 'Beta' }],
  };
  const secondCard = { ...direct, title: '第二张' };
  const entries = [
    ...nativeCardEntries(direct, { callId: 'a', start: 1 }),
    ...nativeCardEntries(secondCard, { callId: 'b', start: 3 }),
  ];
  const ui = mountPlugin({ entries });
  const deferred = [];
  ui.host.setPrompt(() => {
    let resolve;
    const promise = new Promise(done => { resolve = done; });
    deferred.push({ resolve });
    return promise;
  });
  const cardOne = () => ui.card('直接操作');
  const cardTwo = () => ui.card('第二张');
  const alphaBefore = ui.button(cardOne(), 'Alpha');
  assert.equal(ui.runtime.click(alphaBefore), true);
  assert.equal(ui.runtime.invoke(alphaBefore), true);
  assert.equal(ui.host.promptCalls.length, 1);
  ui.runtime.flush();
  assert.equal(ui.button(cardOne(), 'Alpha').props.disabled, true);
  assert.equal(ui.status(cardOne()), ui.t('sending'));
  assert.equal(ui.button(cardOne(), 'Beta').props.disabled, false);
  assert.equal(ui.runtime.click(ui.button(cardOne(), 'Beta')), true);
  assert.equal(ui.runtime.click(ui.button(cardTwo(), 'Alpha')), true);
  assert.equal(ui.host.promptCalls.length, 3);
  ui.runtime.flush();
  assert.equal(ui.button(cardOne(), 'Beta').props.disabled, true);
  assert.equal(ui.button(cardTwo(), 'Alpha').props.disabled, true);
  deferred[1].resolve({ ok: true, value: { accepted: true } });
  await ui.settle();
  assert.equal(ui.status(cardOne()), `${ui.t('queued')} · Beta`);
  assert.equal(ui.button(cardOne(), 'Beta').props.disabled, true);
  assert.equal(ui.button(cardOne(), 'Alpha').props.disabled, true);
  assert.equal(ui.status(cardTwo()), ui.t('sending'));
  deferred[0].resolve({ ok: true, value: { accepted: true } });
  await ui.settle();
  assert.equal(ui.button(cardOne(), 'Alpha').props.disabled, true);
  assert.equal(ui.runtime.invoke(alphaBefore), true);
  assert.equal(ui.host.promptCalls.length, 3);
  assert.equal(ui.runtime.invoke(ui.button(cardTwo(), 'Alpha')), true);
  assert.equal(ui.host.promptCalls.length, 3);
  deferred[2].resolve({ ok: true, value: { accepted: true } });
  await ui.settle();
  assert.equal(ui.status(cardTwo()), `${ui.t('queued')} · Alpha`);
  ui.host.eventSource.replace([]);
  ui.runtime.flush();
  assert.equal(ui.sections().length, 0);
  ui.host.eventSource.replace(entries);
  ui.runtime.flush();
  const remounted = ui.card('直接操作');
  assert.ok(remounted);
  const alphaAgain = ui.button(remounted, 'Alpha');
  const betaAgain = ui.button(remounted, 'Beta');
  assert.equal(alphaAgain.props.disabled, true);
  assert.equal(betaAgain.props.disabled, true);
  assert.equal(ui.runtime.invoke(alphaAgain), true);
  assert.equal(ui.runtime.invoke(betaAgain), true);
  assert.equal(ui.host.promptCalls.length, 3);
});

test('failed sends can be retried while other actions stay independent', async () => {
  const direct = {
    version: 1, kind: 'choices', title: '直接操作',
    actions: [{ id: 'alpha', label: 'Alpha', message: 'Alpha' }, { id: 'beta', label: 'Beta', message: 'Beta' }],
  };
  const ui = mountPlugin({ entries: nativeCardEntries(direct) });
  const card = () => ui.card('直接操作');
  let outcome = { ok: false, error: new Error('denied') };
  ui.host.setPrompt(async () => outcome);
  assert.equal(ui.runtime.click(ui.button(card(), 'Alpha')), true);
  await ui.settle();
  assert.equal(ui.host.promptCalls.length, 1);
  assert.equal(ui.status(card()), ui.t('failed'));
  assert.equal(ui.button(card(), 'Alpha').props.disabled, false);
  assert.equal(ui.button(card(), 'Beta').props.disabled, false);
  outcome = { ok: true, value: { accepted: true } };
  assert.equal(ui.runtime.click(ui.button(card(), 'Alpha')), true);
  await ui.settle();
  assert.equal(ui.host.promptCalls.length, 2);
  assert.equal(ui.status(card()), `${ui.t('queued')} · Alpha`);
  assert.equal(ui.button(card(), 'Alpha').props.disabled, true);
  assert.equal(ui.button(card(), 'Beta').props.disabled, false);
  let rejectBeta = true;
  ui.host.setPrompt(async () => {
    if (rejectBeta) {
      rejectBeta = false;
      throw new Error('network');
    }
    return { ok: true, value: { accepted: true } };
  });
  assert.equal(ui.runtime.click(ui.button(card(), 'Beta')), true);
  await ui.settle();
  assert.equal(ui.status(card()), ui.t('failed'));
  assert.equal(ui.button(card(), 'Beta').props.disabled, false);
  assert.equal(ui.button(card(), 'Alpha').props.disabled, true);
  assert.equal(ui.runtime.click(ui.button(card(), 'Beta')), true);
  await ui.settle();
  assert.equal(ui.status(card()), `${ui.t('queued')} · Beta`);
  assert.equal(ui.button(card(), 'Beta').props.disabled, true);
  assert.equal(ui.button(card(), 'Alpha').props.disabled, true);
  assert.equal(ui.host.promptCalls.length, 4);
});

test('rich previews have their own validation limit while html stays allowlisted', async () => {
  const rich = {
    version: 1, kind: 'rich', title: '富卡片',
    html: '<style>.panel{color:tomato}</style><p class="panel">Hello</p>',
    actions: [],
  };
  let tool;
  apply({ tools: { register: registered => { tool = registered; } } });
  assert.deepEqual(await tool.execute(rich), rich);
  assert.deepEqual(tool.parameters.properties.kind.enum, ['choices', 'html', 'rich']);
  assert.ok(normalizePreview({ ...rich, html: 'x'.repeat(64000) }));
  assert.equal(normalizePreview({ ...rich, html: 'x'.repeat(64001) }), null);
  assert.equal(normalizePreview({ ...rich, html: '   ' }), null);
  assert.equal(normalizePreview({ ...rich, html: 42 }), null);
  assert.equal(normalizePreview({ ...rich, kind: 'unknown' }), null);
  assert.ok(normalizePreview({ ...rich, actions: [first, second] }).actions.length === 2);
  assert.equal(normalizePreview({ ...rich, html: 'x'.repeat(16001), kind: 'html' }), null);
  const entries = nativeCardEntries({ ...rich, html: 'x'.repeat(64000) });
  assert.equal(collectPreviews(entries).get(1)?.[0]?.preview.kind, 'rich');
});

test('rich frames keep author CSS in the sanitized payload and allow only the trusted script', () => {
  const rich = {
    version: 1, kind: 'rich', title: 'Rich 卡', actions: [first],
    html: '<style>.panel{color:tomato}</style><p class="panel" style="font-weight:700">Hello</p>'
      + '<button data-action="summary">摘要</button><script>ignored()</script>',
  };
  const document = frameDocument(rich, 'abcdef', true, 'Empty preview', 'zh');
  assert.equal(document.match(/<script/g)?.length, 1);
  assert.equal(document.match(/<\/script>/g)?.length, 1);
  assert.ok(document.includes('\\u003cscript>ignored()\\u003c/script>'));
  assert.ok(!document.includes('<script>ignored()'));
  assert.ok(document.includes('\\u003cstyle>.panel{color:tomato}\\u003c/style>'));
  assert.ok(document.includes("default-src 'none'; script-src 'nonce-abcdef'; style-src 'unsafe-inline'; img-src data:; font-src data:; media-src data:; base-uri 'none'; form-action 'none'"));
  assert.ok(!document.includes("script-src 'unsafe-inline'"));
  assert.ok(document.includes('style summary table'), 'style must stay in the rich tag allowlist');
  assert.ok(!document.includes("'unsafe-eval'"));
  assert.ok(document.includes('ResizeObserver'));
  assert.ok(document.includes('body.scrollHeight'));
  assert.ok(document.includes('"writable":true'));
  assert.ok(!document.includes(first.message));
});

test('frame height messages are validated and clamped', () => {
  const frame = {};
  const event = { source: frame, origin: 'null', data: { channel: CHANNEL, token: 'nonce', height: 512 } };
  const read = candidate => readFrameHeight(candidate, frame, 'nonce');
  assert.equal(read(event), 512);
  assert.equal(read({ ...event, data: { ...event.data, height: 512.6 } }), 513);
  assert.equal(read({ ...event, data: { ...event.data, height: 12 } }), 160);
  assert.equal(read({ ...event, data: { ...event.data, height: 5000 } }), 1200);
  assert.equal(read({ ...event, source: {} }), undefined);
  assert.equal(read({ ...event, origin: 'https://example.org' }), undefined);
  assert.equal(read({ ...event, data: { ...event.data, token: 'other' } }), undefined);
  assert.equal(read({ ...event, data: { ...event.data, extra: true } }), undefined);
  assert.equal(read({ ...event, data: { channel: CHANNEL, token: 'nonce', height: '500' } }), undefined);
  assert.equal(read({ ...event, data: { channel: CHANNEL, token: 'nonce', height: Infinity } }), undefined);
  assert.equal(read({ ...event, data: { channel: CHANNEL, token: 'nonce', action: first.id } }), undefined);
  assert.equal(read({ ...event, data: null }), undefined);
  assert.equal(readFrameAction(event, frame, 'nonce', choices.actions), undefined);
});

test('rich previews render immediately, auto-size from validated frame messages, and keep permission-bound actions', async () => {
  const richPreview = {
    version: 1, kind: 'rich', title: 'Rich 卡',
    html: '<style>.panel{color:tomato}</style><label for="view">切换</label>'
      + '<input id="view" type="checkbox"><div class="panel">富内容</div>'
      + '<button data-action="summary">摘要</button><script>ignored()</script>',
    actions: [first, second],
  };
  const ui = mountPlugin({ entries: nativeCardEntries(richPreview) });
  const card = () => ui.card('Rich 卡');
  assert.ok(card());
  assert.ok(ui.iframe(card()), 'rich iframe renders without a toggle click');
  assert.equal(ui.button(card(), ui.t('open')), undefined);
  assert.equal(ui.button(card(), ui.t('close')), undefined);
  assert.equal(ui.button(card(), first.label), undefined);
  assert.equal(ui.iframe(card()).props.sandbox, 'allow-scripts');
  assert.equal(ui.iframe(card()).props.referrerPolicy, 'no-referrer');
  assert.equal(ui.iframe(card()).props.style.height, 360);
  const document = ui.iframe(card()).props.srcDoc;
  assert.ok(document.includes("default-src 'none'; script-src 'nonce-"));
  assert.ok(document.includes("style-src 'unsafe-inline'"));
  assert.ok(document.includes('\\u003cstyle>.panel{color:tomato}\\u003c/style>'));
  assert.ok(document.includes('\\u003cscript>ignored()\\u003c/script>'));
  assert.equal(document.match(/<script/g)?.length, 1);
  assert.ok(!document.includes(first.message));
  assert.equal(ui.loaded.messageListenerCount(), 1);

  const tokenOf = () => ui.iframe(card()).props.srcDoc.match(/"token":"([0-9a-f]+)"/)[1];
  let token = tokenOf();
  const frame = () => ui.iframe(card()).dom.contentWindow;
  const message = data => ui.loaded.dispatchMessage({ source: frame(), origin: 'null', data });
  const resize = height => ({ channel: CHANNEL, token, height });

  message(resize(777));
  ui.runtime.flush();
  assert.equal(ui.iframe(card()).props.style.height, 777);
  message({ ...resize(900), extra: true });
  message({ ...resize(900), token: 'wrong' });
  ui.loaded.dispatchMessage({ source: {}, origin: 'null', data: resize(700) });
  ui.loaded.dispatchMessage({ source: frame(), origin: 'https://example.org', data: resize(700) });
  ui.runtime.flush();
  assert.equal(ui.iframe(card()).props.style.height, 777);
  message(resize(5000));
  ui.runtime.flush();
  assert.equal(ui.iframe(card()).props.style.height, 1200);
  message(resize(2));
  ui.runtime.flush();
  assert.equal(ui.iframe(card()).props.style.height, 160);

  message({ channel: CHANNEL, token, action: first.id });
  ui.runtime.flush();
  assert.ok(ui.button(card(), ui.t('confirm')));
  assert.ok(ui.runtime.textOf(card()).includes(first.message));
  ui.host.access.set(false);
  ui.runtime.flush();
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  assert.equal(ui.status(card()), ui.t('readOnly'));
  assert.ok(ui.iframe(card()).props.srcDoc.includes('"writable":false'));
  assert.notEqual(tokenOf(), token);
  token = tokenOf();
  message({ channel: CHANNEL, token, action: first.id });
  ui.runtime.flush();
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  ui.host.access.set(true);
  ui.runtime.flush();
  assert.equal(ui.status(card()), '');
  assert.ok(!ui.runtime.textOf(card()).includes(first.message));
  assert.notEqual(tokenOf(), token);
  token = tokenOf();
  message({ channel: CHANNEL, token: 'old', action: first.id });
  ui.runtime.flush();
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  message({ channel: CHANNEL, token, action: first.id });
  ui.runtime.flush();
  const confirm = ui.button(card(), ui.t('confirm'));
  assert.ok(confirm);
  assert.equal(ui.runtime.click(confirm), true);
  await ui.settle();
  assert.equal(ui.host.promptCalls.length, 1);
  assert.equal(ui.host.promptCalls[0].content[0].text, first.message);
  assert.equal(ui.host.promptCalls[0].mode, 'queue');
  assert.equal(ui.status(card()), `${ui.t('queued')} · ${first.label}`);
  assert.equal(ui.iframe(card()).props.style.height, 160);
});

const decision = {
  version: 1, kind: 'rich', title: '部署参数', html: '<p>选择参数</p>', actions: [first],
  fields: [
    { id: 'region', label: '区域', type: 'choice', options: [{ value: 'sh', label: '上海' }, { value: 'bj', label: '北京' }] },
    { id: 'checks', label: '检查项', type: 'multi', options: [{ value: 'test', label: '测试' }, { value: 'backup', label: '备份' }] },
    { id: 'replicas', label: '副本数', type: 'number', min: 1, max: 9, step: 1 },
    { id: 'note', label: '备注', type: 'text' },
  ],
};
const decisionValues = { region: 'sh', checks: ['test', 'backup'], replicas: 3, note: '夜间执行' };
const charted = {
  version: 1, kind: 'rich', title: '趋势', html: '<p>趋势</p>', actions: [],
  charts: [{ id: 'sales', type: 'bar', title: '销量', labels: ['一月', '二月'], series: [{ name: '门店', values: [3, -1.5] }] }],
};

test('the tool keeps the card in durable metadata and gives the model only a short receipt', async () => {
  let tool;
  apply({ tools: { register: registered => { tool = registered; } } });
  const preview = await tool.execute({ ...decision, html: 'x'.repeat(64000) });
  assert.deepEqual(tool.output.presentationMeta({}, preview), preview);
  const [receipt] = tool.output.render({}, preview);
  assert.ok(receipt.text.length < 400);
  assert.ok(receipt.text.includes(decision.title));
  assert.ok(!receipt.text.includes('xxxx'));
});

test('replay reads metadata, so a truncated result text cannot drop a native or dispatched card', () => {
  const spilled = textParts('{"version":1\n\n[...]\n\n(Omitted 9 bytes. Full formatted result stored at: /x.txt.)');
  const cards = collectPreviews([
    makeEvent(1, 'tool/call', { turn: 1, callId: 'a', name: TOOL_NAME }),
    makeEvent(2, 'tool/result', { turn: 1, meta: decision, message: { source: { callId: 'a' }, content: spilled } }, 'append'),
    makeEvent(3, 'tool/ptc-dispatch', { turn: 1, name: TOOL_NAME, isError: false, meta: charted, content: spilled }),
    makeEvent(4, 'tool/ptc-dispatch', { turn: 1, name: TOOL_NAME, isError: false, meta: { version: 9 }, content: spilled }),
  ]);
  assert.deepEqual(cards.get(1), [{ seq: 2, preview: decision }, { seq: 3, preview: charted }]);
});

test('replay recovers cards that older versions lost to truncation from the recorded call arguments', () => {
  const spilled = textParts('{"ver\n\n[...]\n\n(Omitted 9 bytes. Full formatted result stored at: /x.txt. Use read.)');
  const cards = collectPreviews([
    makeEvent(1, 'tool/call', { turn: 1, callId: 'a', name: TOOL_NAME, arguments: JSON.stringify(choices) }),
    makeEvent(2, 'tool/result', { turn: 1, message: { source: { callId: 'a' }, content: spilled } }, 'append'),
    makeEvent(3, 'tool/ptc-dispatch', { turn: 1, name: TOOL_NAME, isError: false, arguments: choices, content: spilled }),
    makeEvent(4, 'tool/result', { turn: 1, message: { source: { callId: 'a' }, content: textParts('broken') } }, 'append'),
  ]);
  assert.deepEqual(cards.get(1), [{ seq: 2, preview: choices }, { seq: 3, preview: choices }]);
});

test('fields and charts are validated and accepted only on rich previews', () => {
  assert.deepEqual(normalizePreview(decision), decision);
  assert.deepEqual(normalizePreview(charted), charted);
  assert.equal(normalizePreview({ ...decision, kind: 'html' }), null);
  assert.equal(normalizePreview({ ...charted, kind: 'html' }), null);
  const field = patch => normalizePreview({ ...decision, fields: [{ ...decision.fields[0], ...patch }] });
  assert.equal(field({ id: 'Bad id' }), null);
  assert.equal(field({ type: 'password' }), null);
  assert.equal(field({ options: [] }), null);
  assert.equal(field({ options: [{ value: 'a', label: 'A' }, { value: 'a', label: 'B' }] }), null);
  assert.equal(normalizePreview({ ...decision, fields: [decision.fields[0], decision.fields[0]] }), null);
  assert.equal(normalizePreview({ ...decision, fields: [{ ...decision.fields[2], min: 10 }] }), null);
  assert.equal(normalizePreview({ ...decision, fields: [{ ...decision.fields[2], step: 0 }] }), null);
  assert.equal(normalizePreview({ ...decision, actions: [] }), null, 'fields need an action to submit them');
  const chart = patch => normalizePreview({ ...charted, charts: [{ ...charted.charts[0], ...patch }] });
  assert.equal(chart({ type: 'pie' }), null);
  assert.equal(chart({ labels: ['一月'] }), null);
  assert.equal(chart({ series: [{ name: '门店', values: [1, Infinity] }] }), null);
  assert.equal(chart({ series: [] }), null);
});

test('frame values must match every declared field exactly', () => {
  const frame = {};
  const read = (values, extra = {}) => readFrameAction({
    source: frame, origin: 'null', data: { channel: CHANNEL, token: 'nonce', action: first.id, values, ...extra },
  }, frame, 'nonce', decision.actions, decision.fields);
  assert.deepEqual(read(decisionValues), { ...first, values: decisionValues });
  const empty = { region: null, checks: [], replicas: null, note: '' };
  assert.deepEqual(read(empty).values, empty);
  for (const patch of [{ region: 'xx' }, { checks: ['test', 'test'] }, { checks: 'test' }, { replicas: 10 }, { replicas: '3' },
    { replicas: NaN }, { note: 'x'.repeat(201) }, { note: 'a\nb' }, { other: 1 }]) {
    assert.equal(read({ ...decisionValues, ...patch }), undefined, JSON.stringify(patch));
  }
  const { note, ...missing } = decisionValues;
  assert.equal(read(missing), undefined);
  assert.equal(read(decisionValues, { extra: 1 }), undefined);
  assert.equal(read(undefined), undefined);
  assert.equal(readFrameAction({ source: frame, origin: 'null',
    data: { channel: CHANNEL, token: 'nonce', action: first.id, values: {} } }, frame, 'nonce', choices.actions), undefined);
});

test('submitted values become readable lines under the declared message', () => {
  const text = composeMessage({ ...first, values: decisionValues }, decision.fields, '未填写');
  assert.equal(text, '请给摘要\n\n- 区域: 上海\n- 检查项: 测试, 备份\n- 副本数: 3\n- 备注: 夜间执行');
  assert.ok(composeMessage({ ...first, values: { region: null, checks: [], replicas: 0, note: ' ' } }, decision.fields, '未填写')
    .endsWith('- 区域: 未填写\n- 检查项: 未填写\n- 副本数: 0\n- 备注: 未填写'));
  assert.equal(composeMessage(first, [], '未填写'), first.message);
});

test('frame control state is bounded and comes only from the bound frame', () => {
  const frame = {};
  const event = { source: frame, origin: 'null', data: { channel: CHANNEL, token: 'nonce', state: [true, 'abc'] } };
  const read = candidate => readFrameState(candidate, frame, 'nonce');
  assert.deepEqual(read(event), [true, 'abc']);
  assert.equal(read({ ...event, source: {} }), undefined);
  assert.equal(read({ ...event, origin: 'https://example.org' }), undefined);
  for (const patch of [{ token: 'x' }, { extra: 1 }, { state: [1] }, { state: {} }, { state: ['x'.repeat(201)] },
    { state: Array(401).fill(true) }]) assert.equal(read({ ...event, data: { ...event.data, ...patch } }), undefined);
});

function frameTools(ui, title) {
  const card = () => ui.card(title);
  const payload = () => ui.iframe(card()).props.srcDoc;
  const token = () => payload().match(/"token":"([0-9a-f]+)"/)[1];
  return { card, payload, send(data) {
    ui.loaded.dispatchMessage({ source: ui.iframe(card()).dom.contentWindow, origin: 'null', data: { channel: CHANNEL, token: token(), ...data } });
    ui.runtime.flush();
  } };
}

test('a card sends the confirmed field values, exactly as shown, and only once', async () => {
  const ui = mountPlugin({ entries: nativeCardEntries(decision) });
  const { card, send } = frameTools(ui, decision.title);
  send({ action: first.id });
  assert.equal(ui.button(card(), ui.t('confirm')), undefined, 'values are required on a card with fields');
  send({ action: first.id, values: decisionValues });
  const shown = composeMessage({ ...first, values: decisionValues }, decision.fields, ui.t('unset'));
  assert.ok(ui.runtime.textOf(card()).includes(shown));
  assert.equal(ui.host.promptCalls.length, 0);
  ui.host.access.set(false);
  ui.runtime.flush();
  assert.ok(!ui.runtime.textOf(card()).includes(shown));
  ui.host.access.set(true);
  ui.runtime.flush();
  assert.ok(!ui.runtime.textOf(card()).includes(shown));
  send({ action: first.id, values: decisionValues });
  ui.runtime.click(ui.button(card(), ui.t('confirm')));
  await ui.settle();
  assert.equal(ui.host.promptCalls[0].content[0].text, shown);
  send({ action: first.id, values: { ...decisionValues, replicas: 4 } });
  assert.equal(ui.button(card(), ui.t('confirm')), undefined);
  assert.equal(ui.host.promptCalls.length, 1);
});

test('control state survives a reload per session and card, without reloading the open frame', () => {
  const storage = memoryStorage();
  const entries = nativeCardEntries(decision);
  const ui = mountPlugin({ entries, storage });
  const tools = frameTools(ui, decision.title);
  const before = tools.payload();
  assert.ok(before.includes('"state":null'));
  tools.send({ state: [true, 'abc'] });
  assert.equal(tools.payload(), before);
  ui.runtime.unmount();
  const reopened = mountPlugin({ entries, storage });
  assert.ok(frameTools(reopened, decision.title).payload().includes('"state":[true,"abc"]'));
  const other = mountPlugin({ entries, storage, sessionId: 'session-2' });
  assert.ok(frameTools(other, decision.title).payload().includes('"state":null'));
  const blocked = mountPlugin({ entries, storage: { getItem() { throw new Error('blocked'); }, setItem() { throw new Error('blocked'); } } });
  const guarded = frameTools(blocked, decision.title);
  assert.doesNotThrow(() => guarded.send({ state: [true] }));
  blocked.host.access.set(false);
  blocked.runtime.flush();
  assert.ok(guarded.payload().includes('"state":[true]'), 'a rebuilt frame keeps the controls');
});

test('stored control state is capped to the most recent cards', () => {
  const storage = memoryStorage();
  for (let index = 0; index < 60; index++) {
    const ui = mountPlugin({ entries: nativeCardEntries(decision), storage, sessionId: `s${index}` });
    frameTools(ui, decision.title).send({ state: [true] });
    ui.runtime.unmount();
  }
  const payload = id => frameTools(mountPlugin({ entries: nativeCardEntries(decision), storage, sessionId: id }), decision.title).payload();
  assert.ok(payload('s59').includes('"state":[true]'));
  assert.ok(payload('s0').includes('"state":null'));
});

test('rich frames receive fields, charts and the host theme without message bodies', () => {
  const theme = { scheme: 'dark', vars: { '--dsh-bg': '#111' } };
  const document = frameDocument({ ...decision, charts: charted.charts }, 'abcdef', true, 'Empty', 'zh', { theme, state: ['</script>'] });
  assert.ok(document.includes('"fields":[{"id":"region"'));
  assert.ok(document.includes('"charts":[{"id":"sales"'));
  assert.ok(document.includes('"scheme":"dark"'));
  assert.equal(document.match(/<\/script>/g)?.length, 1);
  assert.ok(!document.includes(first.message));
});
