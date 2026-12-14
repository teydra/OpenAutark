// The history tagger with a scripted small model: how streams become ranges, what the model may point at,
// whose scope a range takes, what a finished task and Google data do to it and what never reaches the model.

// The example messages and identities in these tests are invented.
import test from 'node:test';
import assert from 'node:assert/strict';
import { answer, piece, rig, said } from './rig.ts';
import { UNKNOWN_ORIGIN } from '../../../src/shared/model/source-origins.ts';
import { GOOGLE_KEPT_MS } from '../../../src/shared/model/ranges.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { HUMAN_ID } from '../../../src/shared/ids.ts';

const HOUR = 3_600_000;
const newLines = (prompt: string): string => prompt.slice(prompt.indexOf('NEW LINES:'));

test('a run log is cut into ranges, and the open one is gone on with', async () => {
  const h = rig();
  const first = h.turn('ag_alpha', [['tasks.add', { args: { title: 'shape the clay pawns' } }], said('glaze the spiral tiles')]);
  h.replies.push(answer([piece(1, 1, { gist: 'clay pawns shaped' }), piece(2, 2, { gist: 'spiral tiles', tags: [{ name: 'glaze', kind: 'topic' }] })]));
  await h.tagger.drain();
  assert.deepEqual(h.repo.list('agent:ag_alpha').map((r) => [r.gist, r.fromItem, r.toItem, r.closed, r.scope, r.by, r.expiresAt]), [
    ['clay pawns shaped', first.items[0]!.id, first.items[0]!.id, true, 'company', 'Alpha', undefined],
    ['spiral tiles', first.items[1]!.id, first.items[1]!.id, false, 'company', 'Alpha', undefined],
  ]);

  const second = h.turn('ag_alpha', [said('spiral tiles glazed and fired')]);
  h.replies.push(answer([piece(1, 1, { piece: 'open', gist: 'spiral tiles glazed', keywords: ['unglazed'] })]));
  await h.tagger.drain();
  const ranges = h.repo.list('agent:ag_alpha');
  assert.equal(ranges.length, 2);
  assert.deepEqual([ranges[1]!.gist, ranges[1]!.fromItem, ranges[1]!.toItem, ranges[1]!.size], ['spiral tiles glazed', first.items[1]!.id, second.items[0]!.id, 2]);
  assert.deepEqual([...ranges[1]!.tags].sort(), ['glaze', 'mosaics']);
  assert.match(h.calls[1]!.prompt, /OPEN PIECE \[result; tags: glaze\]\ngist: spiral tiles/);
  assert.match(h.calls[1]!.prompt, /its last lines:[\s\S]*tasks\.update/);
  assert.doesNotMatch(h.calls[1]!.prompt, /tasks\.add|shape the clay pawns/, 'the tail starts at the open range, not at the start of the turn');
  await h.tagger.stop();
});

test('an existing tag is offered with the line of its first piece, and a piece may carry none', async () => {
  const h = rig();
  h.turn('ag_alpha', [said('shelf inspected'), said('shelf arranged')]);
  h.replies.push(answer([
    piece(1, 1, { gist: 'shelf: books await sorting', tags: [{ name: 'shelves', kind: 'topic' }] }),
    piece(2, 2, { gist: 'shelf arranged', tags: [{ name: 'shelves', kind: 'topic' }] }),
  ]));
  await h.tagger.drain();
  h.turn('ag_alpha', [said('counted the wooden dice')]);
  h.replies.push(answer([piece(1, 1, { gist: 'dice counted, none missing', tags: [{ name: '#000000', kind: 'topic' }, { name: '0.0.0.0', kind: 'topic' }] })]));
  await h.tagger.drain();
  assert.match(h.calls[1]!.prompt, /^- shelves \(topic\): shelf: books await sorting$/m);
  const last = h.repo.list('agent:ag_alpha').at(-1)!;
  assert.deepEqual([last.gist, last.tags], ['dice counted, none missing', []], 'no tag is fine: the keywords find it');
  await h.tagger.stop();
});

test('line numbers that are not in the batch are dropped, not bent into it', async () => {
  const h = rig();
  const { items } = h.turn('ag_alpha', [said('one'), said('two'), said('three')]);
  h.replies.push(answer(
    [piece(1, 1), piece(2, 9, { gist: 'fixture range beyond endpoint' }), piece(0, 2, { gist: 'fixture starts at zero' }), piece(2.5, 3, { gist: 'fixture uses fractional index' }), { ...piece(2, 3), from: '2' }, { ...piece(3, 3), from: [3] }],
    [{ line: 7, gist: 'fixture decision outside its batch', kind: 'decision', tags: [], keywords: [] },
      { line: true, gist: 'boolean', kind: 'decision' }, { line: '2', gist: 'numeric string', kind: 'decision' }],
  ));
  await h.tagger.drain();
  assert.deepEqual(h.repo.list('agent:ag_alpha').map((r) => [r.gist, r.fromItem, r.toItem]), [['lines 1-1', items[0]!.id, items[0]!.id]]);
  await h.tagger.stop();
});

test('a decision gets a closed range on its own line, once', async () => {
  const h = rig();
  const decided = { line: 2, gist: 'game rule: blue tiles go first', kind: 'rule', tags: [{ name: 'mosaics', kind: 'topic' }], keywords: ['blue'] };
  const { items } = h.turn('ag_alpha', [said('arrange the tiles'), said('blue tiles go first'), said('set the tile beside the bowl')]);
  h.replies.push(answer([piece(1, 3)], [decided]));
  await h.tagger.drain();
  h.turn('ag_alpha', [said('reviewed the rules'), said('blue tiles go first')]);
  h.replies.push(answer([piece(1, 2, { piece: 'open' })], [decided]));
  await h.tagger.drain();
  const rules = h.repo.list('agent:ag_alpha').filter((r) => r.kind === 'rule');
  assert.deepEqual(rules.map((r) => [r.fromItem, r.toItem, r.closed, r.gist]), [[items[1]!.id, items[1]!.id, true, decided.gist]]);
  await h.tagger.stop();
});

test('a range and its tags take the scope the stand-in gives, and one call never mixes scopes', async () => {
  const h = rig({ scopeOf: (_, row) => ('trigger' in row && row.taskId === 'tk_nobody' ? undefined : 'trigger' in row && row.taskId === 'tk_private' ? 'user:1' : 'company') });
  h.turn('ag_alpha', [said('counted tiles on the display table')]);
  h.turn('ag_alpha', [said('counted tiles in the sealed drawer')], { taskId: 'tk_private' });
  h.turn('ag_alpha', [said('a match without an owner')], { taskId: 'tk_nobody' });
  h.replies.push(answer([piece(1, 1, { tags: [{ name: 'shelves', kind: 'topic' }] })]), answer([piece(1, 1, { piece: 'open', tags: [{ name: 'games', kind: 'topic' }] })]));
  await h.tagger.drain();
  assert.equal(h.calls.length, 2, 'a row with no scope is never read');
  assert.deepEqual(h.repo.list('agent:ag_alpha').map((r) => [r.scope, r.tags]), [['company', ['shelves']], ['user:1', ['games']]]);
  assert.deepEqual(h.repo.tags('company').map((t) => t.name), ['shelves'], 'a private tag never reaches the company list');
  assert.deepEqual(h.repo.tags('user:1').map((t) => [t.name, t.scope]).sort(), [['games', 'user:1'], ['shelves', 'company']]);
  await h.tagger.stop();
});

test("a stretch of one task shows that task's result once it is done, read from the task and not copied", async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  const task = h.tasks.create({ conversationId: chat, title: 'Sort the game tiles', assigneeKind: 'agent', assigneeId: 'ag_alpha', createdBy: HUMAN_ID });
  h.turn('ag_alpha', [said('tiles grouped by color')], { taskId: task.id });
  h.replies.push(answer([piece(1, 1, { gist: 'sorting the game tiles' })]));
  await h.tagger.drain();
  const [range] = h.repo.list('agent:ag_alpha');
  assert.equal(range!.taskId, task.id);
  assert.equal(range!.gist, 'sorting the game tiles');
  h.tasks.finish(task.id, { status: 'done', summary: 'Tiles sorted and stored' }, 'ag_alpha');
  assert.equal(h.repo.get(range!.id)!.gist, 'Tiles sorted and stored');
  assert.equal(h.db.get<{ gist: string }>('SELECT gist FROM ranges WHERE id = ?', [range!.id])!.gist, 'sorting the game tiles');

  h.clock.advance(24 * HOUR); // a follow-up long after: it did not work towards that result
  h.turn('ag_alpha', [said('asked where the red tiles belong')], { taskId: task.id });
  h.replies.push(answer([piece(1, 1, { gist: 'red tile placement' })]));
  await h.tagger.drain();
  assert.equal(h.repo.list('agent:ag_alpha').at(-1)!.gist, 'red tile placement');
  await h.tagger.stop();
});

test('outbound headers, open and candidate gists, and learned examples do not copy source metadata or task results', async () => {
  const h = rig({ scopeOf: (_, row) => 'trigger' in row && row.taskId === 'private-source' ? 'user:1' : 'company' });
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  h.db.run("UPDATE conversations SET title = 'SECRET_CHAT_TITLE', title_named = 1 WHERE id = ?", [chat]);
  h.db.run("UPDATE agents SET role = 'SECRET_AGENT_ROLE' WHERE id = 'ag_alpha'");
  for (const [title, result] of [['SECRET_TASK_TITLE_A', 'SECRET_RESTRICTED_RESULT'], ['SECRET_TASK_TITLE_B', 'SECRET_UNTAGGED_RESULT']]) {
    const task = h.tasks.create({ conversationId: chat, title, assigneeKind: 'agent', assigneeId: 'ag_alpha', createdBy: HUMAN_ID });
    h.turn('ag_alpha', [said(title, { preview: result })], { taskId: task.id, conversationId: chat });
    h.replies.push(answer([piece(1, 1, { gist: 'safe model gist for the task' })]));
    await h.tagger.drain();
    const range = h.repo.list('agent:ag_alpha').at(-1)!;
    h.tasks.finish(task.id, { status: 'done', summary: result }, 'ag_alpha');
    if (result === 'SECRET_RESTRICTED_RESULT') {
      h.db.run("UPDATE tasks SET result = json_set(result, '$.origins', json_array('google-calendar:private'), '$.scope', 'user:1') WHERE id = ?", [task.id]);
    }
    assert.equal(h.repo.get(range.id)!.gist, result, 'local read uses the canonical task row');
    h.repo.addExample(range.id, 'verified synthetic search', h.clock.now(), 10);
    assert.ok(h.repo.examples('company', 10).some((example) => example.gist === 'safe model gist for the task'));
    assert.ok(h.repo.examples('company', 10).every((example) => !example.gist.includes('SECRET_')));
    h.tagger.learn(range.id, result);
    h.turn('ag_alpha', [said('next step')], { taskId: task.id, conversationId: chat });
    await h.tagger.drain();
    assert.match(h.calls.at(-1)!.prompt, /OPEN PIECE[\s\S]*gist: safe model gist for the task/);
  }
  h.turn('ag_alpha', [said('counted tiles in the sealed drawer')], { taskId: 'private-source' });
  h.replies.push(answer([piece(1, 1, { gist: 'private model gist', tags: [{ name: 'private-only tag', kind: 'topic' }] })]));
  await h.tagger.drain();
  h.repo.addExample(h.repo.list('agent:ag_alpha').at(-1)!.id, 'private-only search', h.clock.now(), 10);
  h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'Visible synthetic chat line' });
  await h.tagger.drain();
  assert.match(h.calls.at(-1)!.prompt, /STREAM: a chat/);
  assert.doesNotMatch(h.calls.at(-1)!.prompt, /private-only tag|private-only search|private model gist/);
  for (const { prompt } of h.calls) assert.doesNotMatch(prompt, /SECRET_|verified synthetic search/);
  await h.tagger.stop();
});

test('unresolved run is a hard boundary; later untagged echoes of a restricted result stay out', async () => {
  const h = rig({ scopeOf: (_, row) => ('trigger' in row && row.taskId === 'unresolved') ? undefined : 'company' });
  const before = h.turn('ag_alpha', [said('before')]);
  const unknown = h.turn('ag_alpha', [said('unknown scope secret')], { taskId: 'unresolved' });
  const runId = 'run_echoes';
  h.journal.start({ id: runId, agentId: 'ag_alpha', trigger: 'message', engine: 'claude' });
  const first = h.journal.item(runId, { kind: 'tool_result', name: 'calendar.list',
    data: { ok: true, origins: ['google-calendar:c1'], output: 'RESTRICTED_ECHO' } });
  h.journal.item(runId, { kind: 'note', name: 'Update', data: { text: 'RESTRICTED_ECHO' } });
  const last = h.journal.item(runId, { kind: 'note', name: 'Answer', data: { text: 'RESTRICTED_ECHO' } });
  h.journal.finish(runId, { status: 'done' });
  h.replies.push(answer([piece(1, 1)]), answer([piece(1, 3, { piece: 'open' })]));
  await h.tagger.drain();
  assert.equal(h.calls.length, 2, 'the unknown row breaks the batch without a model call of its own');
  const ranges = h.repo.list('agent:ag_alpha');
  assert.deepEqual(ranges.map((range) => [range.fromItem, range.toItem, range.closed]), [
    [before.items[0]!.id, before.items[0]!.id, true],
    [first.id, last.id, false],
  ]);
  assert.match(h.calls[1]!.prompt, /OPEN PIECE: none/);
  assert.match(h.calls[1]!.prompt, /google-calendar line – withheld/);
  assert.match(h.calls[1]!.prompt, /gave an update/);
  assert.doesNotMatch(h.calls[1]!.prompt, /RESTRICTED_ECHO|unknown scope secret/);
  assert.ok(ranges.every((range) => range.fromItem !== unknown.items[0]!.id && range.toItem !== unknown.items[0]!.id));
  // A later run's next-tool args have no source tags either.
  h.turn('ag_alpha', [said('RESTRICTED_ECHO')]);
  await h.tagger.drain();
  assert.doesNotMatch(h.calls.at(-1)!.prompt, /RESTRICTED_ECHO/);
  await h.tagger.stop();
});

for (const silentTurns of [1, 23]) {
  test(`resolved foreign scope breaks a company range even if it emits no lines (${silentTurns} silent turns)`, async () => {
    const h = rig({ scopeOf: (_, row) => 'trigger' in row && row.taskId === 'private-source' ? 'user:1' : 'company' });
    const first = h.turn('ag_alpha', [said('first company event')]);
    if (silentTurns > 1) {
      // Keep the first piece open from a previous pass; the next read page will contain only private rows.
      await h.tagger.drain();
      assert.equal(h.repo.list('agent:ag_alpha')[0]!.closed, false);
    }
    for (let i = 0; i < silentTurns; i += 1) {
      const id = 'private-run-' + i;
      h.journal.start({ id, agentId: 'ag_alpha', trigger: 'message', engine: 'claude', taskId: 'private-source' });
      h.journal.item(id, { kind: 'reasoning', data: { summary: 'PRIVATE_SILENT_MARKER' } });
      h.journal.finish(id, { status: 'done' });
      h.clock.advance(1000);
    }
    const last = h.turn('ag_alpha', [said('last company event')]);
    if (silentTurns === 1) h.replies.push(answer([piece(1, 1)]));
    h.replies.push(answer([piece(1, 1, { piece: 'open' })]));
    await h.tagger.drain();
    assert.equal(h.calls.length, 2, 'private rows are consumed without sending a batch');
    assert.match(h.calls[1]!.prompt, /OPEN PIECE: none/);
    assert.doesNotMatch(h.calls.map((call) => call.prompt).join('\n'), /PRIVATE_SILENT_MARKER/);
    assert.deepEqual(h.repo.list('agent:ag_alpha').map((range) => [range.fromItem, range.toItem, range.scope, range.closed]), [
      [first.items[0]!.id, first.items[0]!.id, 'company', true],
      [last.items[0]!.id, last.items[0]!.id, 'company', false],
    ]);
    await h.tagger.stop();
  });
}

test('a page of ended empty runs moves the cursor and cannot starve the next real item', async () => {
  const h = rig();
  for (let i = 0; i < 21; i += 1) h.turn('ag_alpha', []);
  const nonempty = h.turn('ag_alpha', [said('event after empty runs')]);
  const stream = 'agent:ag_alpha';
  await h.tagger.drain();
  assert.equal(h.calls.length, 1);
  assert.equal(h.repo.list(stream)[0]!.fromItem, nonempty.items[0]!.id);
  await h.tagger.stop();
});

test('Google data must be gone 29 days after its oldest row, and no re-tag moves that later', async () => {
  const h = rig();
  const read = h.clock.now();
  // the origin sits on a row that makes no line of its own: it still counts
  h.turn('ag_alpha', [said('checked the kiln timetable'), ['context.fold', { origin: 'google-calendar:c1' }]]);
  await h.tagger.drain();
  const [range] = h.repo.list('agent:ag_alpha');
  assert.deepEqual(range!.origins, ['google-calendar:c1']);
  assert.equal(range!.expiresAt, read + GOOGLE_KEPT_MS);

  h.clock.advance(HOUR);
  h.turn('ag_alpha', [said('shifted the pottery session', { origin: 'google-calendar:c1' })]);
  h.replies.push(answer([piece(1, 1, { piece: 'open', gist: 'pottery session shifted' })]));
  await h.tagger.drain();
  const [extended] = h.repo.list('agent:ag_alpha');
  assert.equal(extended!.gist, 'pottery session shifted');
  assert.equal(extended!.expiresAt, read + GOOGLE_KEPT_MS);
  assert.equal(h.repo.save({ ...extended!, expiresAt: read + 3 * GOOGLE_KEPT_MS, origins: [] }).expiresAt, read + GOOGLE_KEPT_MS);
  await h.tagger.stop();
});

test('a chat line brought in from Google marks its range too', async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  const sent = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'The puzzle uses square tiles' });
  h.db.run("UPDATE messages SET meta = json_set(meta, '$.origin', 'google-calendar:c1') WHERE id = ?", [sent.id]);
  await h.tagger.drain();
  const [range] = h.repo.list(`chat:${chat}`);
  assert.deepEqual(range!.origins, ['google-calendar:c1']);
  assert.equal(range!.expiresAt, sent.createdAt + GOOGLE_KEPT_MS);
  await h.tagger.stop();
});

test('Google data reaches the tagging model as a stub naming its origin, never as text', async () => {
  const h = rig();
  h.turn('ag_alpha', [said('A copper rook waits beneath the mat', { origin: 'google-calendar:c1' }), said('lined up paper lanterns by color')]);
  h.turn('ag_alpha', [['shell.exec', { summary: 'inspect hidden puzzle notes', origin: 'google-calendar:c1' }]]);
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  const sent = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'The striped token belongs on the board' });
  h.db.run("UPDATE messages SET meta = json_set(meta, '$.origin', 'google-calendar:c1') WHERE id = ?", [sent.id]);
  await h.tagger.drain();
  h.turn('ag_alpha', [said('sorted orange ceramic beads')]); // the open piece's last lines go along
  h.replies.push(answer([piece(1, 1, { piece: 'open' })]));
  await h.tagger.drain();
  const requests = h.calls.map((call) => `${call.system}\n${call.prompt}`).join('\n');
  assert.doesNotMatch(requests, /copper rook|striped token|hidden puzzle notes/);
  assert.match(requests, /\[google-calendar line – withheld\]/);
  assert.match(requests, /tasks\.update/);
  const [range] = h.repo.list('agent:ag_alpha');
  assert.deepEqual(range!.origins, ['google-calendar:c1']);
  assert.ok(range!.expiresAt);
  await h.tagger.stop();
});

test('both Google connections on a synthetic journal row restrict the prompt and the range', async () => {
  const h = rig();
  const oldest = h.clock.now();
  const { items } = h.turn('ag_alpha', [said('private combined calendar', {
    origins: ['other:manual', 'google-calendar:c1', 'google-calendar:c2', 'google-calendar:c2'],
    origin: 'google-calendar:not-authoritative',
  })]);
  h.turn('ag_alpha', [
    said('private legacy calendar', { origin: 'google-calendar:legacy' }),
    said('safe line from authoritative empty list', { origins: [], origin: 'google-calendar:ignore' }),
  ]);
  await h.tagger.drain();
  assert.deepEqual(items[0]!.data.origins, ['other:manual', 'google-calendar:c1', 'google-calendar:c2', 'google-calendar:c2']);
  const prompt = h.calls[0]!.prompt;
  assert.doesNotMatch(prompt, /private (combined|legacy) calendar|google-calendar:c[12]/);
  assert.match(prompt, /tasks\.update/, 'an authoritative empty list does not create a Google stub');
  assert.doesNotMatch(prompt, /safe line from authoritative empty list/, 'tool arguments are not request text');
  assert.equal((prompt.match(/google-calendar line – withheld/g) ?? []).length, 2);
  const [range] = h.repo.list('agent:ag_alpha');
  assert.deepEqual(range!.origins, ['google-calendar:c1', 'google-calendar:c2', 'google-calendar:legacy', 'other:manual']);
  assert.equal(range!.expiresAt, oldest + GOOGLE_KEPT_MS);
  h.tagger.learn(range!.id, 'calendar shorthand');
  assert.deepEqual(h.repo.examples('company', 8), []);
  await h.tagger.stop();
});

test('a malformed present list withholds text, even when the legacy origin would be harmless', async () => {
  const h = rig();
  h.turn('ag_alpha', [
    said('private malformed list value', { origins: null, origin: 'other:local' }),
    said('private malformed list member', { origins: ['google-calendar:retained', {}, ''] }),
  ]);
  await h.tagger.drain();
  const prompt = h.calls[0]!.prompt;
  assert.doesNotMatch(prompt, /private malformed/);
  assert.match(prompt, /unverified origin line – withheld/);
  assert.match(prompt, /google-calendar line – withheld/);
  const [range] = h.repo.list('agent:ag_alpha');
  assert.deepEqual(range!.origins, [UNKNOWN_ORIGIN, 'google-calendar:retained']);
  h.tagger.learn(range!.id, 'hidden search');
  assert.deepEqual(h.repo.examples('company', 8), []);
  assert.doesNotMatch(h.repo.get(range!.id)!.keywords.join(' '), /hidden search/);
  await h.tagger.stop();
});

test('a range with Google data is never an example, and one that gains such data loses its examples', async () => {
  const h = rig();
  h.turn('ag_alpha', [said('balance the turntable')]);
  await h.tagger.drain();
  const [plain] = h.repo.list('agent:ag_alpha');
  h.tagger.learn(plain!.id, 'the scalloped clay border');
  assert.deepEqual(h.repo.examples('company', 8), [], 'unverified query text is not an example');
  h.repo.addExample(plain!.id, 'synthetic verified query', h.clock.now(), 10);
  assert.equal(h.repo.examples('company', 8).length, 1);
  assert.ok(h.repo.get(plain!.id)!.keywords.includes('the scalloped clay border'));

  h.turn('ag_alpha', [said('copied firing slots from the timetable', { origin: 'google-calendar:c1' })]);
  h.replies.push(answer([piece(1, 1, { piece: 'open' })]));
  await h.tagger.drain();
  assert.doesNotMatch(h.calls.at(-1)!.prompt, /SEARCHES THAT MISSED|synthetic verified query|the scalloped clay border/);
  assert.deepEqual(h.repo.examples('company', 8), []);
  h.tagger.learn(plain!.id, 'saffron glaze swatches');
  assert.deepEqual(h.repo.examples('company', 8), []);
  h.turn('ag_alpha', [said('sorted orange ceramic beads')]);
  await h.tagger.drain();
  assert.doesNotMatch(h.calls.at(-1)!.prompt, /SEARCHES THAT MISSED/);
  await h.tagger.stop();
});

test('status rows, which echo what the app holds elsewhere, never reach the model', async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'Please choose the amber glaze' });
  h.db.run(`INSERT INTO messages (id, conversation_id, seq, author_id, author_kind, kind, body, created_at)
    VALUES ('msg_echo', ?, 999, 'system', 'system', 'status', 'Waiting on the clay shipment', ?)`, [chat, h.clock.now()]);
  await h.tagger.drain();
  assert.ok(h.calls.some((call) => /Please choose the amber glaze/.test(newLines(call.prompt))));
  for (const call of h.calls) assert.doesNotMatch(call.prompt, /Waiting on the clay shipment/);
  await h.tagger.stop();
});

test('a removed message takes its range with it', async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  const sent = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'The blue tile belongs in the box' });
  await h.tagger.drain();
  assert.equal(h.repo.list(`chat:${chat}`).length, 1);
  h.chats.removeMessage(sent.id, HUMAN_ID);
  assert.equal(h.repo.list(`chat:${chat}`).length, 0);
  await h.tagger.stop();
});

test('a split part has its own stream and says who it was, with model and effort', async () => {
  const h = rig();
  h.db.run("INSERT INTO split_groups (id, agent_id, parent_run_id, thread, goal, created_at) VALUES ('sg_1', 'ag_alpha', 'run_0', 't', 'g', 0)");
  h.db.run("INSERT INTO splits (id, group_id, agent_id, idx, title, brief, created_at) VALUES ('sp_1', 'sg_1', 'ag_alpha', 1, 'Compare the painted paper pears', 'b', 0)");
  h.turn('ag_alpha', [said('found the uneven wheel')], { splitId: 'sp_1', model: 'codex:gpt-6.2-sol', effort: 'high' });
  await h.tagger.drain();
  const [range] = h.repo.list('part:sp_1');
  assert.equal(range!.by, 'part of Alpha · GPT-6.2-Sol · high');
  assert.equal(range!.agentId, 'ag_alpha');
  assert.equal(h.repo.list('agent:ag_alpha').length, 0);
  assert.match(h.calls[0]!.prompt, /STREAM: a split-part work log/);
  assert.doesNotMatch(h.calls[0]!.prompt, /Compare the painted paper pears|Alpha|found the uneven wheel/);
  await h.tagger.stop();
});

test("only the turns this PC ran are tagged: another PC's copies and calls made for its turns are not", async () => {
  const h = rig();
  h.turn('ag_alpha', [said('shaped a bowl on the remote wheel')], { engine: undefined, deviceId: 'dev_other' });
  h.turn('ag_alpha', [said('a call for the remote wheel turn')], { engine: undefined, origin: { source: 'pc:dev_other', label: 'fixture remote device' } });
  await h.tagger.drain();
  assert.equal(h.calls.length, 0);
  h.turn('ag_alpha', [said('a local wheel turn stopped before naming its engine')], { engine: undefined });
  await h.tagger.drain();
  assert.equal(h.calls.length, 1);
  assert.doesNotMatch(h.calls[0]!.prompt, /remote wheel/);
  await h.tagger.stop();
});

test('with no account the stretch waits; a call that keeps failing is skipped after three tries', async () => {
  const h = rig();
  h.turn('ag_alpha', [said('set down the paper pear')]);
  for (let i = 0; i < 4; i += 1) h.replies.push(new WorkforceError('unavailable', 'No account can answer now.'));
  for (let i = 0; i < 4; i += 1) await h.tagger.drain();
  assert.equal(h.calls.length, 4);
  assert.equal(h.repo.list('agent:ag_alpha').length, 0);
  await h.tagger.drain();
  assert.equal(h.repo.list('agent:ag_alpha').length, 1, 'tagged once an account answers');

  h.turn('ag_alpha', [said('set down the paper plum')]);
  for (let i = 0; i < 3; i += 1) h.replies.push(new Error('structured runner: broken'));
  for (let i = 0; i < 5; i += 1) await h.tagger.drain();
  assert.equal(h.calls.length, 5 + 3);
  assert.equal(h.repo.list('agent:ag_alpha').length, 1);
  await h.tagger.stop();
});

test('without an injected runner the tagger stays idle', async () => {
  let reads = 0;
  const h = rig({ started: false, scopeOf: () => { reads++; return 'company'; } });
  const held = h.make(false);
  held.start();
  h.turn('ag_alpha', [said('new work')]);
  h.clock.advance(HOUR);
  await held.tick();
  await held.drain();
  assert.equal(reads, 0);
  assert.deepEqual(h.kv.list('ranges'), []);
  assert.deepEqual(h.repo.list('agent:ag_alpha'), []);
  await held.stop();
});

test('a late insert with an old message or run item stays out of the fresh batch', async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  const earlier = h.clock.now() - HOUR;
  const message = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'Late copy' });
  h.db.run('UPDATE messages SET created_at = ? WHERE id = ?', [earlier, message.id]);
  const turn = h.turn('ag_alpha', [['tasks.add', {}]]);
  h.db.run('UPDATE run_items SET created_at = ? WHERE run_id = ?', [earlier, turn.id]);
  await h.tagger.drain();
  assert.equal(h.calls.length, 0);
  assert.deepEqual(h.repo.tags('company'), []);
  await h.tagger.stop();
});

test('only fresh chat and run events are tagged, even at the startup timestamp or with stale cursors', async () => {
  const h = rig({ started: false });
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  h.turn('ag_alpha', [['tasks.add', {}]]);
  const old = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'Earlier chat line' });
  h.journal.start({ id: 'in_flight', agentId: 'ag_alpha', trigger: 'message', engine: 'claude' });
  h.journal.item('in_flight', { kind: 'tool_call', name: 'chat.send', data: {} });
  h.kv.set('ranges', 'since', 0, 0);
  h.kv.set('ranges', 'live:agent:ag_alpha', [0, 0, 0], 0);
  h.kv.set('ranges', `live:chat:${chat}`, [0], 0);
  const stale = h.kv.list('ranges');

  h.tagger.start();
  await h.tagger.drain();
  h.bus.emit('message.updated', old);
  h.journal.finish('in_flight', { status: 'done' });
  await h.tagger.drain();
  assert.equal(h.calls.length, 0);

  const sent = h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body: 'Fresh chat line' });
  const fresh = h.turn('ag_alpha', [said('fresh turn')]);
  h.clock.advance(HOUR);
  await h.tagger.tick();
  assert.equal(h.calls.length, 2);
  assert.ok(h.calls.every((call) => call.allowPaid === false));
  const prompts = h.calls.map((call) => call.prompt).join('\n');
  assert.match(prompts, /Fresh chat line/);
  assert.match(prompts, /tasks\.update/);
  assert.doesNotMatch(prompts, /Earlier chat line|tasks\.add|chat\.send/);
  assert.deepEqual(h.repo.list(`chat:${chat}`).map((r) => [r.fromItem, r.toItem]), [[sent.id, sent.id]]);
  assert.deepEqual(h.repo.list('agent:ag_alpha').map((r) => [r.fromItem, r.toItem]), [[fresh.items[0]!.id, fresh.items[0]!.id]]);
  assert.deepEqual(h.repo.tags('company').map((tag) => [tag.name, tag.uses]), [['mosaics', 2]]);
  assert.deepEqual(h.kv.list('ranges'), stale);
  await h.tagger.stop();
});

test('a restart skips offline work and leaves the prior open range and its context behind', async () => {
  const h = rig();
  const chat = h.chats.create({ agentIds: ['ag_alpha'], createdBy: HUMAN_ID }).id;
  const send = (body: string) => h.chats.send({ conversationId: chat, authorId: HUMAN_ID, body });
  const prior = send('Prior session line');
  h.replies.push(answer([piece(1, 1, { gist: 'Prior session gist', tags: [{ name: 'prior topic', kind: 'topic' }] })]));
  await h.tagger.drain();
  await h.tagger.stop();
  send('Offline line');
  const next = h.make();
  next.start();
  h.clock.advance(HOUR);
  await next.tick();
  assert.equal(h.calls.length, 1);
  const fresh = send('Next session line');
  await next.drain();
  assert.equal(h.calls.length, 2);
  assert.match(h.calls[1]!.prompt, /Next session line/);
  assert.match(h.calls[1]!.prompt, /OPEN PIECE: none/);
  assert.doesNotMatch(h.calls[1]!.prompt, /Prior session|Offline line|prior topic/);
  assert.deepEqual(h.repo.list(`chat:${chat}`).map((r) => [r.fromItem, r.toItem]), [[prior.id, prior.id], [fresh.id, fresh.id]]);
  assert.deepEqual(h.kv.list('ranges'), []);
  await next.stop();
});
