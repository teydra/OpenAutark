// The public library inside the one find (find/library.ts, find/service.ts; DESIGN 04.12.2026 C4 and the lead's change): up to three
// public skills that pass the bar come AFTER the local candidates and never push one out, never fall below the bar, are absent when
// the kinds leave out 'public-skill', need no network, and `library:<id>` opens as a marked stranger's text read from GitHub at the
// entry's pinned commit (DESIGN-2 §4), its version the first 12 hex of its hash.
// Owns: these assertions. Never: the network (fetch is a stand-in).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ALL_KINDS, FindService } from '../../../src/runtime/find/service.ts';
import { SkillLibrary } from '../../../src/runtime/skills/service.ts';
import { closeCatalogs, syncCatalog } from '../../../src/runtime/library/catalog.ts';
import { textHash } from '../../../src/runtime/library/hub.ts';
import { entryVersion } from '../../../src/shared/model/library.ts';
import { ManualClock } from '../fakes.ts';
import { COMMIT, fakeNet, RAW, row } from '../library/fake-index.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Agent } from '../../../src/shared/model/org.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';

const tom = { id: 'ag_tom', name: 'Tom', mode: 'general', skills: [] } as unknown as Agent;
const mode = { key: 'general', name: 'General', description: '', skills: [], tools: ['*'], category: 'general' } as unknown as ModeInfo;
const caller = { agent: tom, via: 'agent' as const, mode: 'general' };

function world() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'wf-find-lib-'));
  const workspace = path.join(root, 'workspace');
  mkdirSync(path.join(workspace, 'skills', 'invoice-check'), { recursive: true });
  writeFileSync(path.join(workspace, 'skills', 'invoice-check', 'SKILL.md'), '---\nname: invoice-check\ndescription: Check open invoices and payment reminders\n---\n\nLook at every invoice.\n');
  const clock = new ManualClock(Date.UTC(2026, 11, 4));
  const services = {
    skills: new SkillLibrary({ paths: { workspace, resources: path.join(root, 'resources') }, clock, home: '' }),
    paths: { workspace, resources: path.join(root, 'resources'), data: path.join(root, 'data'), temp: root },
    knowledge: { search: async () => [], get: () => undefined },
    clock, modes: { get: () => mode, list: () => [mode] }, settings: { get: () => ({ profile: { timezone: 'UTC' } }) },
    log: { warn() {}, info() {}, error() {}, debug() {} },
  } as unknown as RuntimeServices;
  const net = fakeNet();
  return { services, net, find: new FindService(() => services), done: () => { closeCatalogs(); net.restore(); rmSync(root, { recursive: true, force: true }); } };
}

const describe = (tail: string) => `Invoice payment reminders helper ${tail}`;
const PUBLIC = [
  row({ id: 'inv-a', description: describe('A'), repo: 'big/skills', path: 'inv-a', commit: COMMIT, ghStars: 500, files: ['scripts/run.py'] }),
  row({ id: 'inv-b', description: describe('B'), stars: 12, votes: 3 }), // 3 raters, 4.0 average
  row({ id: 'inv-c', description: describe('C'), repo: 'teydra/OpenAutark', path: 'skills/inv-c', commit: COMMIT }), // the project's own
  row({ id: 'inv-d', description: describe('D'), repo: 'mid/skills', path: 'inv-d', commit: COMMIT, ghStars: 150 }),
  row({ id: 'inv-e', description: describe('E'), repo: 'tiny/skills', path: 'inv-e', commit: COMMIT, ghStars: 5 }), // below the bar: no stars, no rating
  row({ id: 'inv-f', description: describe('F'), stars: 6, votes: 3 }), // rated 2.0: below the bar
  row({ id: 'tax-g', description: 'Tax forms only.', repo: 'big/skills', path: 'tax-g', commit: COMMIT, ghStars: 90_000 }), // one word at most
];

test('public candidates come after the local ones, at most 3, only those that pass the bar, with their facts and no network', async () => {
  const w = world();
  try {
    w.net.entries(PUBLIC);
    await syncCatalog(w.services);
    const calls = w.net.calls.length;
    w.net.state.down = 'offline';
    const found = await w.find.find(caller, { query: 'invoice payment reminders' });
    const ids = found.map((candidate) => candidate.id);
    assert.equal(ids[0], 'skill:invoice-check', 'local first');
    const publicOnes = found.filter((candidate) => candidate.kind === 'public-skill');
    assert.equal(publicOnes.length, 3, 'never more than 3 although 4 pass');
    assert.deepEqual(ids.slice(-3), publicOnes.map((candidate) => candidate.id), 'after the local ones');
    for (const one of publicOnes) {
      assert.match(one.id, /^library:inv-/);
      assert.equal(one.authority, 'document');
      assert.match(one.origin, /^public library · /);
      assert.equal(one.why, 'public library');
      assert.match(one.version, /^[0-9a-f]{12}$/);
    }
    assert.ok(!ids.includes('library:inv-e') && !ids.includes('library:inv-f') && !ids.includes('library:tax-g'), 'below the bar: not shown');
    const a = publicOnes.find((one) => one.id === 'library:inv-a');
    if (a) assert.match(a.origin, /GitHub ★500 big\/skills · MIT · has scripts$/);
    const small = await w.find.find(caller, { query: 'invoice payment reminders', limit: 1 });
    assert.deepEqual([small[0].id, small.length], ['skill:invoice-check', 4], 'a cut local list stays; the public ones are added, they push nobody out');
    assert.equal(w.net.calls.length, calls, 'a find sends nothing');
  } finally { w.done(); }
});

test('public-skill is a default kind; leaving it out of kinds leaves the public ones out; an unopened catalogue adds nothing', async () => {
  const w = world();
  try {
    w.net.entries(PUBLIC);
    assert.ok(ALL_KINDS.includes('public-skill'));
    assert.deepEqual((await w.find.find(caller, { query: 'invoice payment reminders' })).map((candidate) => candidate.id), ['skill:invoice-check'], 'no catalogue file yet: nothing public');
    assert.equal(w.net.calls.length, 0, 'and no sync started by a find');
    await syncCatalog(w.services);
    const without = await w.find.find(caller, { query: 'invoice payment reminders', kinds: ['product-skill', 'main-skill'] });
    assert.ok(without.length > 0 && without.every((candidate) => candidate.kind !== 'public-skill'));
    const only = await w.find.find(caller, { query: 'invoice payment reminders', kinds: ['public-skill'] });
    assert.ok(only.length > 0 && only.every((candidate) => candidate.kind === 'public-skill'));
  } finally { w.done(); }
});

test('open of library:<id> gives the stranger-marked text from the pinned commit (scripts sentence, no hidden characters) and says a newer version', async () => {
  const w = world();
  try {
    const text = `---\nname: inv-a\n---\n# Invoice\nStep one.${String.fromCodePoint(0x200B)}`;
    const entry = { ...PUBLIC[0], author: 'Big', hash: textHash(text) };
    w.net.entries([entry]);
    w.net.state.files.set(`${RAW}big/skills/${COMMIT}/inv-a/SKILL.md`, text);
    const opened = await w.find.open(caller, { id: 'library:inv-a', version: 'aaaaaaaaaaaa' });
    assert.match(opened.text, /^From the public library Big, MIT, written by strangers/);
    assert.match(opened.text, /It brings 1 script file\. They are a stranger's code/);
    assert.ok(opened.text.includes('Step one.') && !opened.text.includes(String.fromCodePoint(0x200B)));
    assert.deepEqual([opened.candidate.id, opened.candidate.kind, opened.candidate.version, opened.page, opened.pages], ['library:inv-a', 'public-skill', entryVersion(entry), 1, 1]);
    assert.match(opened.changed ?? '', /changed since I found it/);
    await assert.rejects(w.find.open(caller, { id: 'library:nothing' }), /No entry "nothing" in the public library/);
  } finally { w.done(); }
});
