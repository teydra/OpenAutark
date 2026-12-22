// An agent's voice message (2.1.122): media.speak with send puts its speech into a chat as the agent's own line, its words the
// body and the file marked as meta.dictation, so the chat draws it exactly like a person's (ui/chat/message-rows.ts
// spokenFile). Runs the real tool on the media harness against a speech server on 127.0.0.1.
// Owns: these assertions only. Never: a real provider.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MediaRepo } from '../../../src/runtime/media/repo.ts';
import { answeredAlready } from '../../../src/runtime/agents/net-repeat.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { builtinTools } from '../../../src/runtime/tools/builtin/index.ts';
import { rankTools } from '../../../src/runtime/tools/builtin/tools-meta.ts';
import { VOICE_MESSAGE_CHARS } from '../../../src/runtime/tools/builtin/voice-message.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';
import { spokenFile } from '../../../src/ui/chat/message-rows.ts';
import { account, call, listen, MP3, textOf, tool, toolSetup } from './generate-fixture.ts';

/** `seconds` of 24 kHz mono 16-bit sound. */
function wav(seconds: number): Buffer {
  const head = Buffer.alloc(44);
  const size = 48_000 * seconds;
  head.write('RIFF', 0, 'ascii'); head.writeUInt32LE(36 + size, 4); head.write('WAVEfmt ', 8, 'ascii');
  head.writeUInt32LE(16, 16); head.writeUInt16LE(1, 20); head.writeUInt16LE(1, 22);
  head.writeUInt32LE(24_000, 24); head.writeUInt32LE(48_000, 28); head.writeUInt16LE(2, 32); head.writeUInt16LE(16, 34);
  head.write('data', 36, 'ascii'); head.writeUInt32LE(size, 40);
  return Buffer.concat([head, Buffer.alloc(size, 9)]);
}

type Sent = { ok: boolean; fileId?: string; sent?: { chatId: string; seq: number }; note?: string; ui?: string; held?: boolean; heldIn?: Array<{ chatId: string; newLines: string }> };

async function setup(options: { status?: number; paid?: boolean; bytes?: Buffer } = {}) {
  const speech = await listen(() => (options.status ? { status: options.status, type: 'application/json', body: '{"error":{"message":"no voice today"}}' } : { type: 'audio/wav', body: options.bytes ?? wav(2) }));
  const t = toolSetup([account('acc_1', options.paid ? 'api_key' : 'none', speech.base)]);
  const lines = (chatId = t.chat.id) => t.h.chats.messages(chatId).filter((message) => message.kind === 'text');
  const speak = async (args: Record<string, unknown>, ctx = t.ctx()) => {
    const { action, out } = await call('media.speak', args, ctx);
    return { action, out, text: textOf(out), data: (out.structured ?? {}) as Sent };
  };
  const done = () => { speech.server.closeAllConnections(); speech.server.close(); t.temp.cleanup(); };
  return { ...t, seen: speech.seen, lines, speak, done };
}

test('send: the speech is my line in the chat, drawn like a person\'s voice message, in my own voice and found by its words', async () => {
  const s = await setup();
  try {
    s.h.org.require('ag_ada').voice = { name: 'nova' };
    const { action, text, data } = await s.speak({ text: '  **Hallo Stanislaus**, alles fertig:\n- der [Bericht](https://example.com/a) liegt bereit.  ', send: true });
    assert.equal(data.ok, true, text);
    assert.match(action.summary, /^Send a voice message "/);
    const [line, ...more] = s.lines();
    assert.equal(more.length, 0, 'one line');
    assert.deepEqual(data.sent, { chatId: s.chat.id, seq: line!.seq });
    assert.doesNotMatch(text, /msg_/, 'I read my line by chat and number');
    assert.equal(data.ui, undefined, 'no block that would show it a second time');
    assert.deepEqual([line!.authorId, line!.authorKind, line!.silent], ['ag_ada', 'agent', false]);
    assert.match(line!.body, /^\*\*Hallo Stanislaus\*\*.*\n- der \[Bericht\]/, 'the words as I wrote them stand below');
    assert.equal(s.seen[0]!.input, 'Hallo Stanislaus, alles fertig: der Bericht liegt bereit.', 'spoken without markup or address');
    assert.equal(s.seen[0]!.voice, 'nova', 'my own voice');
    assert.equal(spokenFile(line!)?.fileId, data.fileId, 'the chat shows the voice player');
    assert.equal(new MediaRepo(s.h.db).get(data.fileId!)?.conversationId, s.chat.id);
    assert.ok(s.h.chats.search('Bericht bereit').some((hit) => hit.message.id === line!.id), 'found by what it says');
    assert.equal(answeredAlready(s.h.services as RuntimeServices, { runId: 'run_1', agentId: 'ag_ada', chatId: s.chat.id }), true, 'the chat counts as answered');
  } finally { s.done(); }
});

test('a length the library knows goes along with the line, so the player has it before the sound is there', async () => {
  const s = await setup();
  try {
    await s.speak({ text: 'Bin da.', send: true }); // brand new, and this provider names no length
    assert.equal(s.lines().at(-1)!.attachments[0]!.durationMs, 2000, 'measured before the line goes out');
    const first = await s.speak({ text: 'Noch da?' });
    await s.media.idle(); // measured
    await s.speak({ text: 'Noch da?', send: true }); // the same sound again
    const line = s.lines().at(-1)!;
    assert.deepEqual([line.attachments[0]!.fileId, line.attachments[0]!.durationMs], [first.data.fileId, 2000]);
  } finally { s.done(); }
});

test('to names another chat of mine or a task; a chat that is not mine gets nothing and nothing is made', async () => {
  const s = await setup();
  try {
    const away = s.h.chats.create({ title: 'Drive', agentIds: ['ag_ada'], createdBy: HUMAN_ID });
    const { data, text } = await s.speak({ text: 'Bin gleich da.', to: away.id });
    assert.equal(data.sent?.chatId, away.id, text);
    assert.equal(s.lines().length, 0);
    assert.equal(new MediaRepo(s.h.db).get(data.fileId!)?.conversationId, away.id, 'the sound belongs where it was said');
    const refused = await s.speak({ text: 'Hallo Bo', send: true, to: s.other.id });
    assert.equal(refused.out.isError, true);
    assert.match(refused.text, /^Nothing was sent\. I am no member of a chat/);
    const nowhere = await s.speak({ text: 'Hallo', send: true }, { ...s.ctx(), conversationId: undefined });
    assert.match(nowhere.text, /^Nothing was sent: this run has no chat of mine/);
    assert.equal(s.seen.length, 1, 'only the one that could go out was spoken');
  } finally { s.done(); }
});

test('lines others wrote since I last looked hold it before anything is made; force sends it', async () => {
  const s = await setup();
  try {
    s.h.chats.send({ conversationId: s.chat.id, authorId: HUMAN_ID, authorKind: 'human', body: 'Hat sich erledigt.', deliver: false });
    const held = await s.speak({ text: 'Ich habe es gefunden.', send: true });
    assert.deepEqual([held.data.ok, held.data.held, held.out.isError], [false, true, undefined]);
    assert.match(held.data.heldIn![0]!.newLines, /"Hat sich erledigt\."/);
    assert.deepEqual([s.seen.length, s.lines().length], [0, 1]);
    assert.equal((await s.speak({ text: 'Ich habe es gefunden.', send: true, force: true })).data.ok, true);
    assert.equal(s.lines().length, 2);
  } finally { s.done(); }
});

test('too long to listen to, or nothing to say: refused before it costs anything; as a plain file the long text is fine', async () => {
  const s = await setup();
  try {
    const long = 'Wort '.repeat(VOICE_MESSAGE_CHARS / 5 + 20).trim();
    const out = await s.speak({ text: long, send: true });
    assert.equal(out.out.isError, true);
    assert.match(out.text, /too long to listen to .* I say the gist and write the rest\./);
    assert.match((await s.speak({ text: '```js\nrun()\n```', send: true })).text, /no words to say/);
    assert.equal(s.seen.length, 0);
    assert.equal((await s.speak({ text: long })).data.ok, true);
    assert.equal(s.seen[0]!.input, long, 'a file is read as given');
    assert.equal(s.lines().length, 0);
  } finally { s.done(); }
});

test('no speech provider, or one that fails: nothing goes out and I am told to write it', async () => {
  const s = await setup({ status: 500 });
  try {
    const failed = await s.speak({ text: 'Hallo', send: true });
    assert.equal(failed.out.isError, true);
    assert.match(failed.text, /No voice message went out, so I write it instead\.$/);
    Object.assign(s.h.services, { catalog: { list: () => [], get: () => undefined }, settings: { get: () => ({ routing: { functions: {} }, voice: {}, profile: {} }) } });
    const none = await s.speak({ text: 'Hallo', send: true });
    assert.match(none.text, /^Speech generation is not set up: .* No voice message went out, so I write it instead\.$/);
    assert.doesNotMatch((await s.speak({ text: 'Hallo' })).text, /voice message/, 'a plain file says nothing of a message');
    assert.equal(s.lines().length, 0);
  } finally { s.done(); }
});

test('a post that fails after the speech was made: the sound is kept, booked once, and the result says it did not go out', async () => {
  const s = await setup({ paid: true, bytes: MP3 });
  try {
    s.h.chats.send = () => { throw new Error('the chat is closed'); };
    const { data, out } = await s.speak({ text: 'Hallo', send: true });
    assert.deepEqual([data.ok, data.sent, out.effect], [false, undefined, undefined]);
    assert.match(data.note!, /stored, but it failed to post .*the chat is closed.* I write it instead\./);
    assert.ok(new MediaRepo(s.h.db).get(data.fileId!));
    assert.equal(s.spends.length, 1);
  } finally { s.done(); }
});

test('media.speak says when a voice message suits, and tools.find brings it for the words an agent would use', () => {
  assert.match(tool('media.speak').description, /my voice message.*asked to hear me.*driving/);
  for (const query of ['voice message', 'send a voice message', 'Sprachnachricht senden']) assert.equal(rankTools(builtinTools(), query, 3)[0]?.name, 'media.speak', query);
});
