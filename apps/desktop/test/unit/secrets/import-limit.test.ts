import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import { test, type TestContext } from 'node:test';
import { parseExport } from '../../../src/runtime/secrets/import-parse.ts';
import { secretTools } from '../../../src/runtime/tools/builtin/secrets.ts';
import type { ToolContext } from '../../../src/runtime/tools/types.ts';

const header = 'name,url,username,password,note\r\n';
const row = 'sample,,user,invented,\r\n';
// Repeated logins exercise the whole row count with just one mock write.
const atLimit = header + 'sample,,user,invented,"two\r\nlines"\r\n' + row.repeat(9_999) + '\r\n  \r\n';
const limitMessage = 'The file has more than 10000 entries.';

async function importCsv(t: TestContext, csv: string) {
  let source: string | undefined = csv;
  const effects: string[] = [];
  t.mock.method(fs, 'statSync', () => ({ size: csv.length }));
  t.mock.method(fs, 'readFileSync', () => source);
  t.mock.method(fs, 'rmSync', () => { effects.push('remove'); source = undefined; });
  t.after(() => { t.mock.restoreAll(); syncBuiltinESMExports(); });
  syncBuiltinESMExports();

  const secrets = {
    list() { effects.push('list'); return []; },
    groups() { effects.push('groups'); return []; },
    async saveGroup() { effects.push('write'); },
  };
  const ctx = { services: { secrets, clock: { now: () => 0 } } } as unknown as ToolContext;
  const tool = secretTools.find((entry) => entry.name === 'secrets.import')!;
  const result = await tool.run({ path: 'sample.csv' }, ctx);
  return { result, effects, intact: source === csv };
}

test('10,000 logical CSV rows count in full despite quoted newlines and blank lines', async (t) => {
  assert.equal(parseExport(atLimit).items.length, 10_000);
  const { result, effects } = await importCsv(t, atLimit);
  assert.partialDeepStrictEqual(result.structured, { ok: true, added: 1, unchanged: 9_999, skipped: 0, failed: 0 });
  assert.deepEqual(effects, ['list', 'groups', 'write', 'remove']);
});

for (const ending of ['', '\r\n']) {
  const csv = atLimit + 'last,,user,another,' + ending;
  const suffix = ending ? 'with a trailing newline' : 'without a trailing newline';

  test(`CSV parser rejects 10,001 rows ${suffix}`, () => {
    assert.throws(() => parseExport(csv), { message: limitMessage });
  });

  test(`secrets.import refuses 10,001 rows before vault access or deletion ${suffix}`, async (t) => {
    const { result, effects, intact } = await importCsv(t, csv);
    assert.deepEqual({ effects, intact, isError: result.isError }, { effects: [], intact: true, isError: true });
    assert.deepEqual(result.content, [{ type: 'text', text: limitMessage }]);
    assert.equal(result.structured, undefined);
  });
}

test('a row with an empty password still counts and an unrecognized header still fails first', () => {
  assert.throws(() => parseExport(atLimit + ',,,,'), { message: limitMessage });
  assert.throws(() => parseExport(atLimit.replace('password', 'other') + row), /No password column/);
});
