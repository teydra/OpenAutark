// LIVE (opt-in): a real Claude Code puts Autark's own live text into the request as a `system` message right behind the user
// message, and only what quotes others stands in the user message (engines/claude/live-hook.ts, content.ts). The unit tests
// script the CLI (test/unit/engines/live-system.test.ts); whether the real program still does it only the program can show.
// No login, no tokens, no money: the API is a stand-in on 127.0.0.1 that records each request, the login a made-up word, the
// config dir an empty folder of its own. Needs Claude Code 2.1.358 or newer on PATH.
//   WORKFORCE_LIVE=1 node --test test/live/claude-live-system.test.ts
// Owns: this check only. Never: a real account, the default config dir or the network beyond loopback.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { ExecutableFinder } from '../../src/runtime/accounts/executables.ts';
import { ownPieces } from '../../src/runtime/engines/claude/content.ts';
import { ClaudeEngine } from '../../src/runtime/engines/claude/engine.ts';
import { PIECE_CHARS } from '../../src/runtime/engines/claude/live-hook.ts';
import { contextText } from '../../src/runtime/engines/shared.ts';
import type { EngineTurnInput } from '../../src/runtime/engines/types.ts';
import { Supervisor } from '../../src/runtime/system/supervisor.ts';
import { account, turnInput } from '../unit/engines/fakes.ts';
import { sendJson, sendSse, serve, type Route } from '../unit/engines/http-fixture.ts';

const live = process.env.WORKFORCE_LIVE === '1';
const MODEL = 'claude-opus-5-6';
const STABLE = 'You are Jonas, an AI colleague at Nordlicht.';
/** What the program writes before each piece. The Context page finds the live block behind it (src/shared/text/context-text.ts). */
const LABEL = 'UserPromptSubmit hook additional context: ';

interface Message { role: string; content: string | Array<{ type: string; text?: string }> }

const texts = ({ content }: Message): string[] => (typeof content === 'string' ? [content] : content.map((block) => block.text ?? ''));
const text = (message: Message): string => texts(message).join('\n');
/** A message without the cache marks, which move from request to request. */
const bare = (message: Message) => ({ role: message.role, texts: texts(message) });

/** Anthropic's API as far as one short answer needs it. */
const api: Route = (req, res, index) => {
  if (req.method !== 'POST' || !req.path.startsWith('/v1/messages')) return sendJson(res, 404, {});
  if (req.path.includes('count_tokens')) return sendJson(res, 200, { input_tokens: 1000 });
  const usage = { input_tokens: 1000, cache_creation_input_tokens: 0, cache_read_input_tokens: 0, output_tokens: 5 };
  const message = { id: `msg_${index}`, type: 'message', role: 'assistant', model: req.body.model, content: [] as unknown[], stop_reason: null as string | null, stop_sequence: null, usage };
  if (!req.body.stream) return sendJson(res, 200, { ...message, content: [{ type: 'text', text: 'Done.' }], stop_reason: 'end_turn' });
  sendSse(res, [
    { type: 'message_start', message },
    { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Done.' } },
    { type: 'content_block_stop', index: 0 },
    { type: 'message_delta', delta: { stop_reason: 'end_turn', stop_sequence: null }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ]);
};

test('a real Claude Code gets Autark\'s own live text as a system message, what quotes others as the user\'s (opt-in)', { skip: live ? false : 'set WORKFORCE_LIVE=1', timeout: 300_000 }, async (t) => {
  const finder = new ExecutableFinder();
  assert.ok(await finder.find('claude'), 'Claude Code is installed');
  const temp = await mkdtemp(path.join(tmpdir(), 'wf-live-system-'));
  const [home, cwd, tempDir] = ['home', 'work', 'temp'].map((name) => path.join(temp, name)) as [string, string, string];
  for (const dir of [home, cwd, tempDir]) await mkdir(dir);
  const server = await serve(api);
  const supervisor = new Supervisor({});
  t.after(async () => {
    await supervisor.killAll();
    await server.close();
    await rm(temp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
  });
  const clean = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(CLAUDE|ANTHROPIC|OTEL)/i.test(name)));
  const engine = new ClaudeEngine({
    supervisor, finder, tempDir,
    env: { ...clean, ANTHROPIC_BASE_URL: server.url, CLAUDE_CODE_OAUTH_TOKEN: 'made-up', CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC: '1' },
  });

  /** One turn; what the program sent for it (its side requests, a title for one, carry another system prompt). */
  const turn = async (ask: string, system: Omit<EngineTurnInput['system'], 'stable'>, session?: EngineTurnInput['session']) => {
    const from = server.requests.length;
    const { input } = turnInput({
      account: account({ id: 'live_system', provider: 'claude', label: 'Claude', home }), model: MODEL, cwd, session,
      system: { stable: STABLE, ...system }, input: [{ type: 'text', text: ask }],
    });
    const result = await engine.run(input);
    assert.equal(result.stop, 'done', `${ask}: ${JSON.stringify(result.error)}`);
    const sent = server.requests.slice(from).filter((one) => one.path.startsWith('/v1/messages') && !one.path.includes('count_tokens')
      && JSON.stringify(one.body.system ?? '').includes(STABLE)).map((one) => one.body.messages as Message[]);
    assert.equal(sent.length, 1, `${ask}: one request to the model`);
    const messages = sent[0]!;
    const at = messages.findLastIndex((message) => message.role === 'user' && texts(message).includes(ask));
    assert.ok(at >= 0, `${ask}: the user message holds the words as they are`);
    return { result, messages, at };
  };
  const parts = (own: string, quoted: string, standing?: string) => ({ volatile: `${own}\n\n${quoted}`, live: { own, quoted }, ...(standing ? { standing } : {}) });

  /** `system` behind the user message with every piece whole and in order; the quoting part in the user message; Autark's own words in none. */
  const apart = ({ result, messages, at }: Awaited<ReturnType<typeof turn>>, system: ReturnType<typeof parts>, mark: string) => {
    assert.equal(result.liveMissed, undefined, 'the program asked for every piece');
    assert.equal(texts(messages[at]!)[0], contextText(system.live.quoted), 'what quotes others comes first in the user message');
    const behind = messages.slice(at + 1);
    assert.ok(behind.length > 0 && behind.every((message) => message.role === 'system'), `behind the user message: ${behind.map((message) => message.role).join(', ') || 'nothing'}`);
    const said = behind.map(text).join('\n');
    let from = 0;
    for (const [i, piece] of ownPieces({ stable: STABLE, ...system }).entries()) {
      const found = said.indexOf(`${LABEL}${piece}`, from);
      assert.ok(found >= 0, `piece ${i} stands there whole behind the program's own words, after the one before it`);
      assert.ok(!found || said.startsWith('\n\n', found - 2), `a blank line before piece ${i}`);
      from = found + LABEL.length + piece.length;
    }
    for (const message of messages) if (message.role !== 'system') assert.ok(!text(message).includes(mark), `Autark's own words in a ${message.role} message`);
  };

  // The program names its version in its first turn; until then everything goes in the user message, as with an older one.
  const before = parts('# Where I am\nOWN-1: at the desk.', '## My chats\nQUOTED-1 "Hello"');
  const first = await turn('ASK-1', before);
  assert.equal(texts(first.messages[first.at]!)[0], contextText(before.volatile), 'the whole block, first in the user message');
  t.diagnostic(`Claude Code answered; ${first.messages.length} message(s) in its first request`);

  const resumed = parts('Now: Sat 26 Dec 2026, 10:00. OWN-2', '## My chats\nQUOTED-2 "And now?"', 'My standing text changed since this session began. OWN-2');
  apart(await turn('ASK-2', resumed, first.result.session), resumed, 'OWN-2');

  const rows = Array.from({ length: 700 }, (_, i) => `OWN-3 line ${i}: a long table of what Autark knows.`).join('\n');
  assert.ok(rows.length > 3 * PIECE_CHARS, 'more than one callback takes');
  const table = '# Models\nmodel | overall\nBig 1 | 60\nSmall 1 | 30';
  const long = parts(`${rows}\n\n${table}`, '## My chats\nQUOTED-3 "A new session"');
  const fresh = await turn('ASK-3', long);
  apart(fresh, long, 'OWN-3');

  // The next turn repeats what the session holds word for word, the system message too: else the prompt cache would start over each turn.
  const after = parts('# My skills\n- reports – "OWN-4: monthly reports"\n\nNow: Sat 26 Dec 2026, 10:05. OWN-4', '## My chats\nQUOTED-4 "Go on"');
  const next = await turn('ASK-4', after, fresh.result.session);
  apart(next, after, 'OWN-4');
  assert.deepEqual(next.messages.slice(0, fresh.messages.length).map(bare), fresh.messages.map(bare));
});
