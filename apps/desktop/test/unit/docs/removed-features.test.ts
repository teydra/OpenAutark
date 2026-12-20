// Owns: the check that README, docs, the website, the notices and the bundled skills claim no feature that is gone
// (D1 meaning search, the browser-password import, D6's "Count my use" switch on a computer).
// Never: the version history (updates.md, release-history.json), which names old features on purpose.
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

const repo = path.resolve(import.meta.dirname, '../../../../..');
const roots = ['README.md', 'THIRD_PARTY_NOTICE.md', 'docs', 'apps/website/src', 'apps/desktop/resources/skills'];
const skip = new Set(['release-history.json']);

/** A claim of a removed feature, and the words that make a line say it is gone instead. */
const removed: { name: string; claim: RegExp; gone: RegExp }[] = [
  { name: 'search by meaning (D1)', claim: /by meaning|embedding model|vector\.(search|embed)|meaning search/i, gone: /\b(no|not|gone|went|removed|unused|nothing|without|instead of)\b/i },
  { name: 'browser password import', claim: /Find browser passwords|Import from browsers/i, gone: /\b(gone|removed)\b/i },
  { name: 'usage switch on a computer (D6)', claim: /Count my use/i, gone: /\b(gone|no switch|Android app|existed|0\.3\.49 to 0\.3\.70)\b/i },
];

function files(rel: string): string[] {
  const abs = path.join(repo, rel);
  if (!statSync(abs).isDirectory()) return [abs];
  return readdirSync(abs, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile() && /\.(md|mjs|ts|json|html)$/.test(entry.name) && !skip.has(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

test('no doc, page, notice or skill claims a removed feature (meaning search, password import, the usage switch)', () => {
  const found: string[] = [];
  for (const file of roots.flatMap(files)) {
    readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
      for (const item of removed) {
        if (item.claim.test(line) && !item.gone.test(line)) found.push(`${path.relative(repo, file)}:${i + 1} ${item.name}: ${line.trim().slice(0, 140)}`);
      }
    });
  }
  assert.deepEqual(found, []);
});
