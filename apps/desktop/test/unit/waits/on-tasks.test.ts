// What a task watches is a wait of the one engine: what was saved before goes on after the update with its last value, a source that
// breaks is told once, a gate that says no keeps it closed and silent, a value that flickers is few messages, a pause holds it, and
// what was seen is kept only together with its wake.
// Owns: what all kinds have in common. Never: one kind's own rules (on-page, on-folder, on-phone, on-calls).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { noticeMailWatches } from '../../../src/runtime/waits/on/mail.ts';
import { listFolder } from '../../../src/runtime/waits/on/folder.ts';
import { newHookToken } from '../../../src/runtime/waits/on/hook.ts';
import { DevicesRepo } from '../../../src/runtime/devices/repo.ts';
import { giveTask } from '../../../src/runtime/tasks/give.ts';
import { record } from '../devices/sync-net.ts';
import { agent } from '../chat/harness.ts';
import { until } from './wake-rig.ts';
import { MINUTE, QUARTER, S9, out, secure, textOf, times, watchRig, withPhone } from './watch-rig.ts';

const SHOP = 'https://shop.example/tv';

test('tasks.save when: one source; the task keeps the setting and the engine a row; a bad source is refused', async (t) => {
  const r = watchRig(t, { fetchPage: async () => 'Preis 10' });
  const made = await r.save({ page: SHOP, part: 'Preis' });
  assert.ok(!made.isError, textOf(made));
  assert.match(out(made).watches, /the value after "Preis" on https:\/\/shop\.example\/tv changes/);
  assert.match(out(made).checks ?? '', /every 15 min/);
  const id = out(made).taskId;
  assert.deepEqual(r.s.tasks.get(id)!.ledger.watch?.on, { page: SHOP, part: 'Preis' });
  assert.deepEqual(r.row(id)?.on, { page: SHOP, part: 'Preis' });
  assert.deepEqual(r.list(), [], 'it stands on the task, not among what the agent set with wake.me');
  for (const [when, why] of [
    [{ page: 'https://a.example', folder: '/tmp' }, /one thing to watch/],
    [{ folder: 'relative/dir' }, /absolute/],
    [{ mail: {} }, /from.*subject/],
    [{ part: 'Preis' }, /one thing to watch/],
  ] as const) {
    const refused = await r.save(when);
    assert.equal(refused.isError, true, JSON.stringify(when));
    assert.match(textOf(refused), why);
  }
});

test('after the update: each kind goes on with what it had seen, and a change made meanwhile is told', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  writeFileSync(path.join(dir, 'old.pdf'), 'x');
  const had = await listFolder(dir);
  const r = watchRig(t, { fetchPage: async () => 'TV Preis: 999,00 €', quietMs: 1 });
  const phone = withPhone(r);
  phone.receive('n100', 100);
  phone.receive('n200', 200, { text: 'Are you coming?' });
  let [page, folder, notice, mail, hook, over] = ['', '', '', '', '', ''];
  await r.restart(() => {
    page = r.before({ page: SHOP, part: 'Preis:' }, (key) => ({ [`page:${key}`]: { value: '1.299,00 €' } }));
    folder = r.before({ folder: dir }, (key) => ({ [`folder:${key}`]: had }));
    notice = r.before({ notification: { from: 'anna' } }, (key) => ({ [`notice:${key}:${S9}`]: { since: 100 } }));
    mail = r.before({ mail: { from: 'telekom' } });
    hook = r.before({ hook: newHookToken() });
    over = r.before({ page: SHOP }, (key) => ({ [`page:${key}`]: { value: 'x' } }));
    r.s.tasks.finish(over, { status: 'done', summary: 'Done.' }, 'ag_ava');
    writeFileSync(path.join(dir, 'invoice.pdf'), 'new');
  });
  await r.pass(1);
  await until(() => r.told(folder) !== '');
  assert.match(r.told(page), /"1\.299,00 €" → "999,00 €"/);
  assert.match(r.told(folder), /added "invoice\.pdf"/);
  assert.match(r.told(notice), /What came: 1 notification .*\[key n200;/s);
  noticeMailWatches(r.s, 'app_mail', 'me@example.com', [{ from: 'no-reply@telekom.example', subject: 'Rechnung' }]);
  assert.match(r.told(mail), /What came: 1 message in me@example\.com/);
  assert.equal(r.s.waits!.watching('hook')[0]?.taskId, hook);
  assert.equal(r.row(over), undefined, 'a finished task watches nothing');
  assert.deepEqual(r.kv().list('watch'), [], 'nothing is left in the old place');

  await r.restart();
  await r.pass(QUARTER, MINUTE);
  for (const id of [page, folder, notice, mail]) assert.equal(times(r.told(id), 'What I watch'), 1, 'told once, also after the next start');
});

test('a source that breaks is told once after three looks, and not as a change; a change after it is told as before', async (t) => {
  let page: string | undefined = 'Preis 10';
  const r = watchRig(t, { fetchPage: async () => { if (page === undefined) throw new Error('the site said "no"'); return page; } });
  const id = await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  page = undefined;
  await r.pass(2 * QUARTER, QUARTER);
  assert.equal(r.told(), '', 'a failed look or two is nothing to hear of');
  await r.pass(QUARTER);
  assert.match(r.told(id), /^I can't see what I watch for "Tell me\." .*the value after "Preis" on https:\/\/shop\.example\/tv changes: it failed 3 times in a row.*the site said 'no'.*untrusted/);
  await r.pass(8 * QUARTER, QUARTER);
  assert.equal(times(r.told(id), 'I can\'t see'), 1, 'said once');
  page = 'Preis 5';
  await r.pass(QUARTER);
  assert.match(r.told(id), /"10" → "5"/, 'compared with what was seen before it broke');
});

test('a value that flickers: the first change at once, then ever more in one message, none of them lost', async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let moved = () => {};
  const r = watchRig(t, { quietMs: 1, watchFolder: (_folder, onChange) => { moved = onChange; return { close() {} }; } });
  const id = await r.set({ folder: dir });
  await r.pass(1);
  await until(() => r.row(id)?.value !== undefined);
  for (let n = 1; n <= 12; n++) {
    writeFileSync(path.join(dir, `f${n}.txt`), 'x');
    moved();
    await until(() => r.row(id)!.value!.includes(`f${n}.txt`));
    if (n === 1) assert.match(r.told(id), /added "f1\.txt"/);
    await r.pass(10_000);
  }
  await r.pass(QUARTER, MINUTE);
  const said = r.told(id);
  assert.ok(times(said, 'What I watch') <= 4, `12 changes in two minutes are few messages:\n${said}`);
  for (let n = 1; n <= 12; n++) assert.equal(times(said, `"f${n}.txt"`), 1, `f${n}.txt is told once`);
});

test('the gate says no: nothing is read, nothing is told; open again, it is compared with what was seen', async (t) => {
  const sites = new Set(['shop.example']);
  let [reads, price] = [0, '10'];
  const r = watchRig(t, { fetchPage: async () => { reads++; return `Preis ${price}`; } });
  secure(r, { sites });
  const id = await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  assert.equal(reads, 1);
  sites.clear();
  price = '5';
  await r.pass(5 * QUARTER, QUARTER);
  assert.deepEqual([reads, r.told()], [1, ''], 'closed: no request, and no failure to report');
  sites.add('shop.example');
  await r.pass(QUARTER);
  assert.match(r.told(id), /"10" → "5"/);
});

test('only the PC the agent works on looks; moved back, it goes on from what was seen here', async (t) => {
  let [reads, price] = [0, '10'];
  const r = watchRig(t, { fetchPage: async () => { reads++; return `Preis ${price}`; } });
  const ava = r.s.org.get('ag_ava')! as { deviceId?: string };
  const id = await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  new DevicesRepo(r.s.db).upsert(record('dev_far'));
  ava.deviceId = 'dev_far';
  const there = await r.set({ page: SHOP });
  price = '5';
  await r.pass(2 * QUARTER, MINUTE);
  assert.deepEqual([reads, r.told(), r.row(there)], [1, '', undefined]);
  ava.deviceId = undefined;
  await r.pass(QUARTER, MINUTE);
  assert.match(r.told(id), /"10" → "5"/);
  assert.equal(r.told(there), '', 'its first look here only keeps it');
  assert.ok(r.row(there)?.value);
});

test('a paused task rests; what changed meanwhile is told when it goes on; a finished one watches nothing more', async (t) => {
  let [reads, price] = [0, '10'];
  const r = watchRig(t, { fetchPage: async () => { reads++; return `Preis ${price}`; } });
  const id = await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  r.s.tasks.pause(id, 'human');
  price = '5';
  await r.pass(2 * QUARTER, QUARTER);
  assert.deepEqual([reads, r.told()], [1, '']);
  r.s.tasks.resume(id, 'human');
  await r.pass(QUARTER);
  assert.match(r.told(id), /"10" → "5"/);
  r.s.tasks.finish(id, { status: 'done', summary: 'Filed.' }, 'ag_ava');
  const before = reads;
  await r.pass(2 * QUARTER, QUARTER);
  assert.deepEqual([reads, r.row(id)], [before, undefined]);
});

test('handed on, the new owner is told, from what was seen before', async (t) => {
  let price = '10';
  const r = watchRig(t, { fetchPage: async () => `Preis ${price}` });
  r.org.add(agent('ag_bo', 'Bo'));
  const id = await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  giveTask(r.s.tasks as never, id, { kind: 'agent', id: 'ag_bo' }, 'ag_ava');
  price = '5';
  await r.pass(QUARTER);
  assert.match(r.s.wakes.list('ag_bo').map((wake) => wake.note).join('\n'), /"10" → "5"/);
  assert.equal(times(r.told(), 'What I watch'), 0);
});

/** The process dies, or the queue fails, before or right after the next wake is written. */
function dieOnce(r: ReturnType<typeof watchRig>, when: 'before' | 'after') {
  const queue = r.s.wakes;
  const real = queue.wake.bind(queue);
  queue.wake = (request) => { queue.wake = real; if (when === 'after') real(request); throw new Error('crash'); };
}

for (const when of ['before', 'after'] as const) test(`a crash ${when} the wake is written: what was seen is not kept, so it is seen again and told once`, async (t) => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'watch-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  let price = '10';
  const r = watchRig(t, { fetchPage: async () => `Preis ${price}`, quietMs: 1, watchFolder: () => ({ close() {} }) });
  const phone = withPhone(r);
  const page = await r.set({ page: SHOP, part: 'Preis' });
  await r.pass(1);
  price = '5';
  dieOnce(r, when);
  await r.pass(QUARTER);
  assert.equal(r.told(), '');
  await r.restart();
  await r.pass(1);
  await r.pass(QUARTER);
  assert.equal(times(r.told(page), '"10" → "5"'), 1);

  const notice = await r.set({ notification: { from: 'anna' } });
  await r.pass(1);
  phone.receive('n10', 10);
  dieOnce(r, when);
  await r.pass(MINUTE);
  assert.equal(r.told(notice), '');
  await r.pass(2 * MINUTE, MINUTE);
  assert.equal(times(r.told(notice), 'What came'), 1);

  const folder = await r.set({ folder: dir });
  await r.pass(1);
  await until(() => r.row(folder)?.value !== undefined);
  await r.restart(() => writeFileSync(path.join(dir, 'a.pdf'), '1'));
  dieOnce(r, when);
  await r.pass(1);
  await new Promise((resolve) => setTimeout(resolve, 100)); // the folder is listed on the real disk
  assert.equal(r.told(folder), '');
  await r.pass(MINUTE);
  await until(() => r.told(folder) !== '');
  await r.pass(MINUTE);
  assert.equal(times(r.told(folder), 'added "a.pdf"'), 1);
});
