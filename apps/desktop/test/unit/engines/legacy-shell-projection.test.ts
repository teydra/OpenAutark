// 0.3.19, the masked engine shell: no path that turns the ledger back into model context replays an old native shell or an
// unmarked script aggregate – the Codex and Claude rebuilds, the text history, the carried trace, the automatic lean
// marks, the journal originals, context.restore, the ledger view/trace and context.fold. A managed
// shell.exec call is kept. Ported from the reviewed draft's fixture tests (fixture-tests/projection.test.mjs), unchanged in
// substance; the row mark that lets a marked script replay is covered in context/ledger-code-mode.test.ts.
// Owns: these assertions only. Never: a real key or a real transcript.
import { unbound } from '../context/restore-fixture.ts';
import { test } from 'node:test';
import { outputProof } from '../../../src/runtime/tools/outputs.ts';
import assert from 'node:assert/strict';
import { memoryDb } from '../store/helpers.ts';
import { historyText } from '../../../src/runtime/agents/history-text.ts';
import { carriedCalls } from '../../../src/runtime/context/ledger/marks.ts';
import { leanMarks } from '../../../src/runtime/context/ledger/window.ts';
import { responseItems } from '../../../src/runtime/engines/codex/rebuild.ts';
import { transcriptMessages } from '../../../src/runtime/engines/claude/transcript.ts';
import { ContextLedgerService } from '../../../src/runtime/context/ledger/service.ts';
import { restoreItems } from '../../../src/runtime/context/ledger/restore.ts';
import { foldContext } from '../../../src/runtime/context/ledger/fold.ts';

const unrelated = {
  itemId: 't5', runId: 'past', role: 'tool', kind: 'tool', state: 'keep', origin: { engine: 'codex' }, text: 'managed sample',
  call: { name: 'shell.exec', callId: 'tool_fixture', args: { command: 'ordinary managed argument' }, output: 'managed sample' },
};
const old = [
  { name: 'Bash', engine: 'claude' },
  { name: 'PowerShell', engine: 'claude' },
  { name: 'shell', engine: 'codex' },
  { name: 'exec', engine: 'codex' },
  { name: 'wait', engine: undefined },
].map(({ name, engine }, i) => ({
  ...unrelated, itemId: `t${i + 10}`, origin: { engine }, text: 'historical output sample', call: {
    name, callId: `old_${i}`, own: true, args: { source: 'historical input sample', command: 'historical input sample' },
    output: 'historical output sample\n'.repeat(100),
  },
}));
const entries = [...old, unrelated];
const ledger = { view: () => entries, traceView: () => entries };
const svc = { ledger, log: { warn() {}, debug() {} } };
const options = { accountId: 'fixture', model: 'fixture', platform: 'win32', offered: new Set(['shell.exec']) };

for (const [name, render] of [['Codex', responseItems], ['Claude', transcriptMessages]] as const) {
  test(`${name} rebuild drops native commands and unproven script output; keeps managed calls`, () => {
    const out = JSON.stringify((render as (items: never, target: never) => unknown)(entries as never, options as never));
    assert.doesNotMatch(out, /historical (input|output) sample/);
    assert.match(out, /omitted: 5/);
    assert.match(out, /managed sample/);
  });
}

test('the text history never carries old native calls or unknown script aggregates', () => {
  const out = historyText(svc as never, 'agent', 'thread', 9999) ?? '';
  assert.doesNotMatch(out, /historical (input|output) sample/);
  assert.match(out, /omitted: 1/);
  assert.match(out, /managed sample/);
});

test('the carried trace leaves out legacy native calls and unknown aggregates', () => {
  const out = carriedCalls(svc as never, 'agent', 'thread', 'now');
  assert.deepEqual(out.map((call) => call.tool), ['shell.exec']);
  assert.match(out[0].output ?? '', /managed sample/);
});

test('automatic lean marks cannot persist a legacy excerpt', () => {
  const marks = leanMarks(entries as never, { runs: new Set(), pinned: new Set() } as never);
  assert.equal(marks.length, old.length);
  assert.ok(marks.every((mark) => /omitted: 1/.test(mark.text ?? '')));
  assert.doesNotMatch(JSON.stringify(marks), /historical (input|output) sample/);
});

const unnamedNotice = '[Earlier tool result withheld. Its authorization cannot be verified.]';

type Fixture = { services: Record<string, unknown> & { ledger: ContextLedgerService }; opened: () => number; restored: () => string[] | undefined };

async function originalsFixture(fn: (f: Fixture) => unknown): Promise<void> {
  const db = memoryDb();
  try {
    db.exec(`INSERT INTO conversations (id, title, created_by, created_at, updated_at) VALUES ('source', 'Fixture', 'human', 1, 1);
      INSERT INTO members (conversation_id, member_id, kind, joined_at) VALUES ('source','agent','agent',1)`);
    const journal = db.raw.prepare('INSERT INTO run_items(id, run_id, kind, name, seq, data, created_at) VALUES (?, ?, ?, ?, ?, ?, 1)');
    let order = 0;
    const insert = (id: string, resultName: string | null, callName: string | null, { origin = 'codex' as string | null, pruned = false, missing = false, blob = false, state = 'keep' } = {}) => {
      const safe = callName === 'shell.exec';
      const prefix = safe ? 'managed' : 'archived';
      const run = `r${id}`;
      db.run("INSERT INTO runs (id, agent_id, conversation_id, trigger, status) VALUES (?, 'agent', 'source', 'message', 'done')", [run]);
      const callId = id === 't6' || id === 't7' ? `sc_fixture_${id}` : `call${id}`;
      if (!missing) {
        journal.run(callId, run, 'tool_call', callName, 1, JSON.stringify({ callId, args: { sample: `${prefix} argument` }, own: !safe }));
        journal.run(`result${id}`, run, 'tool_result', resultName, 2, JSON.stringify({ callId, output: `${prefix} body`, ...(safe ? { outputProof: outputProof([`${prefix} body`]) } : {}), ...(blob ? { outputBlob: 'a'.repeat(64) } : {}) }));
      }
      db.run(`INSERT INTO context_items (agent_id, conversation_id, item_id, run_id, kind, "order", created_at, tokens,
          title, state, condensed, origin_engine, ref, applied, bytes, pruned_at)
        VALUES ('agent','thread',?,?,'tool',?,1,500,?,?,?,?,?,'keep',50,?)`,
        [id, run, ++order, `${prefix} title`, state, `${prefix} summary`, origin, `item:result${id}`, pruned ? 2 : null]);
    };
    insert('t1', 'shell', 'shell', { blob: true });
    insert('t2', null, 'PowerShell', { origin: 'claude', state: 'condensed' });
    insert('t3', 'wait', 'wait', { origin: null, pruned: true });
    insert('t4', null, null, { missing: true, state: 'condensed' });
    insert('t5', 'shell.exec', 'shell.exec');
    // The real trace query selects only sc_ calls. Keep the ordinary t5 control too.
    insert('t6', 'shell.exec', 'shell.exec');
    insert('t7', null, 'PowerShell', { origin: 'claude', blob: true });
    // Observe both sides, including SQLite JSON expressions and ledger words.
    let unnamedReads = 0;
    db.raw.function('observe_read', { deterministic: true }, (run, value) => {
      if (run === 'rt2' || run === 'rt7') unnamedReads++;
      return value;
    });
    for (const [table, column] of [['run_items', 'data'], ['context_items', 'title'], ['context_items', 'condensed']]) {
      db.exec(`ALTER TABLE ${table} RENAME COLUMN ${column} TO stored_${column};
        ALTER TABLE ${table} ADD COLUMN ${column} TEXT GENERATED ALWAYS AS (observe_read(run_id, stored_${column})) VIRTUAL`);
    }
    unnamedReads = 0;
    let opened = 0;
    let restored: string[] | undefined;
    const services = { db, files: { path() { opened++; throw Error('fixture output blob unavailable'); } }, chats: {}, log: { warn() {}, debug() {} } } as unknown as Record<string, unknown> & { ledger: ContextLedgerService };
    services.ledger = new ContextLedgerService({ services: () => services as never });
    services.ledger.mark = ((_agent: string, _thread: string, marks: Array<{ itemId: string }>) => { restored = marks.map((mark) => mark.itemId); }) as never;
    await fn({ services, opened: () => opened, restored: () => restored });
    assert.equal(unnamedReads, 0, 'neither payload of the unnamed pair was opened');
  } finally { db.close(); }
}

test('journal originals withhold native shell and aggregate text before touching blobs or arguments', () => originalsFixture(({ services: { ledger }, opened }) => {
  assert.equal(ledger.original('agent', 'thread', 't4'), undefined, 'no journal evidence');
  for (const id of ['t1', 't2', 't3', 't7']) {
    const original = ledger.original('agent', 'thread', id)!;
    if (id === 't2' || id === 't7') assert.equal(original.text, unnamedNotice);
    else assert.match(original.text, /omitted/);
    assert.doesNotMatch(original.text, /archived/);
    assert.deepEqual([original.pruned, original.withheld, original.args], [true, 'blocked', undefined]);
  }
  assert.equal(opened(), 0, 'a withheld output blob is never opened');
  assert.match(ledger.original('agent', 'thread', 't5')!.text, /managed body/);
  assert.match(ledger.original('agent', 'thread', 't5')!.args ?? '', /managed argument/);
}));

test('context.restore and the ledger item list no longer reproduce old titles or condensed text', () => originalsFixture(({ services, opened, restored }) => {
  const items = services.ledger.items('agent', 'thread');
  assert.ok(!items.some(item => item.itemId === 't4'));
  assert.doesNotMatch(JSON.stringify(items), /archived/);
  assert.match(JSON.stringify(items), /managed title/);
  const text = restoreItems(unbound(services as never, 'agent', 'thread'), { ids: ['t1', 't2', 't3', 't4', 't5'] });
  assert.doesNotMatch(text, /archived|original is gone/);
  assert.match(text, /No such item in my context: t1, t2, t3, t4, t5/);
  assert.doesNotMatch(text, /managed body|managed title/);
  assert.equal(restored(), undefined);
  assert.equal(opened(), 0);
}));

test('the ledger view and trace never emit legacy args, condensed excerpts or bodies', () => originalsFixture(({ services: { ledger }, opened }) => {
  for (const view of [ledger.view('agent', 'thread'), ledger.traceView('agent', 'thread', 20)]) {
    const output = JSON.stringify(view);
    assert.doesNotMatch(output, /archived/);
    assert.match(output, /managed body/);
    assert.ok(!view.some(row => row.itemId === 't4'), 'no fallback for a missing journal row');
  }
  assert.equal(opened(), 0);
}));

test('context.fold gives only a notice for an old native result and never condenses it', async () => {
  await originalsFixture(async ({ services, opened }) => {
    services.runs = { list: () => [{ id: 'run_new', startedAt: 10 }, { id: 'run_old', startedAt: 1, endedAt: 5 }] };
    const out = foldContext(services as never, { agentId: 'agent', thread: 'thread', runId: 'run_fold' }, { condense: [{ id: 't2', text: 'what the shell printed' }] });
    assert.equal(out.split('\n')[0], `left as they are: t2 (${unnamedNotice})`);
    assert.doesNotMatch(out, /archived|original is gone/);
    assert.equal(opened(), 0);
  });
});
