import test from 'node:test';
import assert from 'node:assert/strict';
import { apply } from './index.js';
import { CHANNEL, TOOL_NAME, normalizePreview, collectPreviews, readFrameAction } from './protocol.js';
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
