// 26.12.2026 (6.1.54): an agent compacts, works on another engine and comes back. Its old session here is from before the
// compaction: it still holds what was dropped and never got the handover, so it is not resumed – wherever the compaction ran.
// Runs the real turn path (once-fixture.ts) and reads what the model was really shown and which session it was shown in: a new
// session gets the latest turns again, so their words alone do not say that a session went on.
// Owns: these checks. Never: a real engine.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SessionStore } from '../../../src/runtime/agents/sessions.ts';
import { MAIN_THREAD } from '../../../src/shared/model/origin.ts';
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
type Home = 'claude' | 'codex' | 'plain';
const shown = (h: Rig) => h.held().map((turn) => `--- ${turn.role}\n${turn.text}`).join('\n');
/** The session the agent has on `kind`'s engine. */
const session = (h: Rig, kind: Home) => new SessionStore(h.services.db).get(h.agentId, MAIN_THREAD, kind === 'plain' ? 'acp' : kind)?.ref;

/** LOGO on `home`; SHORT, where the agent compacts, on `home` or `away`; MUSIC on `away`; then two turns on `home` again. */
async function thereAndBack(home: Home, away: Kind, compactsOn: 'home' | 'away'): Promise<void> {
  const h = rig(home);
  const logo = h.say(LOGO);
  await h.turn(LOGO_DONE);
  if (compactsOn === 'away') h.use(away);
  h.say(SHORT);
  await h.turn('It runs 54 seconds.', { during: () => h.compact({ handover: HANDOVER, done: [logo.id] }) });
  const old = session(h, home);
  assert.ok(old);
  h.use(away);
  h.say(MUSIC);
  await h.turn('The calm track is in.');
  assert.equal(h.count(NEXT), 1, `the other engine has the handover\n${shown(h)}`);

  h.use(home);
  h.say(TITLE);
  await h.turn('The title is set.');
  const fresh = session(h, home);
  assert.notEqual(fresh, old, `not the old session\n${shown(h)}`);
  assert.equal(h.count(LOGO_DONE), 0, `what was dropped stays out\n${shown(h)}`);
  for (const text of [NEXT, SHORT, MUSIC, TITLE]) assert.equal(h.count(text), 1, `once: ${text}\n${shown(h)}`);

  h.say(CAPTIONS);
  await h.turn('They are larger now.');
  assert.equal(session(h, home), fresh, 'the new session goes on');
  for (const text of [NEXT, TITLE, CAPTIONS]) assert.equal(h.count(text), 1, `once: ${text}\n${shown(h)}`);
}

// On an API engine (anthropic, openai) no session takes the handover up: it still waits when the agent comes back.
const PAIRS: Array<[Home, Kind]> = [['claude', 'codex'], ['codex', 'claude'], ['plain', 'claude'], ['claude', 'anthropic'], ['codex', 'openai']];
for (const [home, away] of PAIRS) {
  for (const compactsOn of ['away', 'home'] as const) {
    test(`${home}, then ${away}, then ${home} again, compacted on ${compactsOn === 'home' ? home : away}: it starts from the handover, not in its old session`, () => thereAndBack(home, away, compactsOn));
  }
}

for (const kind of ['claude', 'codex'] as const) {
  test(`${kind}: after a compaction of its own the new session goes on, turn after turn`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn(LOGO_DONE, { during: () => h.compact({ handover: HANDOVER }) });
    const refs = [session(h, kind)];
    for (const [line, answer] of [[SHORT, 'It runs 54 seconds.'], [MUSIC, 'The calm track is in.'], [TITLE, 'The title is set.']] as const) {
      h.say(line);
      await h.turn(answer);
      assert.equal(h.count(NEXT), 1, shown(h));
      refs.push(session(h, kind));
    }
    assert.notEqual(refs[1], refs[0], 'a new session after the compaction');
    assert.deepEqual(refs.slice(2), [refs[1], refs[1]], 'and that one since');
  });
}
