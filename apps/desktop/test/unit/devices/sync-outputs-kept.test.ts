// The same bytes on two linked PCs, a tool's answer on one and somebody's file on the other (16.1.16): from the moment the other
// PC's card arrives the file is kept here for good, whichever name it then has (files/tool-outputs.ts cardCame). And the other
// side of it: a PC's own answers stay answers when their cards travel and come back. Real files, the sync's own rig.
// Owns: these assertions only.

import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import path from 'node:path';
import { Feed } from '../../../src/runtime/devices/sync/feed.ts';
import { POSITION_NS } from '../../../src/runtime/devices/sync/position.ts';
import type { Page } from '../../../src/runtime/devices/sync/serve.ts';
import { outputCleanup } from '../../../src/runtime/files/output-cleanup.ts';
import { Blobs } from '../../../src/runtime/files/store.ts';
import { isOutput, KEEP_MS, outputName } from '../../../src/runtime/files/tool-outputs.ts';
import { agent } from '../chat/harness.ts';
import { MemoryLogger } from '../fakes.ts';
import { tempDir } from '../store/helpers.ts';
import { link, makePc, Net, relink, settle, type Pc } from './sync-net.ts';

const LATER = Number.MAX_SAFE_INTEGER;
const bytes = (text: string) => new TextEncoder().encode(text);
const sha = (text: string) => createHash('sha256').update(text).digest('hex');

async function rig(t: TestContext) {
  const temp = tempDir('wf-outputs-kept-');
  t.after(() => temp.cleanup());
  const net = new Net();
  const a = makePc(net, 'dev_a'), b = makePc(net, 'dev_b');
  link(a, b);
  for (const pc of [a, b]) pc.h.org.add(agent('ag_mara', 'Mara', { deviceId: 'dev_b' }));
  const chat = a.h.chats.create({ agentIds: ['ag_mara'], createdBy: 'human' });
  await settle();
  net.up = false; // each test says when the two hear of each other
  const store = (pc: Pc) => new Blobs({ db: pc.h.db, blobs: path.join(temp.dir, pc.id), clock: pc.h.clock, log: new MemoryLogger() });
  const onA = store(a), onB = store(b);
  const cleanup = outputCleanup({
    db: b.h.db, clock: b.h.clock, settingsFile: path.join(temp.dir, 'settings.json'),
    files: { remove: (id, also) => onB.remove(id, also) },
    forget: (id) => new Feed(b.h.db, () => b.h.clock.now()).forget('files', id),
    notesKnown: () => true,
    keepsAll: () => false,
  });
  const pass = (ms: number) => { for (const pc of [a, b]) pc.h.clock.advance(ms); };
  return {
    net, a, b, onA, onB, pass,
    /** `to` takes what the other PC has for it. */
    meet: async (to: Pc) => { net.up = true; await to.sync.catchUp(to === a ? 'dev_b' : 'dev_a'); },
    say: (body: string) => a.h.chats.send({ conversationId: chat.id, authorId: 'human', body, attachments: [] }),
    /** A stores other files, so that what it stores next is newer than anything of B. */
    aGoesOn: async () => { for (let n = 0; n < 5; n++) await onA.put(bytes(`something else ${n}`), `else-${n}.txt`, 'text/plain'); },
    name: (pc: Pc, id: string) => pc.h.db.get<{ name: string }>('SELECT name FROM files WHERE id = ?', [id])?.name,
    marks: (pc: Pc, id: string) => pc.h.db.all<{ at: number }>('SELECT at FROM tool_outputs WHERE file_id = ?', [id]).map((row) => row.at),
    /** Whether B still has it, card and bytes, after its clean-up long after. */
    staysOnB: async (id: string) => {
      pass(300 * KEEP_MS);
      const removed = await cleanup.run(LATER);
      return removed === 0 && existsSync(onB.path(id)) && onB.get(id) !== undefined;
    },
  };
}

test('a tool\'s answer here, somebody\'s file on the other PC: with its card the file is kept here for good', async (t) => {
  const w = await rig(t);
  const id = sha('the same bytes');
  await w.onB.putOutput(bytes('the same bytes'), outputName('shell.exec'), '');
  assert.ok(isOutput(w.b.h.db, id));
  w.pass(60_000);
  await w.aGoesOn();
  await w.onA.put(bytes('the same bytes'), 'letter.txt', 'text/plain');
  await w.meet(w.b);
  assert.equal(w.name(w.b, id), 'letter.txt');
  assert.equal(isOutput(w.b.h.db, id), false);
  assert.ok(await w.staysOnB(id));
  assert.deepEqual(w.marks(w.b, id), [0]);
});

test('the same when the card here is the newer one, so that the other is not written', async (t) => {
  const w = await rig(t);
  const id = sha('the same bytes');
  await w.onA.put(bytes('the same bytes'), 'letter.txt', 'text/plain');
  w.pass(60_000);
  for (let n = 0; n < 20; n++) await w.onB.put(bytes(`B goes on ${n}`), `b-${n}.txt`, 'text/plain');
  await w.onB.putOutput(bytes('the same bytes'), outputName('shell.exec'), '');
  assert.ok(isOutput(w.b.h.db, id));
  await w.meet(w.b);
  assert.equal(w.name(w.b, id), outputName('shell.exec'), 'the card here stays');
  assert.deepEqual(w.marks(w.b, id), [0]);
  assert.ok(await w.staysOnB(id));
});

test('somebody\'s file here gets an answer\'s name from the other PC: a tool that gives the same bytes later does not make it an answer', async (t) => {
  const w = await rig(t);
  const id = sha('kept here');
  await w.onB.put(bytes('kept here'), 'notes.txt', 'text/plain');
  w.pass(60_000);
  await w.aGoesOn();
  // As an app of an earlier version has them: an answer's card without a mark, which goes to every PC.
  w.a.h.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, ?, ?)', [id, outputName('web.fetch'), 'text/plain', 9, w.a.h.clock.now()]);
  await w.meet(w.b);
  assert.equal(w.name(w.b, id), outputName('web.fetch'));
  await w.onB.putOutput(bytes('kept here'), outputName('web.fetch'), '');
  assert.equal(isOutput(w.b.h.db, id), false);
  assert.ok(await w.staysOnB(id));
});

test('a competing card retires a mark, and neither name alone gives a file one', async (t) => {
  const w = await rig(t);
  const [shell, web] = [outputName('shell.exec'), outputName('web.fetch')];
  const MARK = 5;
  const cases: Array<{ what: string; here: string; marked: boolean; came: string; mime?: string; later: number; marks: number[] }> = [
    { what: 'the same card of an answer', here: shell, marked: true, came: shell, later: 0, marks: [MARK] },
    { what: 'the same name and time but a different type', here: shell, marked: true, came: shell, mime: 'text/html', later: 0, marks: [0] },
    { what: 'the same name, written at another time', here: shell, marked: true, came: shell, later: 1, marks: [0] },
    { what: 'an answer under any name, by its mark alone', here: 'a.txt', marked: true, came: 'b.txt', later: 1, marks: [0] },
    { what: 'an answer from before the marks, by its name here', here: shell, marked: false, came: 'b.txt', later: 1, marks: [] },
    { what: 'an answer over there, by the name that came', here: 'a.txt', marked: false, came: web, later: 1, marks: [] },
    { what: 'two files of somebody', here: 'a.txt', marked: false, came: 'b.txt', later: 1, marks: [] },
  ];
  const at = w.b.h.clock.now();
  const card = (pc: Pc, what: string, name: string, created: number, mime = 'text/plain') =>
    pc.h.db.run('INSERT INTO files (id, name, mime, size, created_at) VALUES (?, ?, ?, 1, ?)', [sha(what), name, mime, created]);
  for (const { what, here, marked } of cases) {
    card(w.b, what, here, at);
    if (marked) w.b.h.db.run("INSERT INTO tool_outputs (file_id, item_id, at) VALUES (?, '', ?)", [sha(what), MARK]);
  }
  w.pass(60_000);
  await w.aGoesOn();
  for (const { what, came, later, mime } of cases) card(w.a, what, came, at + later, mime);
  await w.meet(w.b);
  assert.deepEqual(cases.map(({ what }) => [what, w.name(w.b, sha(what))]), cases.map(({ what, came }) => [what, came]), 'each card arrived');
  assert.deepEqual(cases.map(({ what }) => [what, w.marks(w.b, sha(what))]), cases.map(({ what, marks }) => [what, marks]));
});

test('an answer whose card went to the other PC and comes back is still only an answer, and none there', async (t) => {
  const w = await rig(t);
  const back = (net: Net) => net.calls.filter((call) => call.method === 'rows' && call.from === 'dev_b')
    .flatMap((call) => (call.params as Page).rows.filter((row) => row.k === 'files').map((row) => row.id));
  const id = sha('an answer on A');
  await w.onA.putOutput(bytes('an answer on A'), outputName('shell.exec'), '');
  w.say(`the full text is ${id}`);
  await w.meet(w.b);
  assert.equal(w.name(w.b, id), outputName('shell.exec'), 'the message brought its card');
  assert.deepEqual(w.marks(w.b, id), [], 'B has a card and says nothing about it');
  // A begins with B from the first line, as after a lost position: every card B has comes, its own too.
  w.net.calls.length = 0;
  w.a.h.db.run('DELETE FROM kv WHERE ns = ?', [POSITION_NS]);
  w.a.restart();
  relink(w.net);
  await settle();
  await w.meet(w.a);
  assert.ok(back(w.net).includes(id), 'it did come back');
  assert.ok(isOutput(w.a.h.db, id));
  assert.equal(w.marks(w.a, id).includes(0), false);
});
