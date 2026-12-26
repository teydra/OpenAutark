// What an agent enters, at the desk alone: which requests a line of the person counts for, how often, and what stands after a wrong
// one. The same with whole devices: join-agent.test.ts.

import assert from 'node:assert/strict';
import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { Tries } from '../../../src/runtime/person/join/tries.ts';
import type { SaidLine } from '../../../src/runtime/person/said.ts';
import { asks, clockOf, comes, ended, first, guesses, holds, someKey, talks, types, word, type DeskRig } from './join-rig.ts';
import { until } from './homes.ts';
import { pc } from './pcs.ts';

/** The person says something now; what asks later came after it. */
function says(rig: DeskRig): SaidLine {
  rig.time.run(1);
  const line: SaidLine = { at: rig.time.at, body: '' };
  rig.time.run(1);
  return line;
}
const agent = (rig: DeskRig, digits: string, line: SaidLine, ready?: Promise<unknown>) => types(rig, digits, ready, line);
/** What another start of this PC finds on its disk. */
const later = (rig: DeskRig) => new Tries(path.join(rig.pc.dir, 'tries'), clockOf(rig.time));
/** Somebody asks, the person says digits that are not its own, and the agent enters them. */
async function wrongly(rig: DeskRig): Promise<unknown> {
  const one = await asks(rig, { digits: '11' });
  await holds(rig, 1);
  const answer = await agent(rig, '47', says(rig));
  assert.equal(guesses(one), 1);
  return answer;
}

test('of two that ask, a line is tried on the one that asked before it, and the other keeps waiting', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { in: come } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  const line = says(rig);
  const stranger = await asks(rig, { digits: '47' });
  await holds(rig, 2);
  const entered = await agent(rig, '47', line, come) as { ok?: true; key?: string };
  assert.equal(entered.key, phone.me);
  assert.deepEqual([guesses(stranger), stranger.over, rig.desk.state()?.count], [0, false, 1]);
});

test('"Remind me in 15 minutes", and then somebody asks and shows 15: nothing is tried, at the same moment neither', async (t) => {
  const rig = await first(t);
  const line = says(rig);
  const sly = await asks(rig, { digits: '15' });
  await holds(rig, 1);
  assert.deepEqual(await agent(rig, '15', line), { no: 'unsaid' });
  assert.deepEqual(await agent(rig, '15', { at: rig.time.at, body: '' }), { no: 'unsaid' });
  assert.deepEqual([guesses(sly), sly.over, rig.tries.onlyTyped], [0, false, false]);
});

test('a request that comes by the other way too is as old as it was', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const { asker } = await comes(phone, rig, { digits: '47' });
  await holds(rig, 1);
  const line = says(rig);
  const [mine, theirs] = talks();
  mine.hear({ word: () => {}, end: () => {} });
  rig.desk.hear({ talk: theirs, ...asker.sent, address: '192.168.1.20' });
  assert.equal(await ended(asker), 'taken');
  assert.deepEqual(await agent(rig, '48', line), { no: 'no-match' }, 'it was tried');
});

test('a line is good for one try, also for two calls at once', async (t) => {
  const rig = await first(t);
  const phone = await pc(t, 'phone');
  const near = await asks(rig, { digits: '12', address: '192.168.1.66' });
  const { in: come } = await comes(phone, rig, { digits: '47', scanned: rig.desk.openCode().value });
  await until('the scan is held', () => rig.desk.state()?.scanned);
  const line = says(rig);
  let answer: unknown;
  const one = agent(rig, '47', line, come);
  void rig.desk.agentEnters('12', line).then((two) => { answer = two; });
  assert.equal((await one as { ok?: true }).ok, true);
  assert.deepEqual(await until('the second answer', () => answer), { no: 'unsaid' });
  assert.deepEqual([guesses(near), near.over, line.used], [0, false, true]);
});

test('an entry that tried nothing leaves the line as it was: nobody asks, the places are full, a scan was cut off', async (t) => {
  const rig = await first(t);
  const early = says(rig);
  assert.deepEqual(await agent(rig, '47', early), { no: 'none' });
  assert.equal(early.used, undefined);
  for (const digits of ['11', '12', '13']) await asks(rig, { digits });
  await until('one was refused', () => rig.desk.state()?.full);
  const line = says(rig);
  assert.deepEqual(await agent(rig, '47', line), { no: 'full' });
  const scan = await asks(rig, { digits: '47', scanned: rig.desk.openCode().value });
  await word(scan, 'here');
  scan.talk.end();
  await until('it is gone', () => !rig.desk.state()?.scanned);
  assert.deepEqual(await agent(rig, '47', line), { no: 'scan' });
  assert.deepEqual([line.used, rig.tries.onlyTyped], [undefined, false]);
});

test('nobody could be answered at all: the line is still good, and agents may go on', async (t) => {
  const rig = await first(t);
  await asks(rig, { more: { ask: { key: someKey(), request: Buffer.alloc(16, 7).toString('base64url'), y: Buffer.alloc(32).toString('base64url') } } });
  await holds(rig, 1);
  const line = says(rig);
  assert.deepEqual(await agent(rig, '47', line), { no: 'none' });
  assert.deepEqual([line.used, rig.tries.onlyTyped], [undefined, false]);
});

test('after a wrong entry of an agent nothing it brings is tried, whatever happens here, until the person typed two digits', async (t) => {
  const rig = await first(t);
  assert.deepEqual(await wrongly(rig), { no: 'no-match' });
  const own = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  const refused = async (when: string) => assert.deepEqual(await agent(rig, '47', says(rig)), { no: 'typed' }, when);
  await refused('the next one');
  rig.desk.openCode();
  await refused('the code was opened');
  rig.desk.listed();
  await refused('the list changed');
  assert.equal(later(rig).onlyTyped, true, 'after a restart');
  assert.deepEqual([guesses(own), own.over], [0, false]);
  assert.deepEqual(await types(rig, '48'), { no: 'no-match' }, 'the person types, wrong as well');
  assert.equal(later(rig).onlyTyped, false);
  await asks(rig, { digits: '11' });
  await holds(rig, 1);
  assert.notEqual((await agent(rig, '47', says(rig)) as { no: string }).no, 'typed', 'and an agent has one try again');
  assert.equal(later(rig).onlyTyped, true);
});

test('the person types two digits while nobody asks: agents may enter again', async (t) => {
  const rig = await first(t);
  await wrongly(rig);
  assert.deepEqual(await rig.desk.enter('47'), { no: 'none' });
  assert.equal(later(rig).onlyTyped, false);
});

test('two right proofs for what an agent entered were a wrong entry too, and so is a third one that points to the code', async (t) => {
  const rig = await first(t);
  const lucky = [await asks(rig, { digits: '47' }), await asks(rig, { digits: '47' })];
  await holds(rig, 2);
  assert.deepEqual(await agent(rig, '47', says(rig), Promise.all(lucky.map((one) => one.prove()))), { no: 'two' });
  assert.equal(rig.tries.onlyTyped, true);
  const other = await first(t, 'tower');
  for (let i = 0; i < 2; i++) { await asks(other, { digits: '11' }); await holds(other, 1); await types(other, '47'); }
  assert.deepEqual(await wrongly(other), { no: 'scan' });
  assert.equal(other.tries.onlyTyped, true);
});

test('an agent let one in: the next one that asks needs a new line, and no more', async (t) => {
  const rig = await first(t);
  for (const [name, digits] of [['phone', '47'], ['tablet', '48']] as const) {
    const { in: come } = await comes(await pc(t, name), rig, { digits });
    await holds(rig, 1);
    assert.equal((await agent(rig, digits, says(rig), come) as { ok?: true }).ok, true);
    assert.equal(later(rig).onlyTyped, false);
  }
});

test('the mark is written before the digits touch the proof; a disk that cannot be read lets no agent enter', async (t) => {
  const rig = await first(t);
  const file = path.join(rig.pc.dir, 'tries');
  const one = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  const done = rig.desk.agentEnters('48', says(rig));
  await word(one, 'answer');
  assert.equal(later(rig).onlyTyped, true, 'switched off now, it would stand');
  one.talk.end();
  assert.deepEqual(await done, { no: 'no-match' });
  const next = await asks(rig, { digits: '47' });
  await holds(rig, 1);
  rmSync(file, { recursive: true, force: true });
  mkdirSync(path.join(file, 'in-the-way'), { recursive: true });
  const line = says(rig);
  assert.deepEqual(await rig.desk.agentEnters('47', line), { no: 'typed' });
  assert.deepEqual([guesses(next), line.used], [0, undefined]);
  rmSync(file, { recursive: true });
});

test('what is no pair of digits is no entry, by an agent neither', async (t) => {
  const rig = await first(t);
  await assert.rejects(rig.desk.agentEnters('4 7', says(rig)), /two digits/);
});
