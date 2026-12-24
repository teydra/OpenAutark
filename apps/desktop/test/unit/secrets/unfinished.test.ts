// 6.1.14 (23.12.2026): where a text ends in the middle of a stored value, the redactor cannot replace it: it knows whole values. So
// the end of a silent command's output is asked first whether a value begins there (secrets/unfinished.ts, Redactor.unfinished).
// Owns: these assertions only. Never: a real value.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ManualClock } from '../fakes.ts';
import { Db } from '../../../src/runtime/db/database.ts';
import { migrate } from '../../../src/runtime/db/migrate.ts';
import { Redactor } from '../../../src/runtime/secrets/redact.ts';
import { RUNTIME_TOKEN_MARK } from '../../../src/runtime/secrets/runtime-values.ts';
import { SecretVault } from '../../../src/runtime/secrets/service.ts';

const SEED = 'JBSWY3DPEHPK3PXP';
const learnt = (...values: string[]) => { const redactor = new Redactor(); values.forEach((value, index) => redactor.set(`sec_${index}`, value)); return redactor; };

test('a value cut in two at the end is found, also where the cut looks like the end of a question', () => {
  const cases: Array<[value: string, half: string]> = [
    ['orangeviolet:rest', 'orangeviolet:'],
    ['orangeviolet:rest', 'ORANGEvio'],
    ['blue river? north', 'blue river?'],
    ['four(five)six', 'four(five)'],
    ['left>right>up', 'left>right>'],
    ['first line\nsecond line', 'first line\n'],
    ['4111111111111111', '4111 1111 11'],
    ['some.dotted.value', 'some.dotted.'],
    ['a.b.c.d.', 'a.b.c.d'],
    ['orangeviolet:rest', encodeURIComponent('orangeviolet:rest').slice(0, 15)],
    ['7391', '73'],
  ];
  for (const [value, half] of cases) {
    const text = `one\n(${half}`;
    assert.equal(learnt(value).redact(text), text, `${half}: nothing the redactor could see`);
    assert.equal(learnt('another-value-9', value).unfinished(text), half.length, half);
  }
  const wrapped = Buffer.from('a longer synthetic value that a program wraps').toString('base64');
  const lines = `${wrapped.slice(0, 20)}\n${wrapped.slice(20, 40)}\n`;
  assert.equal(learnt('a longer synthetic value that a program wraps').unfinished(`one\n${lines}`), lines.length);
});

test('a cut inside a letter of several bytes: the mark that stands for its first half hides nothing', () => {
  const redactor = learnt('correct horse bättery staple');
  assert.equal(redactor.unfinished('Use correct horse b\ufffd'), 16, 'the mark goes with it');
  assert.equal(redactor.unfinished('Use correct horse b\ufffd\ufffd'), 17);
  assert.equal(redactor.unfinished('all done \ufffd') + redactor.unfinished('\ufffd\ufffd'), 0);
  const begun = performance.now();
  assert.equal(redactor.unfinished(`${'\ufffd'.repeat(500_000)}x`), 0);
  assert.ok(performance.now() - begun < 2_000, 'output that is no text takes no time either');
});

test('whole values, questions and prompts are no such end', () => {
  const redactor = learnt('orangeviolet:rest', 'blue river? north', '4111111111111111', '7391');
  for (const end of ['', 'Use orangeviolet:rest', 'Overwrite? (y/n) ', 'Continue [Y/n]', 'Password:', 'node>', 'all done\n', '100 %', 'an o', 'line 7']) assert.equal(redactor.unfinished(end), 0, end);
  assert.equal(new Redactor().unfinished('orangeviolet:'), 0, 'nothing stored');
});

test('a removed value is forgotten; the runtime\'s own tokens count too', () => {
  const redactor = learnt('orangeviolet:rest');
  redactor.setMarked('runtime:1', '0123456789abcdef'.repeat(4), RUNTIME_TOKEN_MARK);
  assert.equal(redactor.unfinished('token 0123456789ab'), 12);
  redactor.remove('runtime:1');
  redactor.remove('sec_0');
  assert.equal(redactor.unfinished('token 0123456789ab') + redactor.unfinished('orangeviolet:'), 0);
});

test('the vault: a password and a 2FA key of a login, but not its name, which is no secret', async () => {
  const db = new Db(':memory:');
  migrate(db);
  const host = { encrypt: async (plain: string) => Uint8Array.from(Buffer.from(plain, 'utf8')), decrypt: async (cipher: Uint8Array) => Buffer.from(cipher).toString('utf8') };
  const vault = new SecretVault({ db, host, clock: new ManualClock() });
  const saved = await vault.saveGroup({ label: 'Example', kind: 'login', fields: [
    { field: 'username', kind: 'text', value: 'ada@example.com' }, { field: 'password', kind: 'password', value: 'Pw-very-secret-1' }, { field: 'totp', kind: 'totp', value: SEED },
  ] });
  assert.equal(vault.unfinished('Use Pw-very-'), 8);
  assert.equal(vault.unfinished('Key: jbsw y3dp'), 9);
  assert.equal(vault.unfinished('User: ada@exam'), 0);
  vault.removeGroup(saved.group.id);
  assert.equal(vault.unfinished('Use Pw-very-') + vault.unfinished('Key: jbsw y3dp'), 0);
});

test('a very long end takes no time', () => {
  const redactor = learnt(`${'x'.repeat(4_000)}y`, ...Array.from({ length: 200 }, (_, index) => `value-${index}-${'ab'.repeat(20)}`));
  const begun = performance.now();
  assert.equal(redactor.unfinished('x'.repeat(500_000)), 4_000);
  assert.equal(redactor.unfinished(`value-1-${' '.repeat(500_000)}`), 500_008);
  assert.ok(performance.now() - begun < 2_000, `${Math.round(performance.now() - begun)} ms`);
});
