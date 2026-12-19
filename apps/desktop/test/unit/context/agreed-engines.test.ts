// "# What we settled here" (context/company-page.ts): the company's own texts and nothing shipped – a security text the CEO
// wrote in Settings › Security stands there with its secrets redacted, and without such texts the part is left out whole.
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

test('nothing settled: no heading, and no default text of ours in its place', () => {
  const f = setup({});
  try {
    const { stable } = f.prompt();
    assert.ok(!stable.includes(COMPANY_HEADING), stable.slice(-600));
    assert.doesNotMatch(stable, /### |and I agreed/);
  } finally { f.cleanup(); }
});
