// Autark's own live text reaches the model as the system's words, never as a person's (owner, 25.12.2026): Claude Code takes
// it from the host's UserPromptSubmit hook as a system message behind the user message (engines/claude/live-hook.ts), Codex as a
// developer message in the thread (engines/codex/engine.ts withDeveloper), the OpenAI API as a developer item. What quotes others
// stays in the input. An engine or a version that takes neither gets everything in the input, as before. That a real Claude Code
// still puts the hook's text there as `system`: test/live/claude-live-system.test.ts.
// Owns: these assertions only. Never: real engines, timers or the network beyond loopback.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CodexEngine, withDeveloper } from '../../../src/runtime/engines/codex/engine.ts';
import { RpcError } from '../../../src/runtime/engines/codex/rpc.ts';
import { engineInput, overlay, wholeText } from '../../../src/shared/text/context-text.ts';
import { claudeAccount, claudeSetup } from './claude-fixture.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';

const OWN = '# Where I am\nOn the PC desk.\n\nNow: Sat 26 Dec 2026, 10:00.';
const QUOTED = '## My chats\n1.1.2 · Desk · newest Alex: "Hello"';
const NEWS = 'My standing text changed since this session began.';
const SYSTEM = { stable: 'STABLE', volatile: `${OWN}\n\n${QUOTED}`, live: { own: OWN, quoted: QUOTED } };
const live = (text: string) => `<live>\n${text}\n</live>`;
const NEW_CLI = '2.1.358';
const texts = (content: any[]): string[] => content.map((part) => part.text);

const callback = (id: string, request = 'cb') => ({ type: 'control_request', request_id: request, request: { subtype: 'hook_callback', callback_id: id, input: {} } });

// ------------------------------------------------------------------ Claude Code: a turn

const MODEL_CALL = { type: 'stream_event', event: { type: 'message_start', message: { id: 'step', model: 'claude-opus-5-6', usage: { input_tokens: 5 } } } };

/** A scripted CLI: asks for all, none or only the last piece, and may give just a result without streaming. */
function cli(version: string, asks: boolean | 'last' = true, stream = true) {
  const got: string[][] = [];
  const h = claudeSetup({ get version() { return version; }, exit: false, turn: (call, session) => {
    const init = (call.child.lines as any[]).find((line) => line?.request?.subtype === 'initialize');
    const ids: string[] = asks ? (init?.request.hooks.UserPromptSubmit ?? []).flatMap((entry: any) => entry.hookCallbackIds) : [];
    if (asks === 'last') ids.splice(0, ids.length - 1);
    const given: string[] = [];
    got.push(given);
    const end = () => {
      if (stream) call.child.send(MODEL_CALL);
      call.child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session });
      setImmediate(() => call.child.exit(0));
    };
    const prior = call.child.onLine;
    call.child.onLine = (message, child) => {
      if (message?.type !== 'control_response' || !ids.includes(message.response?.request_id)) { prior?.(message, child); return; }
      given.push(message.response.response.hookSpecificOutput?.additionalContext);
      if (given.length === ids.length) end();
    };
    if (!ids.length) { setImmediate(end); return []; }
    return ids.map((id) => callback(id, id));
  } });
  const userTexts = (turn: number) => texts((h.cli.of('turn')[turn]!.child.lines as any[]).find((line) => line?.type === 'user').message.content);
  const asked = (turn: number) => (h.cli.of('turn')[turn]!.child.lines as any[]).some((line) => line?.request?.subtype === 'initialize');
  return { ...h, got, userTexts, asked, upgrade: (next: string) => { version = next; return h.engine.cliChanged(); } };
}

test('claude: once the version is known, Autark\'s own part goes as a system message and only the quoted part stands in the user message', async () => {
  const h = cli(NEW_CLI);
  assert.equal(h.engine.canPromoteLive(), false);
  const first = await h.engine.run(turnInput({ account: claudeAccount(), system: SYSTEM }).input);
  assert.equal(first.stop, 'done');
  assert.equal(first.liveFallback, true, 'the first turn used user input even though the next one can use the hook');
  assert.equal(first.liveMissed, undefined);
  assert.equal(h.engine.canPromoteLive(), true);
  assert.equal(h.asked(0), false, 'the first turn after a start: the version is not named yet');
  assert.deepEqual(h.userTexts(0), [live(SYSTEM.volatile), 'hello']);

  const records: any[] = [];
  const second = await h.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: first.session, system: { ...SYSTEM, standing: NEWS }, onRequest: (_boundary: string, body: unknown) => records.push(structuredClone(body)) }).input);
  assert.equal(second.stop, 'done');
  assert.equal(second.liveMissed, undefined);
  assert.equal(second.liveFallback, undefined);
  assert.deepEqual(second.session, first.session);
  const lines = h.cli.of('turn')[1]!.child.lines as any[];
  assert.equal(lines[0].request?.subtype, 'initialize', 'the hook stands before the first user line');
  assert.deepEqual(h.got[1], [NEWS, live(OWN)]);
  assert.deepEqual(h.userTexts(1), [live(QUOTED), 'hello']);
  const input = engineInput(records[0])!.input;
  assert.deepEqual(input, [live(QUOTED), 'hello', { type: 'UserPromptSubmit', text: NEWS }, { type: 'UserPromptSubmit', text: live(OWN) }]);
  assert.deepEqual(overlay(wholeText(JSON.stringify({ input }))).map((block) => block.kind), ['user', 'user', 'plain', 'plain'], 'a hook answer is not proof of a provider role');
});

test('claude: a CLI that never asks for the text is found out: the turn says so, and from then on the text goes in the input', async () => {
  const h = cli(NEW_CLI, false);
  const first = await h.engine.run(turnInput({ account: claudeAccount() }).input);
  const records: unknown[] = [];
  const missed = await h.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: first.session, system: SYSTEM, onRequest: (_: string, body: unknown) => records.push(body) }).input);
  assert.equal(missed.stop, 'done');
  assert.deepEqual(engineInput(records[0])?.input, [live(QUOTED), 'hello'], 'no hook answer, no hook text in Context');
  assert.equal(missed.liveMissed, true);
  assert.equal(missed.liveFallback, undefined);
  assert.equal(h.engine.canPromoteLive(), false, 'a version that missed the hook is no longer eligible for promotion');
  const fallback = await h.engine.run(turnInput({ account: claudeAccount(), runId: 'run_3', session: first.session, system: SYSTEM }).input);
  assert.equal(fallback.liveFallback, true);
  assert.equal(h.engine.canPromoteLive(), false);
  assert.equal(h.asked(2), false);
  assert.deepEqual(h.userTexts(2), [live(SYSTEM.volatile), 'hello']);
});

// ------------------------------------------------------------------ Codex and the OpenAI API

test('codex: the standing update and Autark\'s own part join the thread as one developer message; refused, all of it stays in the input', async () => {
  const sent: any[] = [];
  const open = { request: async (method: string, params: unknown) => { sent.push([method, params]); return {}; } } as never;
  const input = turnInput({ system: { ...SYSTEM, standing: NEWS } }).input;
  const taken = await withDeveloper(open, 'thr_1', input);
  const developer = { type: 'message', role: 'developer', content: [{ type: 'input_text', text: NEWS }, { type: 'input_text', text: live(OWN) }] };
  assert.deepEqual(sent, [['thread/inject_items', { threadId: 'thr_1', items: [developer] }]]);
  assert.deepEqual(taken.developer, developer);
  assert.deepEqual(taken.input.system, { stable: 'STABLE', volatile: QUOTED });

  const refusing = { request: async () => { throw new RpcError(-32601, 'unknown method'); } } as never;
  const refused = await withDeveloper(refusing, 'thr_1', input);
  assert.equal(refused.developer, undefined);
  assert.equal(refused.refused, -32601);
  assert.equal(refused.input.system.volatile, SYSTEM.volatile);
  assert.equal(refused.input.system.standing, NEWS);

  sent.length = 0;
  await withDeveloper(open, 'thr_1', turnInput({ system: { stable: 'STABLE', volatile: 'VOLATILE' } }).input);
  await withDeveloper(open, 'thr_1', turnInput({ system: { ...SYSTEM, live: { own: '', quoted: QUOTED } } }).input);
  assert.deepEqual(sent, [], 'nothing of ours: no request');
});

for (const when of ['during injection', 'during audio preparation', 'start refused', 'after start'] as const) {
  test(`codex: developer update, ${when} – resume only with a confirmed turn`, async (t) => {
    const stop = new AbortController();
    const writes: string[] = [];
    const { spawn } = fakeSpawn(({ child }) => {
      child.onLine = ({ method, params, id }) => {
        if (id === undefined) return;
        const reply = (result: unknown) => child.send({ id, result });
        if (method === 'initialize') return reply({ userAgent: 'workforce/0.165.0 (x)' });
        if (method === 'thread/start') return reply({ thread: { id: 'parent' } });
        if (method === 'thread/fork') return reply({ thread: { id: 'child', forkedFromId: 'parent' } });
        if (method === 'thread/inject_items') {
          writes.push(method);
          if (when === 'during injection') stop.abort(); // the answer arrives too late
          return reply({});
        }
        if (method === 'model/list') {
          stop.abort(); // the update was already accepted; audio checks precede turn/start
          return reply({ data: [] });
        }
        if (method === 'turn/start') {
          const threadId = params.threadId;
          if (threadId === 'child') {
            writes.push(method);
            if (when === 'start refused') return child.send({ id, error: { code: -32600, message: 'refused' } });
          }
          const turn = { id: 'turn_' + threadId, status: threadId === 'child' ? 'interrupted' : 'completed' };
          reply({ turn });
          return child.send({ method: 'turn/completed', params: { threadId, turn } });
        }
        reply({});
      };
    });
    const engine = new CodexEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ codex: '/bin/codex' }), cwd: '/work', version: '0.2.0', realpath: async (dir) => dir });
    t.after(() => engine.dispose());
    assert.equal((await engine.run(turnInput().input)).stop, 'done');
    const session = await engine.fork({ account: account(), runId: 'worker', agentId: 'ag_1', parentRef: 'parent', cwd: '/work', model: 'gpt-test' });
    const audio = when === 'during audio preparation' ? { model: 'gpt-test-audio-stop', input: [{ type: 'audio', path: '/unused.wav', name: 'unused.wav', mime: 'audio/wav' }] } : {};
    const result = await engine.run(turnInput({ session, system: SYSTEM, signal: stop.signal, ...audio }).input);
    assert.equal(result.stop, when === 'start refused' ? 'error' : 'interrupted');
    assert.deepEqual(writes, when.startsWith('during') ? ['thread/inject_items'] : ['thread/inject_items', 'turn/start']);
    assert.equal(await engine.managedResume(account(), 'parent'), true);
    assert.equal(await engine.managedResume(account(), session.ref), when === 'after start');
    if (when !== 'after start') {
      for (const system of [SYSTEM, { stable: 'STABLE', volatile: '' }]) {
        const retry = await engine.run(turnInput({ session, system }).input);
        assert.equal(retry.error?.details?.rebase, true, 'neither the same update nor a reversion resumes the orphaned item');
      }
    }
  });
}
