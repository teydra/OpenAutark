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

test('a changed skill names no oldest app by itself, so older apps get it too', (t) => {
  const f = folder(t);
  f.put('skills/desk/SKILL.md', 'One.');
  const first = f.at('0.3.60');
  f.put('skills/desk/SKILL.md', 'Two.');
  const second = f.at('0.3.70', first).texts['skills/desk/SKILL.md']!;
  assert.deepEqual([second.v, second.minApp], [2, undefined]);
});

test('a changed prompt or security text is for this app version on, unless its author names a window', (t) => {
  const f = folder(t);
  for (const rel of ['prompts/standard.md', 'security/trust.md']) {
    const window = (text: string) => { f.put(rel, text); const { minApp, maxApp } = f.at('0.3.70').texts[rel]!; return [minApp, maxApp]; };
    assert.deepEqual(window('One.'), ['0.3.70', undefined]);
    assert.deepEqual(window('<!--\nminApp: 0.3.50\n-->\nTwo.'), ['0.3.50', undefined]);
    assert.deepEqual(window('<!--\nmaxApp: 0.3.40\n-->\nThree.'), [undefined, '0.3.40'], 'an end alone leaves no empty window');
  }
});

test('the window an author names holds; an unchanged text keeps its version and window', (t) => {
  const f = folder(t);
  f.put('prompts/standard.md', '<!--\nminApp: 0.3.21\nmaxApp: 0.3.80\n-->\nOne.');
  f.put('skills/desk/SKILL.md', '---\nname: desk\ndescription: d\n---\n<!--\nminApp: 0.3.40\n-->\nOne.');
  const first = f.at('0.3.60');
  const { v, minApp, maxApp } = first.texts['prompts/standard.md']!;
  assert.deepEqual({ v, minApp, maxApp }, { v: 1, minApp: '0.3.21', maxApp: '0.3.80' });
  assert.equal(first.texts['skills/desk/SKILL.md']!.minApp, '0.3.40', 'a skill names it after its front matter');
  assert.deepEqual(f.at('0.3.90', first), first);
});

test('uses: the placeholders and the app\'s tools a text names, dotted or with two underscores; a skill\'s placeholders are only talked about', () => {
  const text = '{{#leads}}I use files.delete and mcp__workforce__tasks__add, never files.burn.{{/leads}} See ui.help; agents.split_tell. Read notes.md for {{owner}}.';
  assert.deepEqual(script.usesOf(text, TOOLS), ['agents.split_tell', 'files.delete', 'tasks.add', 'ui.help', '{{leads}}', '{{owner}}']);
  assert.deepEqual(script.usesOf('tasks__add and memory.write', TOOLS), ['memory.write', 'tasks.add']);
  assert.deepEqual(script.usesOf(text, TOOLS, true), ['agents.split_tell', 'files.delete', 'tasks.add', 'ui.help']);
  assert.deepEqual(script.usesOf('Plain words.', TOOLS), []);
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
