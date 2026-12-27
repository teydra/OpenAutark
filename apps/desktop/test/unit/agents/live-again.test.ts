// The engine shortens its context in the middle of a turn: the rest of that turn gets its live block back with its next Autark
// tool result (agents/live-again.ts, run_1mahzwwemvvra271s: 2.5 minutes without models, tasks and place). Real turn path,
// context and chats; Claude Code and Codex with a scripted far side (once-fixture.ts), else a recording engine.
// Owns: these checks. Never: a real engine or a person's words.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { HANDOVER, rig } from './once-fixture.ts';
import { withAppNotes } from '../../../src/runtime/agents/app-notes.ts';
import { STANDING_BACK } from '../../../src/runtime/agents/stable-delta.ts';
import { LIVE_AGAIN } from '../../../src/runtime/agents/live-again.ts';
import { CONTEXT_PREFIX } from '../../../src/runtime/agents/compact.ts';
import type { EngineTurnInput } from '../../../src/runtime/engines/types.ts';
import type { ToolOutput } from '../../../src/runtime/tools/types.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';

const LOGO = 'Never show the old logo.';
const SHORT = 'Keep the launch video under a minute.';
const SOUND = 'The other video stays without music.';
const MINE = HANDOVER.trim();
/** The handover's own header, first in the live block, with the time it was written. */
const HEADED = /<live>\n# My handover, word for word \([^)\n]*\d\d:\d\d\)\. What came after it counts more:\nNext: render the launch video again\./;
const texts = (output: ToolOutput) => output.content.map((part) => (part as { text?: string }).text ?? '');
const again = (list: string[]) => list.filter((text) => text.startsWith(LIVE_AGAIN));
const times = (text: string, part: string) => text.split(part).length - 1;

/** A rig whose turns `work` drives: it reports what the engine does and calls Autark's tools. */
function driven() {
  const h = rig('codex');
  const inputs: EngineTurnInput[] = [];
  const warned: string[] = [];
  let work: (input: EngineTurnInput) => Promise<unknown> = async () => {};
  const engine = {
    id: 'codex', caps: { sessions: true, dynamicTools: true, mcp: false, images: false, rebase: false, structured: false, ownTools: false },
    async run(input: EngineTurnInput) {
      inputs.push(input);
      let compacted = false;
      const session = { ref: 'thr_driven', generation: 1 };
      input.onEvent({ type: 'session', ...session });
      await work({ ...input, onEvent: (event) => { if (event.type === 'compacted') compacted = true; input.onEvent(event); } });
      return { text: 'Done.', stop: 'done', session, ...(compacted ? { compacted: true } : {}) };
    },
  };
  Object.assign(h.services, {
    engines: { get: () => engine },
    tools: { get: () => undefined, specsFor: () => [], call: async () => ({ content: [{ type: 'text', text: 'ok' }] }) },
    log: { ...h.services.log, debug: () => {}, info: () => {}, warn: (message: string) => { warned.push(message); }, error: () => {} },
  });
  let calls = 0;
  return {
    ...h, inputs, warned,
    async drive(next: typeof work) { work = next; await h.turn('Done.'); },
    call: async (input: EngineTurnInput) => texts(await input.callTool('tasks.list', {}, `call_${++calls}`)),
    notes: () => h.services.db.all<{ data: string }>("SELECT data FROM run_items WHERE kind = 'note'").map((row) => row.data),
  };
}
const compacted = (input: EngineTurnInput) => input.onEvent({ type: 'compacted' });

for (const kind of ['claude', 'codex'] as const) {
  test(`${kind}: after a compaction mid-turn the next tool result brings the live block and the person's open lines, once`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn('Noted.');
    h.say(SHORT);
    let first: string[] = [];
    let second: string[] = [];
    await h.turn('Cut.', { compacts: true, told: () => {
      const next = () => texts(withAppNotes('run_2', { content: [{ type: 'text', text: 'ok' }] }));
      first = next();
      second = next();
    } });
    assert.equal(first.length, 2, first.join('\n---\n'));
    assert.equal(first[1], 'ok', 'the tool\'s own output stands behind it, whole');
    assert.match(first[0]!, /<live>\n[\s\S]*\n<\/live>/);
    for (const line of [LOGO, SHORT]) assert.equal(times(first[0]!, line), 1, `once, this turn's own too: ${line}\n${first[0]}`);
    assert.deepEqual(second, ['ok'], 'once');
    h.say(SOUND);
    await h.turn('Quiet then.');
    const now = h.brain.seen.at(-1)!.text;
    for (const line of [LOGO, SHORT, SOUND]) assert.equal(times(now, line), 1, `the next turn still gives everything: ${line}\n${now}`);
  });
}

test('no compaction: no tool result brings it', async () => {
  const h = driven();
  h.say(LOGO);
  let got: string[] = [];
  await h.drive(async (input) => { got = [...await h.call(input), ...await h.call(input)]; });
  assert.deepEqual(got, ['ok', 'ok']);
});

test('a later compaction brings it again, two before the next tool result bring it once', async () => {
  const h = driven();
  h.say(LOGO);
  const got: number[] = [];
  await h.drive(async (input) => {
    compacted(input);
    for (let n = 0; n < 2; n++) got.push(again(await h.call(input)).length);
    compacted(input);
    h.clock.advance(60_000); // the clock in the block moves: their texts would differ
    compacted(input);
    for (let n = 0; n < 2; n++) got.push(again(await h.call(input)).length);
  });
  assert.deepEqual(got, [1, 0, 1, 0]);
  const notes = h.notes().filter((data) => data.includes('My live block again'));
  assert.equal(notes.length, 2, 'the run log names each');
  assert.ok(notes.every((data) => data.length < 200 && !data.includes(LOGO)), `by name and size, not the whole block again: ${notes[0]}`);
});

test('it is written when it is taken: a change after the compaction stands in it', async () => {
  const h = driven();
  h.say(LOGO);
  let block = '';
  await h.drive(async (input) => {
    compacted(input);
    h.chats.edit(h.chats.messages(h.chat.id, { limit: 5 })[0]!.id, 'Never show the red logo.', 'human');
    [block] = again(await h.call(input)) as [string];
  });
  assert.ok(block.includes('Never show the red logo.') && !block.includes(LOGO), block);
});

test('neither the block nor a waiting note says the size from before the compaction', async () => {
  const h = driven();
  const usage = (contextTokens: number) => ({ type: 'usage', inputTokens: 1, outputTokens: 1, contextTokens }) as const;
  h.say(LOGO);
  await h.drive(async (input) => { input.onEvent(usage(60_000)); });
  h.say(SHORT);
  let got: string[] = [];
  await h.drive(async (input) => {
    input.onEvent(usage(150_000)); // the size note waits now
    compacted(input);
    got = await h.call(input);
  });
  assert.ok(h.inputs[1]!.system.volatile.includes(CONTEXT_PREFIX), 'the turn itself began with the size');
  assert.equal(again(got).length, 1);
  assert.ok(!got.join('\n').includes(CONTEXT_PREFIX), got.join('\n'));
});

test('lines of another chat folded into the turn stand in it, a line taken out does not', async () => {
  const h = rig('codex');
  h.say(LOGO);
  await h.turn('Noted.');
  const other = h.chats.create({ title: 'Teaser', agentIds: [h.agentId], createdBy: 'human' });
  const [line] = h.chats.messages(h.chat.id, { limit: 5 });
  h.say(SHORT);
  let block = '';
  await h.turn('Cut.', {
    compacts: true,
    during: async () => { h.say(SOUND, other.id); await h.fold(other.id); await h.compact({ done: [line!.id] }); },
    told: () => { [block] = texts(withAppNotes('run_2', { content: [] })) as [string]; },
  });
  assert.deepEqual([LOGO, SHORT, SOUND].map((text) => times(block.split('## The person\'s words to me')[1]!, text)), [0, 1, 1], block);
});

test('what changed in the standing text since the session began comes with it', async () => {
  const h = driven();
  h.say(LOGO);
  await h.drive(async () => {});
  h.say(SHORT);
  const { context } = h.services;
  const updated: typeof context.prompt = (input) => { // an app update rewrote "How I work" while the turn runs
    const prompt = context.prompt(input);
    return { ...prompt, stableSections: prompt.stableSections?.map((section) => (section.name === 'how' ? { ...section, standard: `${section.standard ?? section.text}\nLong cuts are better.` } : section)) };
  };
  let got = '';
  await h.drive(async (input) => {
    Object.assign(h.services, { context: Object.create(context, { prompt: { value: updated } }) });
    compacted(input);
    [got] = again(await h.call(input)) as [string];
  });
  assert.ok(h.services.db.all("SELECT 1 FROM kv WHERE ns = 'standing-start'").length, 'the session\'s start is known');
  assert.match(got, /<\/live>\n\n<system-reminder>[\s\S]*now: Long cuts are better\./);
});

test('the next turn retracts the last skill and standing change shown only in the post-compaction note', async () => {
  const h = driven();
  const { context } = h.services;
  let changed = false;
  const prompt: typeof context.prompt = (input) => {
    const original = context.prompt(input);
    const sections = original.sections?.filter((s) => s.name !== 'skills') ?? [];
    if (changed) sections.push({ name: 'skills', text: '# My skills\n- teaser – "Cut a teaser"' });
    return { ...original, sections, stableSections: [{ name: 'identity', text: changed ? 'Use B.' : 'Use A.' }] };
  };
  Object.assign(h.services, { context: Object.create(context, { prompt: { value: prompt } }) });
  h.say(LOGO);
  await h.drive(async () => {});
  h.say(SHORT);
  let note = '';
  await h.drive(async (input) => {
    compacted(input);
    changed = true;
    [note] = again(await h.call(input)) as [string];
  });
  assert.doesNotMatch(h.inputs[1]!.system.volatile, /Cut a teaser/);
  assert.match(note, /Cut a teaser/);
  assert.match(note, /now: Use B\./);
  changed = false;
  h.say(SOUND);
  await h.drive(async () => {});
  const resumed = h.inputs[2]!;
  assert.equal(resumed.session?.ref, 'thr_driven');
  assert.match(resumed.system.live!.own, /No skills are available\./);
  assert.equal(resumed.system.standing, STANDING_BACK);
  assert.match(resumed.system.live!.quoted, /Never show the old logo/);
  assert.doesNotMatch(resumed.system.live!.own, /Never show the old logo/);
  h.say('Thanks.');
  await h.drive(async () => {});
  assert.doesNotMatch(h.inputs[3]!.system.live!.own, /No skills are available/);
  assert.equal(h.inputs[3]!.system.standing, undefined);
});

test('an error while it is written costs a log line, not the tool\'s output or the turn', async () => {
  const h = driven();
  h.say(LOGO);
  let got: string[] = [];
  await h.drive(async (input) => {
    const context = h.services.context;
    Object.assign(h.services, { context: { ...context, prompt: () => { throw new Error('the store is busy'); } } });
    compacted(input);
    got = await h.call(input);
    Object.assign(h.services, { context });
  });
  assert.deepEqual(got, ['ok']);
  assert.equal(h.warned.filter((message) => message.includes('live block')).length, 1, h.warned.join('\n'));
});

test('the turn ends before a tool result: the next turn has the whole block', async () => {
  const h = driven();
  h.say(LOGO);
  await h.drive(async () => {});
  h.say(SHORT);
  await h.drive(async (input) => { compacted(input); });
  h.say(SOUND);
  let got: string[] = [];
  await h.drive(async (input) => { got = await h.call(input); });
  assert.deepEqual(got, ['ok'], 'nothing waits from the turn before');
  const block = h.inputs[2]!.system.volatile;
  for (const line of [LOGO, SHORT]) assert.equal(times(block, line), 1, block);
  assert.ok(!h.inputs[1]!.system.volatile.includes('## My quests'), 'a held session gets only what changed');
  assert.ok(block.includes('## My quests'), block);
});

for (const kind of ['claude', 'codex'] as const) {
  test(`${kind}: after a compaction the handover comes back word for word, once in the running turn and once in the next`, async () => {
    const h = rig(kind);
    h.say(LOGO);
    await h.turn('Noted.', { during: () => h.compact({ handover: HANDOVER }) });
    h.say(SHORT);
    await h.turn('Begun.');
    assert.equal(h.count(MINE), 1, 'the new session begins with it');
    h.say(SOUND);
    let first = '';
    let second: string[] = [];
    await h.turn('Cut.', { compacts: true, told: () => {
      first = texts(withAppNotes('run_3', { content: [] })).join('\n');
      h.brain.hear(first); // the engine keeps the tool result it came with
      second = texts(withAppNotes('run_3', { content: [{ type: 'text', text: 'ok' }] }));
    } });
    assert.equal(times(first, MINE), 1, first);
    assert.match(first, HEADED);
    assert.deepEqual(second, ['ok'], 'once');
    h.say('Use the blue frame.');
    await h.turn('Blue it is.');
    const now = h.brain.seen.at(-1)!.text;
    assert.deepEqual([h.count(MINE), times(now, MINE)], [2, 1], `the next turn brings it too, whatever the engine kept: ${now}`);
    assert.match(now, HEADED);
    h.say('Send it on Monday.');
    await h.turn('Monday then.');
    assert.equal(h.count(MINE), 2, 'the turn after that does not bring it again');
    assert.equal(times(h.brain.seen.at(-1)!.text, MINE), 0, h.brain.seen.at(-1)!.text);
  });
}

test('the newest handover is the one that comes, never the one it replaced', async () => {
  const h = rig('codex');
  const newer = 'Next: cut the teaser. '.repeat(15).trim();
  h.say(LOGO);
  await h.turn('Noted.', { during: () => h.compact({ handover: HANDOVER }) });
  h.say(SHORT);
  let block = '';
  await h.turn('Cut.', { compacts: true, during: () => h.compact({ handover: newer }), told: () => { block = texts(withAppNotes('run_2', { content: [] })).join('\n'); } });
  assert.deepEqual([times(block, newer), times(block, MINE)], [1, 0], block);
  h.say(SOUND);
  await h.turn('Quiet then.');
  assert.deepEqual([h.count(newer), h.count(MINE)], [1, 0], 'the next session begins with it, once');
});

test('without a handover on this lane nothing is said of one', async () => {
  const h = driven();
  new KvRepo(h.services.db).set('fold', `${h.agentId}|task_other`, { at: 1, applied: 1, handover: HANDOVER, handoverAt: 1, keep: [], hidden: [], rewritten: {} }, 1);
  h.say(LOGO);
  let block = '';
  await h.drive(async (input) => { compacted(input); [block] = again(await h.call(input)) as [string]; });
  h.say(SHORT);
  await h.drive(async () => {});
  const next = h.inputs[1]!.system.volatile;
  for (const text of [block, next]) {
    assert.ok(text.includes('## My quests'), `the live block itself comes: ${text}`);
    assert.ok(!text.includes('My handover') && !text.includes(MINE), text);
  }
});

test('a handover that cannot be read costs a log line, not the live block or the turn', async () => {
  const h = driven();
  h.say(LOGO);
  await h.drive(async () => {});
  new KvRepo(h.services.db).set('fold', `${h.agentId}|main`, { at: 1, applied: 1, handover: HANDOVER, handoverAt: 'broken', keep: [], hidden: [], rewritten: {} }, 1);
  h.say(SHORT);
  let block = '';
  await h.drive(async (input) => { compacted(input); [block] = again(await h.call(input)) as [string]; });
  const lost = () => h.warned.filter((message) => message.includes('handover could not be read')).length;
  assert.ok(block.includes(SHORT) && !block.includes(MINE), block);
  assert.equal(lost(), 1, h.warned.join('\n'));
  h.say(SOUND);
  await h.drive(async () => {});
  assert.ok(h.inputs[2]!.system.volatile.includes('## My quests'), h.inputs[2]!.system.volatile);
  assert.equal(lost(), 2, 'the next turn says it once too');
});
