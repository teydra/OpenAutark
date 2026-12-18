// The memory budget as the runtime builds it (18.12.2026, compose/pc-memory.ts): this company's name in the ledger of all
// companies, its own number from the settings, and nothing written where there are no other companies.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { createPcMemory } from '../../../src/runtime/compose/pc-memory.ts';
import { MemoryReadings } from '../../../src/runtime/system/memory-reading.ts';
import { budgetOf } from '../../../src/runtime/system/pc-memory.ts';
import { tempDir } from '../store/helpers.ts';

type Args = Parameters<typeof createPcMemory>;

function compose(t: TestContext, data: string, companies: Args[1]['companies'], memoryGb = 0) {
  const s = {
    paths: { data }, settings: { get: () => ({ ai: { memoryGb } }) }, dispatcher: { activity: () => [] },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as Args[0];
  const supervisor = { leases: () => [], endListed: async () => 0 } as unknown as Args[1]['supervisor'];
  const memory = createPcMemory(s, { readings: new MemoryReadings({ platform: 'win32', now: () => 0 }), supervisor, companies });
  t.after(() => memory.stop());
  assert.equal(s.pcMemory, memory, 'shutdown finds it there');
  return memory;
}

test('each company writes its own file into the ledger beside the others, the first one under its own name', (t) => {
  const temp = tempDir();
  t.after(temp.cleanup);
  const companies = { first: path.join(temp.dir, 'Autark'), dir: path.join(temp.dir, 'Autark Companies') };
  compose(t, companies.first, companies);
  const memory = compose(t, path.join(companies.dir, 'company-3'), companies, 7);
  const ledger = path.join(companies.dir, '.memory');
  assert.deepEqual(readdirSync(ledger).sort(), ['company-3.json', 'first.json']);
  assert.equal(JSON.parse(readFileSync(path.join(ledger, 'company-3.json'), 'utf8')).pid, process.pid);
  assert.equal(memory.budget(), budgetOf(0, 7));
});

test('without other companies nothing is written and the budget still holds', (t) => {
  const temp = tempDir();
  t.after(temp.cleanup);
  const memory = compose(t, temp.dir, undefined, 5);
  memory.tell(new Map([['run_1', 0]]));
  assert.deepEqual(readdirSync(temp.dir), []);
  assert.equal(memory.budget(), budgetOf(0, 5));
});
