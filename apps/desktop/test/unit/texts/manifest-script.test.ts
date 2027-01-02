// scripts/texts-manifest.mjs – which apps a changed text reaches (19.12.2026): a prompt or security text speaks of how the app
// behaves, so it is for this version on unless its author names a window; a skill reaches older apps too. What a text leans
// on (`uses`) is counted, and an app that lacks it keeps its own text (src/runtime/texts/standard.ts fits).
// Owns: these assertions only. Never: writes the shipped manifest.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseManifest, placeholdersOf, type Manifest } from '../../../src/runtime/texts/manifest.ts';

interface Script {
  build(previous: unknown, options?: { root?: string; app?: string; tools?: string[] }): Manifest;
  usesOf(text: string, tools: string[], skill?: boolean): string[];
}
const script = await import(new URL('../../../scripts/texts-manifest.mjs', import.meta.url).href) as Script;
const RESOURCES = path.resolve(import.meta.dirname, '../../../resources');
const TOOLS = ['files.delete', 'tasks.add', 'memory.write', 'ui.help', 'agents.split_tell'];

/** A resources folder of these texts; `at` builds its manifest for an app version, on an earlier one when given. */
function folder(t: { after(fn: () => void): void }) {
  const root = mkdtempSync(path.join(os.tmpdir(), 'texts-script-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return {
    put(rel: string, text: string): void {
      mkdirSync(path.join(root, path.dirname(rel)), { recursive: true });
      writeFileSync(path.join(root, rel), text);
    },
    at: (app: string, previous?: Manifest): Manifest => script.build(previous, { root, app, tools: TOOLS }),
  };
}

test('a changed prompt or security text is for this app version on, unless its author names a window', (t) => {
  const f = folder(t);
  for (const rel of ['prompts/standard.md', 'security/trust.md']) {
    const window = (text: string) => { f.put(rel, text); const { minApp, maxApp } = f.at('0.3.70').texts[rel]!; return [minApp, maxApp]; };
    assert.deepEqual(window('One.'), ['0.3.70', undefined]);
    assert.deepEqual(window('<!--\nminApp: 0.3.50\n-->\nTwo.'), ['0.3.50', undefined]);
    assert.deepEqual(window('<!--\nmaxApp: 0.3.40\n-->\nThree.'), [undefined, '0.3.40'], 'an end alone leaves no empty window');
  }
});

test('uses follows the tools of today also for an unchanged text, without a new version', (t) => {
  const f = folder(t);
  f.put('prompts/standard.md', 'I use files.delete.');
  const before = f.at('0.3.60');
  delete before.texts['prompts/standard.md']!.uses; // as the manifests before 19.12.2026
  const now = f.at('0.3.70', before).texts['prompts/standard.md']!;
  assert.deepEqual(now.uses, ['files.delete']);
  assert.equal(now.v, 1);
});

test('the shipped manifest: the app reads every entry, and counts a text\'s placeholders as the script does', () => {
  const raw = JSON.parse(readFileSync(path.join(RESOURCES, 'texts.json'), 'utf8')) as Manifest;
  const read = parseManifest(raw)!;
  assert.deepEqual(Object.keys(read.texts), Object.keys(raw.texts), 'an entry the app cannot read is left out');
  assert.deepEqual(Object.keys(read.tasks), Object.keys(raw.tasks));
  for (const [rel, entry] of Object.entries(read.texts)) {
    if (rel.startsWith('skills/')) continue;
    const own = placeholdersOf(readFileSync(path.join(RESOURCES, rel), 'utf8'));
    assert.deepEqual((entry.uses ?? []).filter((use) => use.startsWith('{{')), own, rel);
  }
  assert.ok(read.texts['prompts/work-talking.md']!.uses!.includes('ui.help'), 'a "How I work" area names the tools it speaks of');
  assert.ok(read.texts['skills/splitting/SKILL.md']!.uses!.includes('agents.split'), 'and so does a skill');
});
