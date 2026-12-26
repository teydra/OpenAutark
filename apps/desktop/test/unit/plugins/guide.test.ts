// Owns: docs/PLUGINS.md (also a page of the website) against the app: every call and event it names is on the list of who may
// use it, a dashboard's and a program's apart, and every link into the skill leads to a heading that is there.
// Never: the skill pages themselves (skill-example.test.ts, texts/) or how the website shows the guide (apps/website/test/).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import type { EventName } from '../../../src/shared/api/events.ts';
import { PAGES_HEAR, PAGES_MAY } from '../../../src/runtime/security/page-calls.ts';
import { PLUGINS_HEAR, PLUGINS_READ, PLUGINS_SIGN, pluginCanHear } from '../../../src/runtime/security/plugin-calls.ts';

const docs = new URL('../../../../../docs/', import.meta.url);
const text = readFileSync(new URL('PLUGINS.md', docs), 'utf8').replace(/\r\n/g, '\n');
/** The names a cell gives, as `tasks.list`; what belongs to wf or autark itself is not a call of Autark. */
const names = (words: string): string[] => [...words.matchAll(/`([a-z][A-Za-z]*\.[A-Za-z]+)`/g)].map((found) => found[1]!).filter((name) => !/^(wf|autark|plugin|dashboard)\./.test(name));
const rows = (head: RegExp): string[] => [...text.matchAll(/^\| ([^|]+) \| (.+) \|$/gm)].filter((row) => head.test(row[1]!)).map((row) => row[2]!);

/** A row of both halves names first what both have, and after "the program also" what only the program has. */
function halves(head: RegExp, page: (name: string) => boolean, program: (name: string) => boolean): number {
  let read = 0;
  for (const row of rows(head)) {
    const [both = '', alone = ''] = row.split('the program also');
    for (const name of names(both)) { read++; assert.ok(page(name) && program(name), `${name} is for both halves`); }
    for (const name of names(alone)) { read++; assert.ok(program(name) && !page(name), `${name} is for the program alone`); }
  }
  return read;
}

test('the guide names only calls that read for whom it says', () => {
  assert.ok(halves(/^Read$/, (name) => PAGES_MAY.has(name), (name) => PLUGINS_READ.has(name)) > 10);
  const alone = rows(/^Read \(program\)$/).flatMap(names);
  assert.ok(alone.length > 0);
  for (const name of alone) assert.ok(PLUGINS_READ.has(name) && !PAGES_MAY.has(name), name);
});

test('the guide names only events that reach whom it says', () => {
  assert.ok(halves(/^Listen$/, (name) => PAGES_HEAR.has(name as EventName), pluginCanHear) > 10);
  const alone = rows(/^Listen \(program\)$/).flatMap((row) => [...names(row), ...(row.includes('`notify`') ? ['notify'] : [])]);
  assert.ok(alone.length > 1);
  for (const name of alone) assert.ok(pluginCanHear(name) && !PAGES_HEAR.has(name as EventName), name);
});

test('what a program does by a call is written under its own name, and nothing else in the guide is a call Autark lacks', () => {
  const does = rows(/^Do \(program\)$/).flatMap(names);
  assert.deepEqual([...new Set(does)].sort(), [...PLUGINS_SIGN].sort());
  const known = (name: string): boolean => PAGES_MAY.has(name) || PLUGINS_READ.has(name) || PLUGINS_SIGN.has(name) || name in PLUGINS_HEAR;
  for (const name of names(text)) assert.ok(known(name), name);
});

test('every link into the skill leads to a file and a heading that are there', () => {
  const links = [...text.matchAll(/\]\((\.\.\/[^)#\s]+)(?:#([^)\s]+))?\)/g)];
  assert.ok(links.length > 10);
  for (const [, file, place] of links) {
    const page = readFileSync(new URL(file!, docs), 'utf8');
    const headings = [...page.matchAll(/^#{1,6} (.+)$/gm)].map((found) => found[1]!.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-'));
    if (place) assert.ok(headings.includes(place), `${file}#${place}`);
  }
});
