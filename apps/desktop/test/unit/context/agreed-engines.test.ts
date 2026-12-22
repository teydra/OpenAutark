// "# What we settled here" (context/company-page.ts): the security texts as Settings › Security shows them – one the CEO
// wrote stands there with its secrets redacted, an unwritten one is Autark's default (owner 21.12.2026, 1.1.2 #361), an
// emptied one is left out.
// Owns: these assertions only.

import { test } from 'node:test';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';
import { COMPANY_HEADING } from '../../../src/runtime/context/company-page.ts';
import { fixture, route, VIDEO_MODE } from './fixture.ts';

function setup(files: Record<string, string>) {
  const f = fixture({});
  const data = mkdtempSync(path.join(tmpdir(), 'wf-settled-'));
  mkdirSync(path.join(data, 'security', 'trust'), { recursive: true });
  for (const [name, text] of Object.entries(files)) writeFileSync(path.join(data, 'security', 'trust', name), text);
  Object.assign(f.services.paths, { data });
  return { prompt: () => f.context.prompt({ agent: f.vid, mode: VIDEO_MODE, route: route() }), cleanup: () => rmSync(data, { recursive: true, force: true }) };
}

test('a security text of the company stands under "What we settled here", redacted', () => {
  const f = setup({ 'money.md': 'Key hunter2 buys nothing.\n' });
  try {
    const { stable } = f.prompt();
    const page = stable.slice(stable.indexOf(COMPANY_HEADING));
    assert.ok(stable.includes(`\n${COMPANY_HEADING}\n`), stable.slice(-600));
    assert.match(page, /Key secret:\/\/sec_pw buys nothing\./);
    assert.ok(!stable.includes('hunter2') && !stable.includes('{{'), 'no secret, no open placeholder');
  } finally { f.cleanup(); }
});

test('nothing written: each topic gives the agents its default, the same text Settings › Security prefills (owner 21.12.2026)', () => {
  const f = setup({});
  try {
    const { stable } = f.prompt();
    const page = stable.slice(stable.indexOf(COMPANY_HEADING));
    assert.ok(stable.includes(`\n${COMPANY_HEADING}\n`), stable.slice(-600));
    assert.match(page, /## Spending money\nMoney spent is gone\. I spend when \S[^\n]* asked for it/);
    assert.match(page, /## Publishing\nWhat goes public stays public/);
    assert.ok(!page.includes('{{'), 'the name filled in');
    assert.doesNotMatch(stable, /### |and I agreed/);
  } finally { f.cleanup(); }
});

test('a text emptied on purpose stays empty for the agents: no default in its place', () => {
  const f = setup({ 'publish.md': '\n' });
  try {
    const page = f.prompt().stable;
    assert.doesNotMatch(page, /What goes public stays public/);
    assert.match(page, /Money spent is gone\./, 'the other topics keep their defaults');
  } finally { f.cleanup(); }
});
