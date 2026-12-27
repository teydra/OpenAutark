// Autark's own live text reaches the model as the system's words, never as a person's (owner, 25.12.2026): Claude Code takes
// it from the host's UserPromptSubmit hook as a system message behind the user message (engines/claude/live-hook.ts), Codex as a
// developer message in the thread (engines/codex/engine.ts withDeveloper), the OpenAI API as a developer item. What quotes others
// stays in the input. An engine or a version that takes neither gets everything in the input, as before. That a real Claude Code
// still puts the hook's text there as `system`: test/live/claude-live-system.test.ts.
// Owns: these assertions only. Never: real engines, timers or the network beyond loopback.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LiveHook, livePieces, PIECE_CHARS } from '../../../src/runtime/engines/claude/live-hook.ts';
import { ownPieces, userContent } from '../../../src/runtime/engines/claude/content.ts';
import { CliFlags, takesLiveHook } from '../../../src/runtime/engines/claude/lean.ts';
import { hooksInit } from '../../../src/runtime/engines/claude/turn-hooks.ts';
import { CodexEngine, withDeveloper } from '../../../src/runtime/engines/codex/engine.ts';
import { RpcError } from '../../../src/runtime/engines/codex/rpc.ts';
import { OpenAiEngine } from '../../../src/runtime/engines/http/openai.ts';
import { engineInput, overlay, wholeText } from '../../../src/shared/text/context-text.ts';
import { claudeAccount, claudeSetup } from './claude-fixture.ts';
import { sendSse, serve } from './http-fixture.ts';
import { account, fakeFinder, fakeSpawn, testSupervisor, turnInput } from './fakes.ts';

const OWN = '# Where I am\nOn the PC desk.\n\nNow: Sat 26 Dec 2026, 10:00.';
const QUOTED = '## My chats\n1.1.2 · Desk · newest Alex: "Hello"';
const NEWS = 'My standing text changed since this session began.';
const SYSTEM = { stable: 'STABLE', volatile: `${OWN}\n\n${QUOTED}`, live: { own: OWN, quoted: QUOTED } };
const live = (text: string) => `<live>\n${text}\n</live>`;
const NEW_CLI = '2.1.358';
const texts = (content: any[]): string[] => content.map((part) => part.text);

// ------------------------------------------------------------------ Claude Code: the pieces

test('livePieces: whole sections, as many as one callback takes; one too long by itself is cut after a line and never inside a character', () => {
  assert.deepEqual(livePieces(''), []);
  assert.deepEqual(livePieces('short'), ['short']);
  const where = `# Where I am\n${'On the PC desk.\n'.repeat(200)}Folders here.`;
  const models = `# Models\nmodel | overall\n${Array.from({ length: 300 }, (_, i) => `Model ${i} | ${i}`).join('\n')}\nSources.`;
  const now = 'Now: Sat 26 Dec 2026, 10:00.';
  assert.ok(where.length + models.length < PIECE_CHARS && where.length * 2 + models.length > PIECE_CHARS);
  assert.deepEqual(livePieces([where, where, models, now].join('\n\n')), [[where, where].join('\n\n'), [models, now].join('\n\n')], 'the table keeps its heading and its columns\' names');
  assert.deepEqual(livePieces('one\n\ntwo', 6), ['one', 'two']);
  assert.deepEqual(livePieces('one\n\ntwo', 8), ['one\n\ntwo'], 'what fits stays together');

  const lines = Array.from({ length: 900 }, (_, i) => `Line ${i} of a long live text.`).join('\n');
  const pieces = livePieces(lines);
  assert.ok(pieces.length > 1);
  assert.equal(pieces.join('\n'), lines, 'cut after a line, nothing lost');
  for (const piece of pieces) assert.ok(piece.length <= PIECE_CHARS);
  const wide = `${'a'.repeat(9)}😀${'b'.repeat(12)}`;
  const cut = livePieces(wide, 10);
  assert.equal(cut.join(''), wide);
  assert.equal(cut[0], 'a'.repeat(9), 'the emoji stays whole');
});

const callback = (id: string, request = 'cb') => ({ type: 'control_request', request_id: request, request: { subtype: 'hook_callback', callback_id: id, input: {} } });
const contextOf = (line: string | undefined): string | undefined => JSON.parse(line!).response.response.hookSpecificOutput?.additionalContext;

test('LiveHook: one callback per piece in order, each given once; what is not its own it leaves alone', () => {
  const hook = new LiveHook(['x', 'y']);
  const [entry] = hook.matchers();
  assert.equal(hook.matchers().length, 1);
  assert.equal(entry!.hookCallbackIds.length, 2);
  assert.equal(hook.whole, false);
  assert.deepEqual(hook.answers, []);
  const [first, second] = entry!.hookCallbackIds.map((id) => contextOf(hook.answer(callback(id))));
  assert.deepEqual([first, second], ['x', 'y']);
  assert.equal(hook.whole, true);
  assert.deepEqual(hook.answers, ['x', 'y']);
  assert.deepEqual(JSON.parse(hook.answer(callback(entry!.hookCallbackIds[0]!))!).response.response, {}, 'a line steered into the turn asks again: nothing twice');
  assert.equal(hook.answer(callback('chat_end')), undefined);
  assert.equal(hook.answer({ type: 'assistant' }), undefined);
  assert.deepEqual(JSON.parse(hook.answer(callback('live_9'))!).response.response, {}, 'an id nobody gave out still gets its answer');
});

test('hooksInit: the live text and the end of a sent message share the one initialize line; neither, no line', () => {
  const both = JSON.parse(hooksInit(true, new LiveHook([OWN]))!).request;
  assert.equal(both.subtype, 'initialize');
  assert.deepEqual(Object.keys(both.hooks).sort(), ['PostToolUse', 'UserPromptSubmit']);
  assert.deepEqual(Object.keys(JSON.parse(hooksInit(false, new LiveHook([OWN]))!).request.hooks), ['UserPromptSubmit']);
  assert.equal(hooksInit(false, undefined), undefined);
});

test('ownPieces and userContent: the system message holds only Autark\'s words, the user message what quotes others; together nothing twice or missing', async () => {
  const files = { readFile: async () => Buffer.from('') } as never;
  const input = turnInput({ system: { ...SYSTEM, standing: NEWS } }).input;
  assert.deepEqual(ownPieces(input.system), [NEWS, live(OWN)]);
  assert.deepEqual(texts(await userContent(files, input, true)), [live(QUOTED), 'hello']);
  assert.deepEqual(texts(await userContent(files, input)), [`<system-reminder>\n${NEWS}\n</system-reminder>`, live(SYSTEM.volatile), 'hello'], 'the way every CLI takes it');
  assert.deepEqual(ownPieces({ stable: 'S', volatile: 'V' }), [], 'a helper turn has no parts');
  assert.deepEqual(ownPieces({ ...SYSTEM, live: { own: '', quoted: QUOTED } }), [], 'nothing of ours changed');
  const section = 'A fact.\n'.repeat(1000).trimEnd();
  const pieces = ownPieces({ ...SYSTEM, live: { own: `${section}\n\n${section}`, quoted: '' } });
  assert.deepEqual(pieces, [live(section), live(section)], 'each piece is a live block of its own');
  const full = ownPieces({ ...SYSTEM, live: { own: 'x'.repeat(PIECE_CHARS), quoted: '' } });
  assert.deepEqual(full.map((piece) => piece.length <= PIECE_CHARS), [true, true], 'its tags count too');
});

test('which Claude Code gets it: from 2.1.358 on, once a turn named the version, until that version leaves it out', () => {
  assert.equal(takesLiveHook(undefined), false);
  assert.equal(takesLiveHook('2.1.357'), false);
  assert.equal(takesLiveHook(NEW_CLI), true);
  const flags = CliFlags.of({ path: '/bin/claude', command: '/bin/claude', prefixArgs: [] } as never, undefined);
  assert.equal(flags.live(), false, 'no version named yet');
  flags.seen(NEW_CLI, true, async () => '');
  assert.equal(flags.live(), true);
  flags.missedLive(NEW_CLI);
  assert.equal(flags.live(), false);
  flags.seen('2.1.359', true, async () => '');
  assert.equal(flags.live(), true, 'the next version is asked again');
});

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

test('claude: an upgrade is detected even on a turn with no own delta; an unchanged turn never claims a new fallback', async () => {
  const h = cli('2.1.352');
  const first = await h.engine.run(turnInput({ account: claudeAccount(), system: SYSTEM }).input);
  assert.equal(first.liveFallback, true);
  assert.equal(h.engine.canPromoteLive(), false);
  assert.ok(first.session);
  const quoted = { stable: 'STABLE', volatile: QUOTED, live: { own: '', quoted: QUOTED } };
  const again = async (runId: string, system: typeof SYSTEM) => {
    const result = await h.engine.run(turnInput({ account: claudeAccount(), runId, session: first.session, system }).input);
    assert.equal(result.stop, 'done');
    assert.deepEqual(result.session, first.session);
    assert.equal(result.liveMissed, undefined);
    assert.equal(result.liveFallback, undefined);
  };
  await again('old', quoted);
  assert.equal(h.engine.canPromoteLive(), false);
  await h.upgrade(NEW_CLI);
  await again('discover', quoted);
  assert.equal(h.engine.canPromoteLive(), true);
  await again('promote', SYSTEM);
  await again('unchanged', quoted);
  assert.deepEqual(h.got, [[], [], [], [live(OWN)], []]);
  assert.deepEqual(h.userTexts(3), [live(QUOTED), 'hello']);
});

test('claude: a text longer than one callback takes arrives whole, in order', async () => {
  const h = cli(NEW_CLI);
  const own = Array.from({ length: 700 }, (_, i) => `Fact ${i} about this place.`).join('\n');
  const first = await h.engine.run(turnInput({ account: claudeAccount() }).input);
  await h.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: first.session, system: { stable: 'STABLE', volatile: own, live: { own, quoted: '' } } }).input);
  assert.ok(h.got[1]!.length > 1);
  const inside = h.got[1]!.map((piece) => /^<live>\n([\s\S]+)\n<\/live>$/.exec(piece)?.[1]);
  assert.equal(inside.join('\n'), own);
  assert.deepEqual(h.userTexts(1), ['hello']);
});

test('claude: an older version, and a turn without parts, keep the one block in the user message', async () => {
  const old = cli('2.1.352');
  const first = await old.engine.run(turnInput({ account: claudeAccount(), system: SYSTEM }).input);
  await old.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: first.session, system: SYSTEM }).input);
  assert.equal(old.asked(1), false);
  assert.deepEqual(old.userTexts(1), [live(SYSTEM.volatile), 'hello']);
  const plain = cli(NEW_CLI);
  const start = await plain.engine.run(turnInput({ account: claudeAccount() }).input);
  await plain.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: start.session, system: { stable: 'STABLE', volatile: 'VOLATILE' } }).input);
  assert.equal(plain.asked(1), false);
  assert.deepEqual(plain.userTexts(1), [live('VOLATILE'), 'hello']);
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

test('claude: a partial hook records only the piece the CLI asked for', async () => {
  const h = cli(NEW_CLI, 'last');
  const first = await h.engine.run(turnInput({ account: claudeAccount() }).input);
  const records: unknown[] = [];
  const result = await h.engine.run(turnInput({ account: claudeAccount(), runId: 'run_2', session: first.session, system: { ...SYSTEM, standing: NEWS }, onRequest: (_: string, body: unknown) => records.push(body) }).input);
  assert.equal(result.liveMissed, true);
  assert.deepEqual(h.got[1], [live(OWN)]);
  assert.deepEqual(engineInput(records[0])?.input, [live(QUOTED), 'hello', { type: 'UserPromptSubmit', text: live(OWN) }]);
  assert.ok(!JSON.stringify(records).includes(NEWS));
});

test('claude: a successful result without message_start still detects a missed hook and disables it for that version', async () => {
  const h = cli(NEW_CLI, false, false);
  const first = await h.engine.run(turnInput({ account: claudeAccount() }).input);
  const records: unknown[] = [];
  const again = (runId: string) => h.engine.run(turnInput({ account: claudeAccount(), runId, session: first.session, system: SYSTEM, onRequest: (_: string, body: unknown) => records.push(body) }).input);
  const result = await again('run_2');
  assert.equal(records.length, 1);
  assert.deepEqual(engineInput(records[0])?.input, [live(QUOTED), 'hello'], 'a result without a stream still records the input, not unasked hook pieces');
  assert.equal(result.stop, 'done');
  assert.equal(h.asked(1), true);
  assert.equal(result.liveMissed, true);
  await again('run_3');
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

test('openai: Autark\'s own part is a developer item before the user item', async (t) => {
  let body: any;
  const server = await serve((req, res) => { body = req.body; sendSse(res, [{ type: 'response.completed', response: { id: 'r', output: [], usage: { input_tokens: 1, output_tokens: 1 } } }]); });
  t.after(() => server.close());
  const engine = new OpenAiEngine({ apiKey: async () => 'sk-test' });
  const result = await engine.run(turnInput({ account: account({ provider: 'openai', auth: 'api', baseUrl: `${server.url}/v1` }), model: 'gpt-6.3-astra', system: SYSTEM }).input);
  assert.equal(result.stop, 'done');
  assert.deepEqual(body.input.map((item: any) => [item.role, texts(item.content)]), [['developer', ['STABLE']], ['developer', [live(OWN)]], ['user', [live(QUOTED), 'hello']]]);
});
