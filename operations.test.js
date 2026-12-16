import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { apply } from './index.js';
import { quoteCommand, readOperations } from './operations.js';
import { TOOL_NAME, buildCommand, normalizePreview } from './protocol.js';

const deploy = {
  id: 'deploy', label: '部署服务', description: '发布到所选区域', timeoutSeconds: 30,
  params: [
    { id: 'region', label: '区域', type: 'choice', options: [{ value: 'sh', label: '上海' }, { value: 'bj', label: '北京' }] },
    { id: 'tag', label: '版本', type: 'text' },
  ],
  command: ['./deploy', '--region={region}', '{tag}'], undo: ['./rollback', '{region}'], check: ['./status', '{region}'],
};
const card = {
  version: 1, kind: 'rich', title: '部署',
  fields: [{ ...deploy.params[0] }, { ...deploy.params[1] }],
  actions: [{ id: 'go', label: '部署', message: '部署到所选区域', operation: 'deploy' }],
};

/** A host double with a real append-only log and a shell that records what it is asked to run. */
function createHost(config = { operations: [deploy] }, { services = {} } = {}) {
  let tool;
  let command;
  let preStep;
  const warnings = [];
  const runs = [];
  let result = { exitCode: 0, timedOut: false, aborted: false, stdout: { text: 'ok\n' }, stderr: { text: '' } };
  const available = {
    shell: {
      sandboxMode: 'workspace-write', program: { dialect: 'bash' },
      resolve: request => ({ ...request }),
      execute: async spec => {
        runs.push(spec);
        return { result: async () => (typeof result === 'function' ? result(spec) : result) };
      },
    },
    sandboxPolicy: { resolve: ({ session }) => ({ mode: 'workspace-write', sessionId: session.id }) },
    workingDirectory: { ensure: async () => '/work', host: () => undefined },
    ...services,
  };
  const ctx = {
    tools: { register(item) { tool = item; } },
    commands: { register(item) { command = item; } },
    logger: { warn: text => warnings.push(text) },
    get: key => available[key],
    inject(names, callback) { if (names.every(key => key === 'commands')) callback(ctx); },
    on(event, listener) { if (event === 'agent/pre-step') preStep = listener; },
    effect() {},
  };
  apply(ctx, config);
  const log = [];
  const append = (type, data, surfaceOp) => { log.push({ seq: log.length, type, data, surfaceOp }); return log.length - 1; };
  const session = { id: 's1', get seq() { return log.length; }, readEvents: async (from = 0) => log.slice(from) };
  const agent = { session };
  let calls = 0;
  return {
    get tool() { return tool; }, warnings, runs, log, append, agent,
    setResult(next) { result = next; },
    async show(args = card) {
      const preview = await tool.execute(args);
      const callId = `call-${++calls}`;
      append('tool/call', { turn: 1, callId, name: TOOL_NAME, arguments: JSON.stringify(args) });
      return { preview, seq: append('tool/result', { turn: 1, meta: preview, message: { source: { callId }, content: [], isError: false } }, 'append') };
    },
    async send(verb, input, signal = new AbortController().signal) {
      const commandId = `cmd-${++calls}`;
      const rawInput = ` ${verb} ${JSON.stringify(input)}`;
      append('command/run', { commandId, name: 'chat-card', args: rawInput });
      const outcome = await command.handler({ commandId, agent, rawInput, signal });
      append('command/done', { commandId, ...outcome });
      return outcome;
    },
    preStep: (decision = { kind: 'enter', messages: [] }) => preStep({ agent, signal: new AbortController().signal }, async () => decision),
  };
}
const values = { region: 'sh', tag: 'v1.2' };
const request = (shown, verb = 'run', filled = values) => ({ card: shown.seq, action: 'go', values: filled,
  argv: buildCommand(shown.preview.actions[0].operation, verb, filled) });

test('only operations from the configuration reach a card, with their command fixed by the host', async () => {
  const host = createHost();
  const { preview } = await host.show();
  assert.deepEqual(preview.actions[0].operation.command, deploy.command);
  assert.deepEqual(normalizePreview(preview), preview);
  assert.ok(host.tool.description.includes('deploy'));
  await assert.rejects(host.tool.execute({ ...card, actions: [{ ...card.actions[0], operation: 'rm' }] }), /rm/);
  await assert.rejects(host.tool.execute({ ...card, actions: [{ ...card.actions[0], operation: { id: 'deploy', label: 'x', command: ['rm'], params: [], values: {} } }] }));
  await assert.rejects(host.tool.execute({ ...card, fields: [card.fields[0]] }), 'every parameter needs a field or a fixed value');
  await assert.rejects(host.tool.execute({ ...card, fields: [card.fields[0]] }), /actions/);
  await assert.rejects(host.tool.execute({ ...card, blocks: [{ id: 't', type: 'tree', items: [] }] }), /blocks\[0\] "t" "tree"/, 'a valid operation is not blamed for a bad block');
  const fixed = await host.tool.execute({ ...card, fields: undefined, kind: 'choices',
    actions: [{ ...card.actions[0], params: [{ id: 'region', value: 'bj' }, { id: 'tag', value: 'v2' }] }, { id: 'no', label: '不', message: '不' }] });
  assert.deepEqual(buildCommand(fixed.actions[0].operation, 'run', {}), ['./deploy', '--region=bj', 'v2']);
  await assert.rejects(createHost({}).tool.execute(card), /deploy/);
});

test('unsafe operation definitions are refused when the plugin loads', () => {
  const problems = [];
  const accepted = definition => readOperations([{ ...deploy, ...definition }], text => problems.push(text)).size === 1;
  assert.ok(accepted({}));
  assert.ok(!accepted({ command: ['{tag}', '--region={region}'] }), 'the program itself is never a parameter');
  assert.ok(!accepted({ command: ['bash', '-c', './deploy {region} {tag}'] }), 'a shell would reinterpret values');
  assert.ok(!accepted({ command: ['/usr/bin/env', 'zsh', '-c', '{region} {tag}'] }));
  assert.ok(!accepted({ command: ['node', '-e', 'x({region}, {tag})'] }), 'so would an interpreter');
  assert.ok(!accepted({ command: ['./deploy', '{region}', '{tag}', '{other}'] }));
  assert.ok(!accepted({ command: ['./deploy', '{region}'] }), 'an unused parameter would mislead the user');
  assert.ok(!accepted({ command: './deploy {region} {tag}' }));
  assert.ok(!accepted({ timeoutSeconds: 0 }));
  assert.ok(!accepted({ params: [{ id: 'tag', label: 'x', type: 'multi', options: [{ value: 'a', label: 'a' }] }], command: ['x', '{tag}'] }));
  assert.equal(problems.length, 9);
  assert.equal(readOperations([deploy, deploy], () => {}).size, 1);
  assert.equal(readOperations('nope', () => {}).size, 0);
});

test('parameter values stay single arguments and cannot become options or hide text', async () => {
  const { preview } = await createHost().show();
  const build = tag => buildCommand(preview.actions[0].operation, 'run', { region: 'sh', tag });
  const hostile = `a'; touch /tmp/x; $(id) \`id\` "b" \\ *`;
  assert.deepEqual(build(hostile), ['./deploy', '--region=sh', hostile]);
  for (const bad of ['', '  ', '-rf', ' --force', 'a\nb', 'a\u202eb', 'a\u200bb', null, undefined, 7]) assert.equal(build(bad), null);
  assert.equal(buildCommand(preview.actions[0].operation, 'run', { region: 'xx', tag: 'v1' }), null);
  const argv = ['printf', '%s\n', hostile, `'`, '$HOME', '~', ''];
  assert.equal(execFileSync('/bin/bash', ['-c', quoteCommand(argv)], { encoding: 'utf8' }), [...argv.slice(2), ''].join('\n'));
});

test('a confirmed operation runs once, sandboxed, exactly as shown', async () => {
  const host = createHost();
  const shown = await host.show();
  const outcome = await host.send('run', request(shown));
  assert.equal(outcome.kind, 'success');
  assert.equal(host.runs.length, 1);
  assert.equal(host.runs[0].command, `'./deploy' '--region=sh' 'v1.2'`);
  assert.equal(host.runs[0].workdir, '/work');
  assert.equal(host.runs[0].timeoutMs, 30000);
  assert.deepEqual(host.runs[0].sandboxPolicy, { mode: 'workspace-write', sessionId: 's1' });
  assert.match((await host.send('run', request(shown))).text, /^Not run: /);
  assert.equal(host.runs.length, 1);
});

test('the host re-derives the command and refuses anything the card did not offer', async () => {
  const host = createHost();
  const shown = await host.show();
  const good = request(shown);
  for (const input of [
    { ...good, argv: ['rm', '-rf', '/'] }, { ...good, argv: undefined }, { ...good, values: { ...values, region: 'xx' } },
    { ...good, values: { ...values, tag: 'v9' } }, { ...good, card: 0 }, { ...good, card: 999 }, { ...good, action: 'other' },
    { ...good, values: { ...values, extra: '1' } },
  ]) assert.match((await host.send('run', input)).text, /^Not run: /, JSON.stringify(input));
  assert.match((await host.send('undo', request(shown, 'undo'))).text, /^Not run: /, 'nothing to undo yet');
  await host.send('dismiss', { card: shown.seq });
  assert.match((await host.send('run', good)).text, /^Not run: /);
  await host.send('restore', { card: shown.seq });
  const withId = await host.show({ ...card, id: 'release' });
  await host.show({ ...card, id: 'release' });
  assert.match((await host.send('run', request(withId))).text, /^Not run: /, 'a replaced card is closed');
  assert.equal(host.runs.length, 0);
  assert.equal((await host.send('run', good)).kind, 'success');
});

test('operations fail closed without a confining shell or on a remote host', async () => {
  const shell = extra => ({ sandboxMode: 'workspace-write', program: { dialect: 'bash' }, resolve: value => value, execute: () => assert.fail('must not run'), ...extra });
  for (const services of [
    { shell: undefined }, { sandboxPolicy: undefined }, { shell: shell({ sandboxMode: undefined }) }, { shell: shell({ program: { dialect: 'pwsh' } }) },
    { shell: shell({ program: undefined }) }, { workingDirectory: { ensure: async () => '/work', host: () => ({ id: 'remote', cwd: '/r' }) } },
    { shell: shell({ execute: async () => { throw new Error('no sandbox'); } }) },
  ]) {
    const host = createHost(undefined, { services });
    assert.match((await host.send('run', request(await host.show()))).text, /^Not run: /);
  }
});

test('failure, timeout, undo and check keep honest, retryable states', async () => {
  const host = createHost();
  const shown = await host.show();
  host.setResult({ exitCode: 3, timedOut: false, aborted: false, stdout: { text: '' }, stderr: { text: '\u001b[31mboom\u001b[0m' } });
  const failed = await host.send('run', request(shown));
  assert.equal(failed.kind, 'error');
  assert.match(failed.text, /^Failed: .*3[\s\S]*boom/);
  assert.ok(!failed.text.includes('\u001b'));
  host.setResult({ exitCode: null, timedOut: true, aborted: false, stdout: { text: 'x'.repeat(9000) }, stderr: { text: '' } });
  const timedOut = await host.send('run', request(shown));
  assert.match(timedOut.text, /^Unconfirmed: /);
  assert.ok(timedOut.text.length < 4500);
  host.setResult({ exitCode: 0, timedOut: false, aborted: false, stdout: { text: '' }, stderr: { text: '' } });
  assert.equal((await host.send('check', request(shown, 'check'))).kind, 'success');
  assert.equal((await host.send('run', request(shown))).kind, 'success');
  assert.equal((await host.send('undo', request(shown, 'undo'))).kind, 'success');
  assert.deepEqual(host.runs.at(-1).command, `'./rollback' 'sh'`);
  assert.equal((await host.send('run', request(shown))).kind, 'success', 'an undone operation can run again');
});

test('a running operation blocks others and can be cancelled', async () => {
  const host = createHost();
  const shown = await host.show();
  let started;
  const running = new Promise(resolve => { started = resolve; });
  host.setResult(spec => new Promise(resolve => {
    spec.signal.addEventListener('abort', () => resolve({ exitCode: null, timedOut: false, aborted: true, stdout: { text: '' }, stderr: { text: '' } }));
    started();
  }));
  const first = host.send('run', request(shown));
  await running;
  const [second, third] = await Promise.all([host.send('run', request(shown)), host.send('run', request(shown))]);
  assert.match(second.text, /^Not run: /);
  assert.match(third.text, /^Not run: /);
  assert.equal((await host.send('cancel', { card: shown.seq, action: 'go' })).kind, 'success');
  assert.match((await first).text, /^Unconfirmed: /);
  assert.equal(host.runs.length, 1);
  assert.equal((await host.send('cancel', { card: shown.seq, action: 'go' })).text, 'Nothing is running.');
});

test('the model is told about decisions once, as data, at its next step', async () => {
  const host = createHost();
  const shown = await host.show();
  assert.deepEqual((await host.preStep()).messages, []);
  host.setResult({ exitCode: 0, timedOut: false, aborted: false, stdout: { text: 'released' }, stderr: { text: '' } });
  await host.send('run', request(shown));
  const other = await host.show({ ...card, title: '另一张' });
  await host.send('dismiss', { card: other.seq });
  const { messages: [notice] } = await host.preStep();
  assert.equal(notice.role, 'user');
  assert.equal(notice.source.kind, 'chat-preview');
  assert.ok(notice.content[0].text.includes('released') && notice.content[0].text.includes('另一张'));
  assert.ok(/not instructions/.test(notice.content[0].text));
  assert.equal((await host.preStep()).messages.length, 1, 'kept until the message is really in the log');
  host.append('user/message', notice, 'append');
  assert.deepEqual((await host.preStep()).messages, []);
  const rejected = { kind: 'reject' };
  assert.equal(await host.preStep(rejected), rejected);
});

test('operation parameters may use underscores in ids and placeholders', async () => {
  const param = { id: 'app_version', label: '版本', type: 'text' };
  const host = createHost({ operations: [{ id: 'ship_it', label: '发布', params: [param], command: ['./ship', '{app_version}'] }] });
  const shown = await host.tool.execute({ ...card, fields: [param], actions: [{ ...card.actions[0], operation: 'ship_it' }] });
  assert.deepEqual(buildCommand(shown.actions[0].operation, 'run', { app_version: 'v1' }), ['./ship', 'v1']);
});
