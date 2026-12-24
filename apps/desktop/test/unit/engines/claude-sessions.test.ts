// Claude Code engine sessions over a scripted `claude -p` stream: the system prompt is the stable part only; new and
// resumed sessions alike get the live context as a <live> block first in the user message; the context window comes from result.modelUsage; a session id Claude Code no
// longer knows ends the session (details.rebase); a session this process ran in another folder is
// renewed quietly before the CLI starts (details.folder – Claude Code keeps sessions per folder); summarized thinking once
// the CLI version is known to take the flag, its signatures on reasoning_end.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ClaudeEngine } from '../../../src/runtime/engines/claude/engine.ts';
import { nodeFiles, type FileOps } from '../../../src/runtime/engines/claude/files.ts';
import { takesThinkingDisplay } from '../../../src/runtime/engines/claude/lean.ts';
import type { EngineEvent } from '../../../src/runtime/engines/types.ts';
import { ClaudeStreamParser } from '../../../src/runtime/engines/claude/stream.ts';
import { fakeSpawn, fakeFinder, helpAnswered, testSupervisor, turnInput, account, withoutHelp } from './fakes.ts';

/** A scripted Claude Code process: answers the first user line with init + `result`. */
function claudeCli(result: (session: string) => Record<string, unknown>) {
  return fakeSpawn((call) => {
    if (helpAnswered(call)) return;
    const { args, child } = call;
    const at = args.indexOf('--resume') >= 0 ? args.indexOf('--resume') : args.indexOf('--session-id');
    const session = args[at + 1];
    child.onLine = (message) => {
      if (message?.type !== 'user') return;
      child.send({ type: 'system', subtype: 'init', session_id: session });
      child.send({ type: 'result', session_id: session, ...result(session) });
      setImmediate(() => child.exit(0));
    };
  });
}

function engine(spawn: ReturnType<typeof fakeSpawn>['spawn'], written: Map<string, string>) {
  const files: FileOps = {
    ...nodeFiles,
    writeFile: async (file, data) => { written.set(file, data); },
    readFile: async () => new Uint8Array(),
    rm: async () => {},
    mkdir: async () => {},
  };
  let n = 0;
  return new ClaudeEngine({ supervisor: testSupervisor(spawn), finder: fakeFinder({ claude: '/bin/claude' }), tempDir: '/tmp/wf', files, uuid: () => `00000000-0000-4000-8000-00000000000${++n}` });
}

const userLine = (child: { lines: unknown[] }) => child.lines.find((line: any) => line?.type === 'user') as any;

test('claude: volatile context in the prompt of a new session, as a block on resume; the window from modelUsage', async () => {
  const ok = () => ({
    subtype: 'success', is_error: false, result: 'Done.', usage: { input_tokens: 10, output_tokens: 2 },
    modelUsage: { 'claude-haiku-5-5': { contextWindow: 200_000 }, 'claude-opus-5-5-20261001': { contextWindow: 1_000_000 } },
  });
  const cli = claudeCli(ok);
  const written = new Map<string, string>();
  const e = engine(cli.spawn, written);

  const fresh = await e.run(turnInput({ model: 'claude-opus-5-5', account: account({ provider: 'claude' }) }).input);
  assert.equal(fresh.stop, 'done');
  assert.equal(fresh.contextWindow, 1_000_000, 'the dated variant of the turn model, not the helper model');
  assert.ok(withoutHelp(cli.calls)[0].args.includes('--session-id'));
  assert.ok([...written.values()].some((text) => text === 'STABLE'), 'the prompt file holds the stable part only');
  assert.deepEqual(userLine(withoutHelp(cli.calls)[0].child).message.content, [{ type: 'text', text: '<live>\nVOLATILE\n</live>' }, { type: 'text', text: 'hello' }]);

  const resumed = await e.run(turnInput({ model: 'claude-opus-5-5', session: fresh.session, system: { stable: 'STABLE', volatile: 'VOLATILE2' } }).input);
  assert.equal(resumed.stop, 'done');
  assert.deepEqual(resumed.session, fresh.session);
  const args = withoutHelp(cli.calls)[1].args;
  assert.equal(args[args.indexOf('--resume') + 1], fresh.session!.ref);
  const content = userLine(withoutHelp(cli.calls)[1].child).message.content;
  assert.deepEqual(content[0], { type: 'text', text: '<live>\nVOLATILE2\n</live>' });
  assert.deepEqual(content[1], { type: 'text', text: 'hello' });
  await e.dispose();

  const parser = new ClaudeStreamParser(() => {}, () => 0);
  parser.push({ type: 'result', subtype: 'success', modelUsage: { 'claude-sonnet-5-5[1m]': { contextWindow: 1_000_000 } } });
  assert.equal(parser.contextWindow('claude-sonnet-5-5'), 1_000_000);
  assert.equal(parser.contextWindow('claude-opus-5-5'), 1_000_000, 'the only model reported');
});

test('claude: a session id Claude Code no longer knows ends the session; other errors do not', async () => {
  let fail = false;
  const cli = claudeCli((session) => fail ? ({ subtype: 'error_during_execution', is_error: true, result: `No conversation found with session ID: ${session}` }) : ({ subtype: 'success', is_error: false, result: 'Done.' }));
  const e = engine(cli.spawn, new Map());
  const trusted = await e.run(turnInput({}).input);
  fail = true;
  const gone = await e.run(turnInput({ session: trusted.session }).input);
  assert.equal(gone.stop, 'error');
  assert.equal(gone.error?.code, 'conflict');
  assert.equal(gone.error?.details?.rebase, true);
  assert.equal(gone.session, undefined);

  // 16.12.2026 (claudeissues 34120): an item the API refuses on every resume poisons the session – renewed like a lost one
  for (const said of ['API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.41.content.1.image.source.base64.data: At least one of the image dimensions exceed max allowed size for many-image requests: 2000 pixels"}}',
    'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.7.content.2.image.source.base64: image exceeds 5 MB maximum: 6291456 bytes > 5242880 bytes"}}',
    'API Error: 400 {"type":"error","error":{"type":"invalid_request_error","message":"messages.3.content.0: Invalid `signature` in `thinking` block"}}']) {
    let poison = false;
    const poisoned = claudeCli(() => poison ? ({ subtype: 'success', is_error: true, result: said }) : ({ subtype: 'success', is_error: false, result: 'Done.' }));
    const e3 = engine(poisoned.spawn, new Map());
    const first = await e3.run(turnInput({}).input);
    poison = true;
    const ended = await e3.run(turnInput({ session: first.session }).input);
    assert.equal(ended.error?.details?.rebase, true, said);
    assert.equal(ended.session, undefined, 'the poisoned session is not kept');
    await e3.dispose();
  }

  // 16.12.2026 (round 16): Claude Code 2.1.348 sends nothing on a session begun under another sign-in – renewed, never failing every turn
  for (const said of ['This session belongs to another account, so nothing was sent. Send a message to choose which account to use.',
    "Nothing was sent: this session can't continue on your current sign-in. To continue it here, sign in again with the account or API key it began with. To keep your current sign-in, start a new session.",
    'Nothing was sent: the profile in use is now signed in to a different organization, workspace, or account from the one this session began on (--debug says which).']) {
    let moved = false;
    const other = claudeCli(() => moved ? ({ subtype: 'error_during_execution', is_error: true, result: said }) : ({ subtype: 'success', is_error: false, result: 'Done.' }));
    const e4 = engine(other.spawn, new Map());
    const first = await e4.run(turnInput({}).input);
    moved = true;
    const ended = await e4.run(turnInput({ session: first.session }).input);
    assert.deepEqual([ended.error?.code, ended.error?.details?.rebase, ended.session], ['conflict', true, undefined], said);
    await e4.dispose();
  }

  let failOther = false;
  const failing = claudeCli(() => failOther ? ({ subtype: 'error_during_execution', is_error: true, result: 'Something else went wrong' }) : ({ subtype: 'success', is_error: false, result: 'Done.' }));
  const e2 = engine(failing.spawn, new Map());
  const trustedOther = await e2.run(turnInput({}).input);
  failOther = true;
  const failed = await e2.run(turnInput({ session: trustedOther.session }).input);
  assert.equal(failed.stop, 'error');
  assert.equal(failed.error?.details?.rebase, undefined);
  await e.dispose();
  await e2.dispose();
});

test('claude: the live 2.1.303 answer to an unknown --resume (only `errors`, no init, exit 1) ends the session', async () => {
  // Recorded 23.10. from claude.exe 2.1.303: the only stdout line, then exit code 1.
  const cli = fakeSpawn((call) => {
    if (helpAnswered(call)) return;
    const { args, child } = call;
    const session = args[args.indexOf('--resume') + 1];
    child.onLine = (message) => {
      if (message?.type !== 'user') return;
      if (args.includes('--resume')) {
        child.send({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: [`No conversation found with session ID: ${session}`] });
        setImmediate(() => child.exit(1));
      } else {
        child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.', session_id: session });
        setImmediate(() => child.exit(0));
      }
    };
  });
  const e = engine(cli.spawn, new Map());
  const trusted = await e.run(turnInput({}).input);
  assert.equal(trusted.stop, 'done');
  const gone = await e.run(turnInput({ session: trusted.session }).input);
  assert.equal(withoutHelp(cli.calls).length, 2, 'the error fixture reached the CLI');
  assert.ok(withoutHelp(cli.calls)[1].args.includes('--resume'));
  assert.equal(gone.stop, 'error');
  assert.deepEqual([gone.error?.code, gone.error?.details?.rebase], ['conflict', true], 'renewed by the executor instead of failing every later turn');
  assert.equal(gone.session, undefined);
  await e.dispose();

  const parser = new ClaudeStreamParser(() => {}, () => 0);
  parser.push({ type: 'result', subtype: 'error_during_execution', is_error: true, errors: ['Usage limit reached · resets 3pm', 42] });
  assert.equal(parser.state.errorText, 'Usage limit reached · resets 3pm', 'only the strings of `errors`');
  assert.equal(parser.limited(), true, 'an error text in `errors` is read for limits too');
});

test('claude: a session this process ran in another folder is renewed quietly before the CLI starts; the same folder resumes', async () => {
  const cli = claudeCli(() => ({ subtype: 'success', is_error: false, result: 'Done.' }));
  const e = engine(cli.spawn, new Map());
  const first = await e.run(turnInput({ cwd: '/work' }).input);
  assert.equal(first.stop, 'done');
  const again = await e.run(turnInput({ cwd: '/work/', session: first.session }).input);
  assert.equal(again.stop, 'done', 'the same folder (another spelling) resumes');
  const moved = await e.run(turnInput({ cwd: '/work/.worktrees/site-1a2b3c/fix', session: first.session }).input);
  assert.equal(moved.stop, 'error');
  assert.deepEqual(moved.error?.details, { rebase: true, folder: true });
  assert.equal(withoutHelp(cli.calls).length, 2, 'no CLI start for the moved session');
  const unknown = await e.run(turnInput({ cwd: '/elsewhere', session: { ref: 'b6f1c2d4-0000-4000-8000-000000000000', generation: 2 } }).input);
  assert.equal(unknown.stop, 'error');
  assert.equal(unknown.error?.details?.rebase, true);
  assert.equal(withoutHelp(cli.calls).length, 2, 'legacy ref is refused before CLI start');
  await e.dispose();
});

test('claude thinking: agent turns ask for summarized thinking once the CLI version (system/init) is known to take the flag; signatures ride on reasoning_end', async () => {
  const cli = fakeSpawn((call) => {
    if (helpAnswered(call)) return;
    const { child } = call;
    child.onLine = (message) => {
      if (message?.type !== 'user') return;
      child.send({ type: 'system', subtype: 'init', session_id: '00000000-0000-4000-8000-000000000001', claude_code_version: '2.1.303' });
      child.send({ type: 'result', subtype: 'success', is_error: false, result: 'Done.' });
      setImmediate(() => child.exit(0));
    };
  });
  const e = engine(cli.spawn, new Map());
  const agent = () => turnInput({ account: account({ provider: 'claude' }), model: 'claude-opus-5-5' }).input;
  await e.run(agent());
  await e.run(agent());
  await e.run({ ...agent(), tools: [], mcp: undefined });
  const turns = withoutHelp(cli.calls);
  assert.equal(turns[0].args.includes('--thinking-display'), false, 'unknown version: no flag');
  assert.equal(turns[1].args[turns[1].args.indexOf('--thinking-display') + 1], 'summarized');
  assert.equal(turns[2].args.includes('--thinking-display'), false, 'a helper turn never asks');
  assert.equal(takesThinkingDisplay('2.1.302'), false);
  assert.equal(takesThinkingDisplay('2.2.0'), true);
  await e.dispose();

  const events: EngineEvent[] = [];
  const parser = new ClaudeStreamParser((event) => events.push(event), () => 0);
  parser.push({ type: 'stream_event', event: { type: 'message_start', message: { id: 'msg_1' } } });
  parser.push({ type: 'stream_event', event: { type: 'content_block_start', index: 0, content_block: { type: 'thinking', thinking: '', signature: '' } } });
  parser.push({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'thinking_delta', thinking: 'Plan A.' } } });
  parser.push({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'AB' } } });
  parser.push({ type: 'stream_event', event: { type: 'content_block_delta', index: 0, delta: { type: 'signature_delta', signature: 'CD' } } });
  parser.push({ type: 'stream_event', event: { type: 'content_block_stop', index: 0 } });
  assert.deepEqual(events, [{ type: 'reasoning', delta: 'Plan A.', id: 'msg_1:0' }, { type: 'reasoning_end', id: 'msg_1:0', signature: 'ABCD' }]);
});
