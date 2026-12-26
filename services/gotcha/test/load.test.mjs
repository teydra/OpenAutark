// Every file of src can be the first one that is loaded. A ring of imports that reads a value too early fails here at once.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { Worker } from 'node:worker_threads';

const dir = new URL('../src/', import.meta.url);
/** A thread of its own starts without any loaded file, like a fresh process, only faster. */
const alone = (file) => new Promise((done) => {
  const w = new Worker(`import(${JSON.stringify(new URL(file, dir).href)}).catch((e) => { throw e; })`, { eval: true });
  w.once('error', (e) => done(`${file}: ${e.message}`));
  w.once('exit', () => done(''));
});

test('each file of src loads on its own', async () => {
  const wrong = [];
  for (const file of readdirSync(dir).filter((f) => f.endsWith('.mjs'))) wrong.push(await alone(file));
  assert.deepEqual(wrong.filter(Boolean), []);
});