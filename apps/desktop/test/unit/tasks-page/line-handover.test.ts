// The drafts that exist on the day the shared line ends (owner, 29.12.2026): one may be the only copy of what he dictated. After
// the update he finds it once, whatever this device and the PC each had of it, with a lost answer, a full device, a second page and
// a phone app that is still the old one.
// The rule itself: tasks/task-draft-store.test.ts. The phone's side: apps/android/test/phoneuse/DraftHandoverTest.java.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { TaskDraft } from '../../../src/shared/model/task-draft.ts';
import type { KeptLine } from '../../../src/ui/tasks/line-drafts.ts';

const { pc, rec, side, storage, wait } = await import('./line-rig.ts');
const { rpc } = await import('../../../src/ui/lib/rpc.ts');
type Side = ReturnType<typeof side>;

/** What the page of before left on this device: the words in the field, and the state it last had together with the PC. */
const kept = (at: TaskDraft, text: string, files: string[] = [], more: Partial<KeptLine> = {}) => {
  const kv = storage();
  kv.map.set('taskdraft:line', { key: 'line', at: 1, body: { text, attachments: files.map(rec) }, base: { store: at.store, rev: at.rev, body: { text: at.text, attachments: at.attachments } }, sent: [], ...more } satisfies KeptLine);
  return kv;
};
const meets = async (server: ReturnType<typeof pc>, kv = storage()) => {
  const here = side(server, kv);
  await here.sync.begin(); await wait(20);
  return here;
};
/** Every place he can find unsent words on this page: the row of this device, the line left on the PC, the entries. */
const shown = async (here: Side) => {
  const entries = await here.entries();
  const twin = (line: TaskDraft | undefined) => entries.some((entry) => entry.id === `line-${line?.store}-${line?.rev}`);
  return { own: here.row() ?? '', onPc: twin(here.field.onPc.peek()) ? '' : here.onPc() ?? '', entries: entries.map((entry) => entry.text) };
};

test('one text both had: it stands once, on the PC, on every page, with its recording', async () => {
  const server = pc(), line = server.put('Call the bank', ['take']);
  const here = await meets(server, kept(line, 'Call the bank', ['take'])), other = await meets(server);
  assert.deepEqual(await shown(here), { own: '', onPc: 'Call the bank', entries: [] });
  assert.deepEqual(await shown(other), { own: '', onPc: 'Call the bank', entries: [] });
  assert.deepEqual(here.field.onPc.peek()?.attachments.map((file) => file.fileId), ['take']);
  assert.equal(here.field.text.peek(), '', 'the field holds only what is written now');
  here.crash();
  const again = await meets(server, here.kv);
  assert.deepEqual(await shown(again), { own: '', onPc: 'Call the bank', entries: [] });
  again.crash(); other.crash();
});

test('written on here since: his newer words stay here and the older ones leave the PC', async () => {
  const server = pc(), line = server.put('Call the bank');
  const here = await meets(server, kept(line, 'Call the bank today'));
  assert.deepEqual([await shown(here), server.line.text], [{ own: 'Call the bank today', onPc: '', entries: [] }, '']);
  here.crash();
  const again = await meets(server, here.kv);
  assert.deepEqual([await shown(again), server.emptied], [{ own: 'Call the bank today', onPc: '', entries: [] }, 1]);
  again.crash();
});

test('sent or deleted elsewhere since: it does not come back; written on at both ends: he finds both', async () => {
  const gone = pc(), before = gone.put('Call the bank');
  gone.empty(before);
  const here = await meets(gone, kept(before, 'Call the bank'));
  assert.deepEqual(await shown(here), { own: '', onPc: '', entries: [] });
  const both = pc(), line = both.put('Call the bank');
  both.put('Call the bank at nine');
  const there = await meets(both, kept(line, 'Call the bank today'));
  assert.deepEqual(await shown(there), { own: 'Call the bank today', onPc: 'Call the bank at nine', entries: [] });
  here.crash(); there.crash();
});

test('words the PC never had stay here: another PC, a new PC, or a line this page never knew', async () => {
  const server = pc(), line = server.put('Buy milk');
  const elsewhere = await meets(server, kept({ ...line, store: 'another' }, 'Call the bank'));
  assert.deepEqual(await shown(elsewhere), { own: 'Call the bank', onPc: 'Buy milk', entries: [] });
  const fresh = await meets(pc(), kept(line, 'Call the bank'));
  assert.deepEqual(await shown(fresh), { own: 'Call the bank', onPc: '', entries: [] });
  const back = await meets(server, kept({ ...line, store: 'another' }, 'Buy milk', [], { others: [{ store: line.store, rev: line.rev, body: { text: 'Buy milk', attachments: [] } }] }));
  assert.deepEqual(await shown(back), { own: '', onPc: 'Buy milk', entries: [] }, 'it had been with this PC before the other');
  elsewhere.crash(); fresh.crash(); back.crash();
});

test('a save of before whose answer got lost counts as agreed: not twice', async () => {
  const server = pc(), before = server.put('Call'), line = server.put('Call the bank', [], 'mine');
  const here = await meets(server, kept(before, 'Call the bank', [], { sent: [{ id: 'mine', body: { text: 'Call the bank', attachments: [] } }] }));
  assert.deepEqual([await shown(here), server.line.rev], [{ own: '', onPc: 'Call the bank', entries: [] }, line.rev]);
  here.crash();
});

test('without the link it shows what it has; an answer that gets lost while it settles loses nothing and doubles nothing', async () => {
  const server = pc(), line = server.put('Call the bank');
  const here = side(server, kept(line, 'Call the bank today'));
  here.online(false);
  await here.sync.begin(); await wait(20);
  assert.equal((await shown(here)).own, 'Call the bank today');
  here.state.loseAnswers = 1;
  here.online(true); await wait(30);
  assert.deepEqual([(await shown(here)).own, server.line.text], ['Call the bank today', ''], 'emptied, but it did not hear so');
  here.crash();
  const again = await meets(server, here.kv);
  assert.deepEqual(await shown(again), { own: 'Call the bank today', onPc: '', entries: [] });
  again.crash();
});

test('a full device does not empty the PC\'s copy: that one may be the only one that lasts', async () => {
  const server = pc(), line = server.put('Call the bank');
  const kv = kept(line, 'Call the bank today');
  kv.fails = true;
  const here = await meets(server, kv);
  assert.deepEqual([here.row(), server.line.text], ['Call the bank today', 'Call the bank']);
  kv.fails = false;
  here.sync.news(); await wait(30);
  assert.deepEqual([here.row(), server.line.text], ['Call the bank today', '']);
  here.crash();
});

test('he changes, sends or takes a file out of the line on the PC: it becomes an entry here and leaves the PC, for every page', async (t) => {
  t.mock.method(rpc, 'call', async () => { throw new Error('nothing goes out here'); });
  const server = pc(), line = server.put('Call the bank', ['take', 'page']), id = `line-${line.store}-${line.rev}`;
  const here = await meets(server), other = await meets(server);
  await here.sync.removeFile(id, 'page');
  await here.sync.edit(id, 'Call the bank today'); await wait(20);
  const [entry] = await here.entries();
  assert.deepEqual([entry?.text, entry?.attachments.map((file) => file.fileId), entry?.refused], ['Call the bank today', ['take'], true], 'it waits for his send');
  assert.deepEqual([server.line.text, here.onPc(), other.onPc()], ['', undefined, undefined]);
  const next = server.put('Buy milk'); await wait(20);
  here.state.loseAnswers = 1;
  assert.equal(await here.sync.send(`line-${next.store}-${next.rev}`), true); await wait(20);
  const sent = (await here.entries()).find((one) => one.text === 'Buy milk');
  assert.deepEqual([sent?.id, sent?.refused], [`line-${next.store}-${next.rev}`, undefined], 'the id an old phone app gives the same line: one task of the two');
  here.crash(); other.crash();
});

test('he deletes it: gone for every page; changed there meanwhile: the newer words are shown, not deleted', async () => {
  const server = pc(), line = server.put('Call the bank');
  const here = await meets(server), other = await meets(server);
  other.online(false);
  await here.sync.remove(`line-${line.store}-${line.rev}`); await wait(20);
  assert.deepEqual([server.line.text, here.onPc()], ['', undefined]);
  other.online(true); await wait(20);
  assert.equal(other.onPc(), undefined);
  const seen = server.put('Buy milk'); await wait(20);
  server.ears.clear(); // the word of the change is still on its way
  server.put('Buy oat milk');
  await here.sync.remove(`line-${seen.store}-${seen.rev}`); await wait(30);
  assert.deepEqual([server.line.text, here.onPc()], ['Buy oat milk', 'Buy oat milk']);
  await here.sync.edit(`line-${server.line.store}-${server.line.rev}`, 'Buy oat milk today'); await wait(20);
  server.put('Buy bread');
  assert.deepEqual((await here.entries()).map((entry) => entry.text), ['Buy oat milk today']);
  here.crash(); other.crash();
});
