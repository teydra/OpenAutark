// scripts/e2e-night.mjs: which end-to-end file runs in which nightly job, and what counts as red (6.1.4).
// Owns: these checks on names and on printed text. Never: runs an end-to-end file.

import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import path from 'node:path';
import test from 'node:test';
import { share, verdict } from '../../../scripts/e2e-night.mjs';

test('every end-to-end file runs in exactly one nightly job, or is left out with a reason', () => {
  const files = readdirSync(path.resolve(import.meta.dirname, '../../e2e'));
  const { headless, browser, left } = share(files);
  assert.deepEqual([...headless, ...browser, ...left.map((one) => one.file)].sort(), files.filter((name) => name.endsWith('.test.mjs')).sort());
  assert.ok(headless.includes('runtime-move.test.mjs'));
  assert.ok(browser.includes('pwa-browser.test.mjs') && browser.includes('meeting-guest.test.mjs'));
  assert.ok(left.length && left.every((one) => /^(runtime-real|meeting-media-proof)/.test(one.file) && one.why));
});

test('a new file joins by lying there', () => {
  assert.deepEqual(share(['runtime-new.test.mjs', 'pwa-new.test.mjs', 'lib', 'README.md']), { headless: ['runtime-new.test.mjs'], browser: ['pwa-new.test.mjs'], left: [] });
});

test('green needs a test that ran: a failure, a file out of time and one that skips itself are red', () => {
  const said = (pass: number, fail: number, skipped = 0) => `ℹ tests ${pass + fail + skipped}\nℹ pass ${pass}\nℹ fail ${fail}\nℹ cancelled 0\nℹ skipped ${skipped}\n`;
  assert.deepEqual(verdict({ code: 0, late: false, text: `✔ works (3.1ms)\n${said(2, 0, 1)}` }), { ok: true, note: '2 passed, 1 skipped' });
  assert.deepEqual(verdict({ code: 0, late: false, text: said(0, 0, 1) }), { ok: false, note: 'no test ran in it' });
  assert.deepEqual(verdict({ code: 1, late: false, text: `✖ moves an agent (12.5ms)\n${said(1, 1)}\n✖ failing tests:\n\n✖ moves an agent (12.5ms)\n` }), { ok: false, note: 'moves an agent' });
  assert.equal(verdict({ code: 1, late: false, text: 'SyntaxError' }).note, 'exit code 1');
  assert.deepEqual(verdict({ code: null, late: true, text: said(1, 0) }), { ok: false, note: 'stopped after 8 minutes' });
  assert.equal(verdict({ code: null, late: true, text: '✖ holds its memory (12.5ms)\n' }).note, 'stopped after 8 minutes, still running after a failure: holds its memory');
});