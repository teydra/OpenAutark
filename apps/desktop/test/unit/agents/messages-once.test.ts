// 19.12.2026: every chat message stands in an agent's context once, as a turn of whoever wrote it, and no open ask of the
// person is lost. Before, the block "The person's words to me" repeated the same lines beside the conversation, or was the only place they stood. Each case
// runs the real turn path on every engine (once-fixture.ts) and reads what the model was really shown.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import { rig, type Kind } from './once-fixture.ts';

const LOGO = 'Use the blue logo in the outro.';
const SHORT = 'Keep the video under a minute.';
const MUSIC = 'Take the calm music, not the drums.';
const LOGO_DONE = 'The blue logo stands in the outro now.';
const SHORT_DONE = 'It runs 54 seconds.';
const MUSIC_DONE = 'The calm track is in.';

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
