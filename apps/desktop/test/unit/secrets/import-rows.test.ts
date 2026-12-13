// 11.12.2026 (import follow-up of 0.3.54, real runs): a CSV row whose quotes are broken is skipped with its reason instead of
// being imported from a guessed split; two logins of one site from a browser get the first plain word of their path in the
// name ("example.test/shop") so they do not look like a duplicate – never a token, query or long path.
// Owns: these assertions only. Never: a real keychain, browser or file.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { ManualClock } from '../fakes.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';
import { parseCsv, parseExport } from '../../../src/runtime/secrets/import-parse.ts';
import { importParsed, importSecrets } from '../../../src/runtime/secrets/import.ts';
import { reasonLines } from '../../../src/ui/settings/browser-import.ts';

const host = {
  encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8'), (byte) => byte ^ 0x5a),
  decrypt: async (cipher: Uint8Array) => Buffer.from(Uint8Array.from(cipher, (byte) => byte ^ 0x5a)).toString('utf8'),
};

function vault(): SecretVault {
  const db = new Db(':memory:');
  migrate(db);
  return new SecretVault({ db, host, clock: new ManualClock() });
}

const HEADER = 'name,url,username,password,note\r\n';

test('CSV counts saved logins through the last record, ignoring empty lines, broken rows and quoted line breaks', async () => {
  const record = 'x.example,https://x.example/,u,fine-pass-1,"a ""note""\r\non two lines"';
  const csv = (count: number) => '\uFEFF' + HEADER + '\r\nx.example,,u,,\r\nx.example,,u,bad"quote,\r\n'
    + (record + '\r\n').repeat(count - 1) + record;
  for (const count of [9_999, 10_000]) {
    const parsed = parseExport(csv(count));
    assert.deepEqual([parsed.items.length, parsed.skipped], [count, 2]);
  }
  const mine = vault();
  for (const count of [10_001, 12_345]) {
    await assert.rejects(importSecrets(mine, csv(count), { now: 0 }), (error: Error) => {
      assert.ok(error.message.includes(`${count.toLocaleString('en-US')} saved logins`));
      assert.match(error.message, /Nothing was imported.*unchanged.*Split.*10,000 saved logins/);
      assert.doesNotMatch(error.message, /fine-pass|x\.example/);
      return true;
    });
    assert.deepEqual([mine.list().length, mine.groups().length], [0, 0]);
  }
});

test('a row with broken quotes is skipped with its reason, the good rows stay', () => {
  const good = 'good.example,https://good.example/,alex@example.test,fine-pass-1,\r\n';
  for (const bad of [
    'mid.example,https://mid.example/,alex@example.test,ab"cd-secret,\r\n', // a quote inside a plain field
    'after.example,https://after.example/,alex@example.test,"x"y-secret,\r\n', // text after the closing quote
    'open.example,https://open.example/,alex@example.test,"half-open-secret,\r\n', // never closed
  ]) {
    const parsed = parseExport(HEADER + good + bad, 'Chrome Passwords.csv');
    assert.deepEqual(parsed.items.map((item) => (item.type === 'login' ? item.url : '')), ['https://good.example'], bad);
    assert.equal(parsed.skipped, 1, bad);
    assert.match(parsed.skippedEntries[0].reason, /quotes are broken/);
    assert.equal(parsed.skippedEntries[0].name, 'row 3', 'named by the row number: a guessed split could put a password in a name');
    assert.ok(!JSON.stringify(parsed.skippedEntries).includes('secret'));
  }
});

test('well-formed quotes are not reported broken', () => {
  const broken = new Set<number>();
  parseCsv(HEADER + '"a, b","https://x.example/","u ""q"" x","p,w",\r\n', undefined, broken);
  assert.equal(broken.size, 0);
});

test('the person sees the reason of a skipped row', () => {
  const lines = reasonLines([{ format: 'Chrome', added: 1, cards: 0, keys: 0, unchanged: 0, differing: 0, skipped: 1, failed: 0, tag: 't', notImported: [{ name: 'row 3', reason: 'its quotes are broken, so the columns cannot be told apart', outcome: 'skipped' }] }]);
  assert.deepEqual(lines, ['row 3: its quotes are broken, so the columns cannot be told apart']);
});

test('two logins of one site get separate names from a browser; one login keeps the plain host', async () => {
  const mine = vault();
  const csv = HEADER
    + 'example.test,https://example.test/shop/login?token=abc,alex@example.test,pass-one-1,\r\n'
    + 'example.test,https://example.test/,alex@example.test,pass-two-2,\r\n'
    + 'example.test,https://example.test/a1b2c3d4e5f6a7b8c9d0e1f2/reset,sam@example.test,pass-three-3,\r\n'
    + 'other.test,https://other.test/mail,alex@example.test,pass-four-4,\r\n';
  const done = await importParsed(mine, parseExport(csv, 'Chrome Passwords.csv'), { now: 0, fromBrowser: true });
  assert.equal(done.added, 4);
  const labels = mine.groups().map((entry) => entry.label).sort();
  assert.deepEqual(labels, ['example.test', 'example.test/shop', 'example.test', 'other.test'].sort());
  assert.ok(!labels.some((label) => /token|a1b2c3|reset/.test(label ?? '')));
});
