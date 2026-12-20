// Autark's own old temporary files (19.12.2026, system/own-leftovers.ts): what goes and, more important, what stays.
// Works only in a folder of its own.
// Owns: these assertions only.

import { strict as assert } from 'node:assert';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { clearLeftovers, OLD_MS } from '../../../src/runtime/system/own-leftovers.ts';

const WAV = 'listen-0b9c6d0e-1111-4222-8333-444455556666.wav';

test('old leftovers of Autark go; new ones, everything else and what a link leads to stay', async (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), 'own-leftovers-test-'));
  t.after(() => rmSync(dir, { recursive: true, force: true }));
  const roots = { temp: path.join(dir, 'company'), os: path.join(dir, 'system') };
  const put = (...parts: string[]) => { const file = path.join(...parts); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, '12345'); };
  put(roots.temp, 'claude-run_1.prompt.md');
  put(roots.temp, 'claude-run_1.mcp.json');
  put(roots.temp, 'claude-run_1-0a1b2c3d.history.jsonl');
  put(roots.temp, WAV);
  put(roots.temp, 'old-data-x1', 'deep', 'workforce.db');
  put(roots.os, 'autark-copied', 'copy-1', 'plan.md');
  put(roots.temp, 'my-notes.md'); // a person's or somebody else's
  put(roots.temp, 'listen-to-this.wav');
  put(roots.os, 'old-data-of-another-app', 'file.txt');
  put(roots.os, 'claude-x.prompt.md');
  put(dir, 'elsewhere', 'photo.jpg');
  let linked = true;
  try { symlinkSync(path.join(dir, 'elsewhere'), path.join(roots.temp, 'old-data-link'), 'junction'); } catch { linked = false; }

  const kept = { temp: readdirSync(roots.temp).sort(), os: readdirSync(roots.os).sort() };
  assert.deepEqual(await clearLeftovers(roots, Date.now()), { files: 0, bytes: 0 }, 'made just now: a turn may still use them');
  assert.deepEqual({ temp: readdirSync(roots.temp).sort(), os: readdirSync(roots.os).sort() }, kept);

  assert.deepEqual(await clearLeftovers(roots, Date.now() + OLD_MS + 60_000), { files: 6, bytes: 30 });
  assert.deepEqual(readdirSync(roots.temp).sort(), ['listen-to-this.wav', 'my-notes.md', ...(linked ? ['old-data-link'] : [])].sort());
  assert.deepEqual(readdirSync(roots.os).sort(), ['autark-copied', 'claude-x.prompt.md', 'old-data-of-another-app']);
  assert.ok(existsSync(path.join(dir, 'elsewhere', 'photo.jpg')));
});

test('missing folders are no error', async () => {
  const none = path.join(tmpdir(), 'own-leftovers-test-missing');
  assert.deepEqual(await clearLeftovers({ temp: none, os: none }, Date.now() + OLD_MS * 2), { files: 0, bytes: 0 });
});
