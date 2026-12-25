// 26.12.2026 (6.1.54): an agent compacts while another engine runs, works on there and comes back. Its old session here was
// last used before that compaction: it still holds what was dropped and never got the handover, so it is not resumed. Runs the
// real turn path (once-fixture.ts) and reads what the model was really shown.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDOVER, rig, type Kind } from './once-fixture.ts';

/** The handover's first sentence. */
const NEXT = HANDOVER.slice(0, HANDOVER.indexOf('.') + 1);
const LOGO = 'Use the blue logo in the outro.';
const LOGO_DONE = 'The blue logo stands in the outro now.';
const SHORT = 'Keep the video under a minute.';
const MUSIC = 'Take the calm music, not the drums.';
const TITLE = 'Call it Harbour at Dawn.';
const CAPTIONS = 'Make the captions larger.';

type Rig = ReturnType<typeof rig>;
const shown = (h: Rig) => h.held().map((turn) => `--- ${turn.role}\n${turn.text}`).join('\n');
/** The model's own words in the session it had on the first engine. */
const old = (h: Rig) => h.held().some((turn) => turn.text === `<chat to="${h.chat.id}">${LOGO_DONE}</chat>`);

/** LOGO on `home`, then two turns on `away`: a compaction in the first, taken up by the second. Then back. */
async function compactedAway(home: Kind, away: Kind): Promise<Rig> {
  const h = rig(home);
  const logo = h.say(LOGO);
  await h.turn(LOGO_DONE);
  h.use(away);
  h.say(SHORT);
  await h.turn('It runs 54 seconds.', { during: () => h.compact({ handover: HANDOVER, done: [logo.id] }) });
  h.say(MUSIC);
  await h.turn('The calm track is in.');
  assert.equal(h.count(NEXT), 1, `the other engine took it up\n${shown(h)}`);
  h.use(home);
  return h;
}

const PAIRS: Array<[Kind, Kind]> = [['claude', 'codex'], ['codex', 'claude'], ['claude', 'anthropic'], ['codex', 'openai'], ['plain', 'claude']];
for (const [home, away] of PAIRS) {
  test(`${home}, a compaction on ${away}, then ${home} again: it starts from the handover, not in its old session`, async () => {
    const h = await compactedAway(home, away);
    h.say(TITLE);
    await h.turn('The title is set.');
    assert.equal(h.count(NEXT), 1, `the handover, once\n${shown(h)}`);
    assert.equal(old(h), false, `not the old session\n${shown(h)}`);
    assert.equal(h.count(TITLE), 1, shown(h));
    h.say(CAPTIONS);
    await h.turn('They are larger now.');
    assert.equal(h.count(NEXT), 1, `the new session goes on, the handover does not come again\n${shown(h)}`);
    assert.ok(h.held().some((turn) => turn.text === `<chat to="${h.chat.id}">The title is set.</chat>`), `resumed\n${shown(h)}`);
  });
}

for (const kind of ['claude', 'codex'] as const) {
  test(`${kind}: after a compaction of its own the new session goes on, turn after turn`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE, { during: () => h.compact({ handover: HANDOVER }) });
    for (const [line, answer] of [[SHORT, 'It runs 54 seconds.'], [MUSIC, 'The calm track is in.'], [TITLE, 'The title is set.']] as const) {
      h.say(line);
      await h.turn(answer);
      assert.equal(h.count(NEXT), 1, shown(h));
    }
    assert.ok(h.held().some((turn) => turn.text === `<chat to="${h.chat.id}">It runs 54 seconds.</chat>`), `one session since the compaction\n${shown(h)}`);
  });
}
