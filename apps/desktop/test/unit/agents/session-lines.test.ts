// 19.12.2026 (review of PR 836): which of the person's open lines a session was given. The chat's read cursor moves on
// whichever engine read a line, so a session an agent comes back to may never have had it: it gets the open lines it misses,
// and only those, once. Each case is a way a line gets into a session, or does not; it runs the real turn path
// (once-fixture.ts) and reads what the model was really shown.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDOVER, KINDS, rig, type Kind } from './once-fixture.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { VOLATILE_SENT_NS } from '../../../src/runtime/agents/volatile-delta.ts';
import { PROJECTION } from '../../../src/runtime/context/projection.ts';

const LOGO = 'Use the blue logo in the outro.';
const GREEN = 'Use the green logo in the outro.';
const SHORT = 'Keep the video under a minute.';
const MUSIC = 'Take the calm music, not the drums.';
const TITLE = 'Call it Harbour at Dawn.';
const CAPTIONS = 'Make the captions larger.';
const LOGO_DONE = 'The blue logo stands in the outro now.';
const SHORT_DONE = 'It runs 54 seconds.';
const MUSIC_DONE = 'The calm track is in.';
const TITLE_DONE = 'The title is set.';

/** The engines that keep a session (the HTTP ones get the whole conversation each turn). */
const SESSIONS = ['claude', 'codex'] as const satisfies readonly Kind[];
type Rig = ReturnType<typeof rig>;

/** The model is back in the session it answered LOGO in: its own words stand there as it said them, and no look back (each
 *  case starts that session with nothing before, so a new one would open with the history header). */
const resumed = (h: Rig) => assert.ok(h.held().some((turn) => turn.text === `<chat to="${h.chat.id}">${LOGO_DONE}</chat>`)
  && !h.held().some((turn) => turn.text.includes(PROJECTION.history)), 'the old session, resumed');

/** LOGO on `home`, then SHORT on `away`, then back. */
async function away(home: Kind, other: Kind): Promise<Rig> {
  const h = rig(home);
  h.say(LOGO);
  await h.turn(LOGO_DONE);
  h.use(other);
  h.say(SHORT);
  await h.turn(SHORT_DONE);
  h.anywhere([LOGO, SHORT]);
  h.use(home);
  return h;
}

const BACK: Array<[Kind, Kind]> = [['claude', 'codex'], ['codex', 'claude'], ['claude', 'anthropic'], ['codex', 'openai'], ['plain', 'claude']];
for (const [home, other] of BACK) {
  test(`${home}, then ${other}, then ${home} again: the old session gets the line it missed, once`, async () => {
    const h = await away(home, other);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    resumed(h);
    h.anywhere([LOGO, SHORT, MUSIC]);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    h.anywhere([LOGO, SHORT, MUSIC, TITLE]);
    h.use(other);
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    h.anywhere([LOGO, SHORT, MUSIC, TITLE, CAPTIONS]);
  });
}

test('an HTTP engine, then one with a session, then back: each line once, every turn', async () => {
  const h = await away('anthropic', 'claude');
  h.say(MUSIC);
  await h.turn(MUSIC_DONE);
  h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: SHORT }, { body: SHORT_DONE, own: true }, { body: MUSIC }]);
});

for (const kind of SESSIONS) {
  const other = kind === 'claude' ? 'codex' : 'claude';

  test(`${kind}: what it missed in another chat comes too; a line finished meanwhile does not`, async () => {
    const h = rig(kind);
    const music = h.chats.create({ title: 'Music', agentIds: [h.agentId], createdBy: 'human' }).id;
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.use(other);
    h.say(MUSIC, music);
    await h.turn(MUSIC_DONE, { chatId: music });
    const done = h.say(SHORT);
    await h.turn(SHORT_DONE, { during: () => h.compact({ handover: HANDOVER, done: [done.id] }) });
    h.use(kind);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    h.anywhere([LOGO, TITLE]);
    h.anywhere([MUSIC], music);
    assert.equal(h.count(SHORT), 0, 'finished: no longer an open line');
  });

  test(`${kind}: a line edited while another engine ran comes in its new words`, async () => {
    const h = rig(kind);
    const line = h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.use(other);
    h.chats.edit(line.id, GREEN, 'human');
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    h.use(kind);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    resumed(h);
    h.anywhere([GREEN, SHORT, MUSIC]);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    h.anywhere([GREEN, SHORT, MUSIC, TITLE]);
  });

  test(`${kind}: an edit the session was told of does not bring the line again, unless the notice cut it`, async () => {
    const h = rig(kind);
    const line = h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.chats.edit(line.id, GREEN, 'human');
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    assert.equal(h.count(GREEN), 1, 'the notice said it');
    const end = 'and end on the lighthouse.';
    h.chats.edit(line.id, `Use the green logo. ${'It stays on for the whole outro. '.repeat(25)}${end}`, 'human');
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    assert.equal(h.count(end), 1, 'whole, once');
  });

  test(`${kind}: the engine compacts in a later turn: every open line comes once again`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.say(SHORT);
    await h.turn(SHORT_DONE, { compacts: true });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    assert.equal(h.count('Summary of the conversation so far.'), 1, 'the compacted session goes on');
    h.anywhere([LOGO, SHORT, MUSIC]);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    h.anywhere([LOGO, SHORT, MUSIC, TITLE]);
  });

  test(`${kind}: the engine compacts and the app ends before the turn does: the lines still come again`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    // Which sections the session may still hold stays known, so one that is gone meanwhile can be taken back; none counts as given.
    const given = () => new KvRepo(h.services.db).list<{ sections: Record<string, { hash: string }>; orders?: string[] }>(VOLATILE_SENT_NS)
      .map(({ value }) => ({ orders: value.orders, hashes: [...new Set(Object.values(value.sections).map(({ hash }) => hash))] }));
    let after: unknown;
    h.say(SHORT);
    await h.turn(SHORT_DONE, { compacts: true, told: () => { after = given(); } });
    assert.deepEqual(after, [{ orders: undefined, hashes: [''] }], 'forgotten as soon as the engine says so, not only when the turn ends');
  });

  test(`${kind}: a turn stopped while the model worked: what it was given is not given again`, async () => {
    const h = await away(kind, other);
    h.say(MUSIC);
    await h.turn('', { stopped: 'late' });
    h.anywhere([LOGO, SHORT, MUSIC]);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    resumed(h);
    h.anywhere([LOGO, SHORT, TITLE]);
    assert.ok(h.count(MUSIC) >= 1, 'unread: the stopped turn did not answer it, so it comes as new');
  });

  test(`${kind}: after a lost session, a first turn stopped while the model worked`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.lose();
    h.say(SHORT);
    await h.turn('', { stopped: 'late' });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.anywhere([LOGO, MUSIC]);
    assert.ok(h.count(SHORT) >= 1);
  });

  test(`${kind}: a line the new lines had no room for comes with the next turn`, async () => {
    const h = rig(kind);
    const lines = Array.from({ length: 10 }, (_, n) => `Scene ${n} shows the pier.`);
    for (const line of lines) h.say(`${line} ${'Slowly, with the gulls. '.repeat(240)}`);
    await h.turn(LOGO_DONE);
    const cut = lines.filter((line) => h.count(line) === 0);
    assert.ok(cut.length >= 1 && cut.length <= 3, `cut for space: ${cut.length}`);
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    h.anywhere([...lines, SHORT]);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.anywhere([...lines, SHORT, MUSIC]);
  });

  test(`${kind}: lines folded in from another chat, and lines read with chat.read, do not come again`, async () => {
    const h = rig(kind);
    const other = h.chats.create({ title: 'Music', agentIds: [h.agentId], createdBy: 'human' }).id;
    h.say(LOGO);
    await h.turn(LOGO_DONE, { during: async () => { h.say(MUSIC, other); await h.fold(other); } });
    h.say(TITLE);
    await h.turn(TITLE_DONE, { during: async () => { h.say(SHORT); await h.read(); } });
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    h.anywhere([MUSIC], other);
    h.anywhere([SHORT, CAPTIONS]);
  });

  test(`${kind}: a line chat.read showed cut at BODY_CAP comes once more, whole, and then no more`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    const end = 'and end on the lighthouse.';
    h.say(TITLE);
    await h.turn(TITLE_DONE, { during: async () => { h.say(`Open with the pier. ${'Then the boats leave one by one. '.repeat(200)}${end}`); await h.read(); } });
    assert.equal(h.count(end), 0, 'the page showed it cut');
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    assert.equal(h.count(end), 1, 'whole in the next block');
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    assert.equal(h.count(end), 1);
  });

  test(`${kind}: a line read whole with chat.read seq stands once – the next block does not bring it again`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    const end = 'and end on the lighthouse.';
    h.say(TITLE);
    await h.turn(TITLE_DONE, { during: async () => {
      const long = h.say(`Open with the pier. ${'Then the boats leave one by one. '.repeat(200)}${end}`);
      await h.read(); // the page shows it cut
      await h.readWhole(long.seq); // then the agent reads it whole
    } });
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    assert.equal(h.count(end), 1, 'once: as chat.read gave it whole, not again in the block');
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    assert.equal(h.count(end), 1);
  });

  test(`${kind}: lines shown only by their first words stay marked, and the block promises no more than context.restore`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.use(other);
    const ends = Array.from({ length: 6 }, (_, n) => `and scene ${n} ends on the lighthouse.`);
    const said: string[] = [];
    for (const end of ends) {
      said.push(h.say(`Open with the pier. ${'Then the boats leave one by one. '.repeat(150)}${end}`).id); // ~5,000 chars each: six pass ORDERS_CHARS
      await h.turn('Noted.');
    }
    h.use(kind);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    const first = ends.map(h.count);
    assert.ok(first.includes(0) && first.some((n) => n > 0), `some whole, some only by id: ${first}`);
    const shown = h.held().map((turn) => turn.text).join('\n');
    assert.match(shown, /Only their first words, for space \(context\.restore with the chat and number reads one whole\):/);
    assert.doesNotMatch(shown, /msg_[0-9a-z]{10,}/, 'each line by its chat and number, never the store id');
    assert.doesNotMatch(shown, /brings the rest back whole/, 'taking lines out brings nothing back in this session');
    h.say(CAPTIONS);
    await h.turn('They are larger now.', { during: () => h.compact({ done: said.filter((_, n) => first[n] > 0) }) });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    assert.deepEqual(ends.map(h.count), first, 'the session holds them as given: no 24,000 characters more each turn');
  });

  test(`${kind}: a session from before this change, marked without ids, gets the open lines once more and then no more`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    const kv = new KvRepo(h.services.db);
    const [row] = kv.list<{ ref: string; sections: object }>(VOLATILE_SENT_NS);
    kv.set(VOLATILE_SENT_NS, row.key, { ref: row.value.ref, sections: { ...row.value.sections, orders: { hash: '', title: 'orders' } } }, h.clock.now());
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    assert.equal(h.count(LOGO), 2, 'nothing says which lines it holds: more, never less');
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    assert.equal(h.count(LOGO), 2);
    h.anywhere([SHORT, MUSIC]);
    assert.doesNotMatch(h.held().map((turn) => turn.text).join('\n'), /No longer current: [^\n]*orders/);
  });

  test(`${kind}: open lines that could not be read are not counted as given`, async () => {
    const h = rig(kind);
    const end = 'and end on the lighthouse.';
    h.say(`Open with the pier. ${'Then the boats leave one by one. '.repeat(60)}${end}`);
    await h.turn(LOGO_DONE);
    h.lose();
    h.say(SHORT);
    await unreadable(h, () => h.turn(SHORT_DONE));
    assert.equal(h.count(end), 0, 'the look back shows it shortened');
    h.say(MUSIC);
    await unreadable(h, () => h.turn(MUSIC_DONE));
    assert.equal(h.count(end), 0);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    assert.equal(h.count(end), 1, 'whole as soon as it can be read');
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    assert.equal(h.count(end), 1);
    h.anywhere([CAPTIONS]);
  });
}

/** `run` while the list of the person's open lines cannot be read. */
async function unreadable(h: Rig, run: () => Promise<void>): Promise<void> {
  const { db } = h.services;
  const all = db.all;
  db.all = ((sql: string, ...rest: []) => {
    if (sql.includes('ORDER BY x.created_at DESC, x.conversation_id')) throw new Error('database disk image is malformed');
    return all.call(db, sql, ...rest);
  }) as typeof db.all;
  try { await run(); } finally { db.all = all; }
}

for (const kind of KINDS) {
  test(`${kind}: a first turn stopped before the model answered loses no line`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.lose();
    h.say(SHORT);
    await h.turn('', { stopped: 'first' });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    for (const line of [LOGO, SHORT, MUSIC]) assert.ok(h.count(line) >= 1, `lost: ${line}`);
    const counted = [LOGO, SHORT, MUSIC].map(h.count);
    h.say(TITLE);
    await h.turn(TITLE_DONE);
    assert.deepEqual([LOGO, SHORT, MUSIC].map(h.count), counted, 'and none comes again after that');
  });

  if (kind !== 'plain') test(`${kind}: after a lost session my own turns stand in the chat they were sent to`, async () => {
    const h = rig(kind);
    const music = h.chats.create({ title: 'Music', agentIds: [h.agentId], createdBy: 'human' }).id;
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.say(MUSIC, music);
    await h.turn(MUSIC_DONE, { chatId: music });
    h.lose();
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    const mine = h.held().filter((turn) => turn.role === 'assistant').map((turn) => turn.text);
    assert.deepEqual(mine, [`<chat to="${h.chat.id}">${LOGO_DONE}</chat>`, `<chat to="${music}">${MUSIC_DONE}</chat>`]);
  });
}
