// The memory budget as the runtime builds it (18.12.2026, compose/pc-memory.ts): this company's name in the ledger of all
// companies, the automatic budget of this PC, and nothing written where there are no other companies; the queue of heavy
// commands on this PC's real readings (23.12.2026: it called a reading that does not exist, and no build started).
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import { totalmem } from 'node:os';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createPcMemory } from '../../../src/runtime/compose/pc-memory.ts';
import { MemoryReadings } from '../../../src/runtime/system/memory-reading.ts';
import { budgetOf } from '../../../src/runtime/system/pc-memory.ts';
import { tempDir } from '../store/helpers.ts';

type Args = Parameters<typeof createPcMemory>;

function compose(t: TestContext, data: string, companies: Args[1]['companies'], readings = new MemoryReadings({ platform: 'win32', now: () => 0 })) {
  const s = {
    paths: { data }, dispatcher: { activity: () => [] },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as Args[0];
  const supervisor = { leases: () => [], endListed: async () => 0 } as unknown as Args[1]['supervisor'];
  const memory = createPcMemory(s, { readings, supervisor, companies });
  t.after(() => memory.stop());
  assert.equal(s.pcMemory, memory, 'shutdown finds it there');
  return Object.assign(memory, { heavyCommands: s.heavyCommands! });
}

test('each company writes its own file into the ledger beside the others, the first one under its own name', (t) => {
  const temp = tempDir();
  t.after(temp.cleanup);
  const companies = { first: path.join(temp.dir, 'Autark'), dir: path.join(temp.dir, 'Autark Companies') };
  compose(t, companies.first, companies);
  const memory = compose(t, path.join(companies.dir, 'company-3'), companies);
  const ledger = path.join(companies.dir, '.memory');
  assert.deepEqual(readdirSync(ledger).sort(), ['company-3.json', 'first.json']);
  assert.equal(JSON.parse(readFileSync(path.join(ledger, 'company-3.json'), 'utf8')).pid, process.pid);
  assert.equal(memory.budget, budgetOf(totalmem()));
});

test('without other companies nothing is written and the budget still holds', (t) => {
  const temp = tempDir();
  t.after(temp.cleanup);
  const memory = compose(t, temp.dir, undefined);
  memory.tell(new Map([['run_1', 0]]));
  assert.deepEqual(readdirSync(temp.dir), []);
  assert.equal(memory.budget, budgetOf(totalmem()));
});

test('heavy commands of two companies start by the readings of this PC and see each other in the ledger', async (t) => {
  const temp = tempDir();
  t.after(temp.cleanup);
  const companies = { first: path.join(temp.dir, 'Autark'), dir: path.join(temp.dir, 'Autark Companies') };
  const MIB = 1024 ** 2;
  const pc = { ram: 8192, commit: 12_288 };
  const readings = () => new MemoryReadings({ platform: 'win32', now: () => Date.now(), freemem: () => pc.ram * MIB, info: async () => ({ totalKb: 0, freeKb: 0, swapTotalKb: 32_768 * 1024, swapFreeKb: pc.commit * 1024 }) });
  const signal = new AbortController().signal;
  const one = compose(t, companies.first, companies, readings()).heavyCommands;
  const first = one.enter({ signal });
  assert.ok(first.release, 'with memory to spare it starts at once');
  const entry = JSON.parse(readFileSync(path.join(companies.dir, '.memory', 'first.json'), 'utf8'));
  assert.equal(entry.heavy.length, 1, 'the other companies can see it');
  pc.commit = 3072; // below the mark of 4 GiB: the readings now hold a second one back
  const low = readings(); low.commit(); await new Promise((resolve) => setImmediate(resolve));
  const two = compose(t, path.join(companies.dir, 'company-3'), companies, low);
  assert.equal(low.commit(), 3072 * MIB);
  const alone = two.heavyCommands.enter({ signal });
  assert.ok(alone.release, 'both companies live in this one process here, so the ledger skips the other: nothing heavy is at work');
  const next = two.heavyCommands.enter({ signal });
  assert.equal(next.release, undefined, 'a second one waits');
  alone.release();
  assert.ok(await next.wait, 'and starts when the first ends');
});
