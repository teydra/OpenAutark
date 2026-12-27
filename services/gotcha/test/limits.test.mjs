// The database of the tests refuses what D1 refuses. On 25 December 2026 a statement with six SELECTs passed every test and failed at Cloudflare.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fakeD1 } from './fakes.mjs';

const db = fakeD1('public'), ask = async (sql, ...values) => db.prepare(sql).bind(...values).all();
const selects = (n) => Array(n).fill('SELECT 1').join(' UNION ALL '), list = (n, x) => Array(n).fill(x).join(', ');

test('five SELECTs in one statement pass, a sixth is refused', async () => {
  assert.equal((await ask(selects(5))).results.length, 5);
  await assert.rejects(ask(selects(6)), /too many terms in compound SELECT/);
});

test('columns, arguments, a pattern, the length of a statement and of a value end where D1 ends', async () => {
  await ask(`SELECT ${list(100, '1')}`);
  await assert.rejects(ask(`SELECT ${list(101, '1')}`), /too many columns/);
  await assert.rejects(ask(`SELECT max(${list(128, '1')})`), /too many arguments/);
  await ask('SELECT 1 LIKE ?', 'a'.repeat(50));
  await assert.rejects(ask('SELECT 1 LIKE ?', 'a'.repeat(51)), /pattern too complex/);
  await assert.rejects(ask(`SELECT '${'a'.repeat(100_000)}'`), /too (big|large)|too long/i);
  await assert.rejects(ask('SELECT ? AS a', 'a'.repeat(2_000_001)), /too big/);
  await assert.rejects(ask(`SELECT ${list(50, '?')}, ${list(51, '?')}`, ...Array(101).fill(1)), /too many values/);
});
