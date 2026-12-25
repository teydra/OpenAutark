// 19.12.2026: every chat message stands in an agent's context once, as a turn of whoever wrote it, and no open ask of the
// person is lost. Before, the block "The person's words to me" repeated the same lines beside the conversation, or was the only place they stood. Each case
// runs the real turn path on every engine (once-fixture.ts) and reads what the model was really shown.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PROJECTION } from '../../../src/runtime/context/projection.ts';
import { HANDOVER, KINDS, rig, type Kind } from './once-fixture.ts';

const LOGO = 'Use the blue logo in the outro.';
const SHORT = 'Keep the video under a minute.';
const MUSIC = 'Take the calm music, not the drums.';
const TITLE = 'Call it Harbour at Dawn.';
const CAPTIONS = 'Make the captions larger.';
const LOGO_DONE = 'The blue logo stands in the outro now.';
const SHORT_DONE = 'It runs 54 seconds.';
const MUSIC_DONE = 'The calm track is in.';

for (const kind of KINDS) {
  test(`${kind}: a fresh session over a chat has each line once, the newest too`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.once([{ body: LOGO }]);
    h.lose();
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: SHORT }]);
  });

  test(`${kind}: a resumed session keeps them once, turn after turn`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.lose();
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: SHORT }, { body: SHORT_DONE, own: true }, { body: MUSIC }]);
    h.say(TITLE);
    await h.turn('The title is set.');
    h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: SHORT }, { body: SHORT_DONE, own: true }, { body: MUSIC }, { body: MUSIC_DONE, own: true }, { body: TITLE }]);
  });

  test(`${kind}: after a compaction the open lines stand once as turns, a finished one is gone`, async () => {
    const h = rig(kind);
    const done = h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.say(SHORT);
    await h.turn(SHORT_DONE, { during: () => h.compact({ handover: HANDOVER, done: [done.id] }) });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.once([{ body: SHORT }, { body: MUSIC }], [LOGO]);
  });

  test(`${kind}: my handover comes back as my own words, after the line that says what follows, and stands there once`, async () => {
    const h = rig(kind);
    const done = h.say(LOGO);
    await h.turn(LOGO_DONE, { during: () => h.compact({ handover: HANDOVER, done: [done.id] }) });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    const talk = h.held().filter((turn) => turn.role === 'user' || turn.role === 'assistant'); // without the standing text
    const shown = talk.map((turn) => `--- ${turn.role}\n${turn.text}`).join('\n');
    const mine = `Where I stand:\n${HANDOVER.trim()}`;
    if (kind === 'plain') assert.ok(talk.length === 1 && talk[0]!.role === 'user' && talk[0]!.text.includes(mine), shown); // it takes no roles
    else {
      assert.deepEqual(talk.slice(0, 2).map((turn) => turn.role), ['user', 'assistant'], shown);
      assert.ok(talk[0]!.text.startsWith(PROJECTION.compacted) && !talk[0]!.text.includes(HANDOVER.trim()), shown);
      assert.ok(talk[1]!.text.startsWith(mine), shown);
      // My answer after the compaction stands right behind it: a server that wants the roles in turn gets both as one message.
      if (kind === 'compatible') assert.ok(talk[1]!.text.includes(LOGO_DONE) && talk.every((turn, i) => turn.role === (i % 2 ? 'assistant' : 'user')), shown);
      else assert.equal(talk[1]!.text, mine, shown);
    }
    assert.equal(talk.at(-1)!.role, 'user', `a request never ends with my own words: ${shown}`);
    h.say(TITLE);
    await h.turn('The title is set.');
    assert.equal(h.count(HANDOVER.trim()), 1, 'the turn after it has it once too');
  });

  test(`${kind}: an open ask outlives two compactions, once`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE, { during: () => h.compact({ handover: HANDOVER }) });
    h.say(SHORT);
    await h.turn(SHORT_DONE, { during: () => h.compact({ handover: HANDOVER }) });
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.once([{ body: LOGO }, { body: SHORT }, { body: MUSIC }]);
    h.say(TITLE);
    await h.turn('The title is set.');
    h.once([{ body: LOGO }, { body: SHORT }, { body: MUSIC }, { body: MUSIC_DONE, own: true }, { body: TITLE }]);
  });

  test(`${kind}: a line of another chat stands once, with its chat, also after a compaction`, async () => {
    const h = rig(kind);
    const other = h.chats.create({ title: 'Music', agentIds: [h.agentId], createdBy: 'human' }).id;
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.say(MUSIC, other);
    await h.turn(MUSIC_DONE, { chatId: other });
    h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: MUSIC, chatId: other }]);
    h.say(SHORT);
    await h.turn(SHORT_DONE, { during: () => h.compact({ handover: HANDOVER }) });
    h.say(TITLE, other);
    await h.turn('The title is set.', { chatId: other });
    h.once([{ body: LOGO }, { body: MUSIC, chatId: other }, { body: SHORT }, { body: TITLE, chatId: other }]);
  });

  test(`${kind}: a line that comes while the agent works stands once, in that turn, after it and after a compaction`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE, { during: async () => { h.say(SHORT); await h.steer(); } });
    if (kind !== 'plain') h.once([{ body: LOGO }, { body: SHORT }]);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.once([{ body: LOGO }, { body: SHORT }, { body: MUSIC }]);
    h.say(TITLE);
    await h.turn('The title is set.', { during: () => h.compact({ handover: HANDOVER }) });
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    h.once([{ body: LOGO }, { body: SHORT }, { body: MUSIC }, { body: TITLE }, { body: CAPTIONS }]);
  });
}

/** From one engine to another, and from one account to another of the same engine. */
const SWITCHES: Array<[Kind, Kind, 'a' | 'b']> = [['claude', 'codex', 'a'], ['codex', 'claude', 'a'], ['claude', 'anthropic', 'a'], ['openai', 'claude', 'a'], ['claude', 'claude', 'b'], ['codex', 'codex', 'b'], ['compatible', 'compatible', 'b']];
for (const [from, to, account] of SWITCHES) {
  test(`from ${from} to ${to === from ? 'another account' : to}: the new session has each line once`, async () => {
    const h = rig(from);
    h.say(LOGO);
    await h.turn(LOGO_DONE);
    h.use(to, account);
    h.say(SHORT);
    await h.turn(SHORT_DONE);
    h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: SHORT }]);
    h.say(MUSIC);
    await h.turn(MUSIC_DONE);
    h.once([{ body: LOGO }, { body: LOGO_DONE, own: true }, { body: SHORT }, { body: SHORT_DONE, own: true }, { body: MUSIC }]);
  });
}
