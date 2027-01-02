// A shipped skill that names a tool, an app call or a setting Autark does not have sends an agent into a dead end: every
// skill and page in resources/skills is read, whatever its wording. The standing prompt: context/standard-texts.test.ts.
// Owns: this assertion only. Never: writes resources.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { RESOURCES } from '../store/helpers.ts';

const read = (dir: string, end: string) => readdirSync(dir, { recursive: true, encoding: 'utf8' })
  .filter((name) => name.endsWith(end)).map((name) => ({ name: name.replaceAll('\\', '/'), text: readFileSync(path.join(dir, name), 'utf8') }));
/** Written like a tool, but a file, a website or a field. */
const FILE = /\.(json|md|ts|js|mjs|log|txt|html|css|db|png|yaml)$/, OTHER = ['web.dev', 'chat.name'];

test('every tool, app call and setting a shipped skill names exists', () => {
  const known = new Set<string>(), families = new Set<string>();
  for (const { text } of read(path.resolve(RESOURCES, '..', 'src'), '.ts')) {
    for (const match of text.matchAll(/['"`]([a-z]+\.[a-zA-Z_]+)/g)) known.add(match[1]!);
    for (const match of text.matchAll(/(?:\bname: |_TOOL = )'([a-z]+)\.[a-z_]+'/g)) families.add(match[1]!);
  }
  families.delete('wf'); // what a plugin's page calls, not an agent
  const named = read(path.join(RESOURCES, 'skills'), '.md').flatMap(({ name, text }) => [...text.matchAll(/`(([a-z]+)\.[a-zA-Z_]+)(?=[ `])/g)]
    .filter((match) => families.has(match[2]!) && !FILE.test(match[1]!) && !OTHER.includes(match[1]!)).map((match) => `${match[1]} in ${name}`));
  assert.ok(named.length > 300, String(named.length));
  assert.deepEqual(named.filter((each) => !known.has(each.split(' ')[0]!)), []);
});
