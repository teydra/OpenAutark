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
import { passesBar, queryShape, skillStars, sourceText, wantsPublic } from '../../../src/runtime/find/library.ts';
import type { CatalogRow } from '../../../src/shared/model/library.ts';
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
    if (a) assert.match(a.origin, /· 1 of 2 skills in a 500★ collection \(big\/skills\) · MIT · has scripts$/, 'the stars named as the collection\'s, with its size');
    const d = publicOnes.find((one) => one.id === 'library:inv-d');
    if (d) assert.match(d.origin, /· the only skill in a 150★ repository \(mid\/skills\) · MIT$/);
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

// 06.12.2026 (review: 56 public skills shown, 0 opened – noise): public skills only for a query about doing work, a higher bar,
// each skill once, and the stars named as the collection's.

test('a query about doing work wants public skills; proper names, ids and numbers do not; plain words only when no own skill fits', () => {
  for (const query of ['write a release checklist for an Electron app', 'edit a short video for YouTube Shorts', 'design a landing page', 'Design a landing page', 'Landing page design', 'engine session files cleanup disk space', 'Fülle bitte das PDF-Formular aus']) {
    assert.equal(wantsPublic(query), true, query);
  }
  for (const query of ['Christina Vonblon', 'Alex phone S23', 'Paula', 'paula', 'christina vonblon', 'Alex home address', 'GitHub teydra org owner login', 'link phone Autark app to company Company ID', 'sec_github-token', 'Codex plan quota', '']) {
    assert.equal(wantsPublic(query), false, query);
  }
  assert.deepEqual(queryShape('Alex phone S23'), { work: false, plain: ['phone'], names: true });
  assert.deepEqual(queryShape('Write a release checklist'), { work: true, plain: ['write', 'release', 'checklist'], names: false });
  const own = [{ kind: 'product-skill' as const, title: 'garden-watering', description: 'Watering plan for balcony tomatoes' }];
  assert.equal(wantsPublic('balcony tomato watering'), true, 'three plain words, no own skill: the library may help');
  assert.equal(wantsPublic('balcony tomato watering', own), false, 'an own skill fits: none from the library');
  assert.equal(wantsPublic('balcony tomato watering', [{ ...own[0], kind: 'note' as const }]), true, 'only an own skill counts, not a note');
});

test('the bar: two query words in the name, or half of them in name and description; stars shared by the collection', () => {
  const hit = (over: Partial<CatalogRow>, matched: number) => ({ entry: row({ id: 'x', repo: 'one/repo', ghStars: 5000, ...over }), matched });
  const words = ['write', 'release', 'checklist', 'electron', 'app'];
  assert.equal(passesBar(hit({ name: 'release-check' }, 2), words), true, 'the name carries release and checklist');
  assert.equal(passesBar(hit({ name: 'suede-release-linter' }, 2), words), false, 'one word in the name and two of five in all: not enough');
  assert.equal(passesBar(hit({ name: 'sentry-desktop-setup' }, 3), words), true, 'three of five in name and description');
  assert.equal(passesBar(hit({ name: 'landing' }, 1), ['landing']), true, 'a one-word query: one word');
  assert.equal(passesBar(hit({ name: 'x' }, 3), []), false, 'no words: nothing');
  assert.equal(passesBar(hit({ name: 'release-check', ghStars: 500 }, 2), words, 100), true, '500★ shared by 100 skills = 50: passes');
  assert.equal(passesBar(hit({ name: 'release-check', ghStars: 500 }, 2), words, 200), false, '500★ shared by 200 skills ≈ 35: below');
  assert.equal(passesBar(hit({ name: 'release-check', ghStars: 0, repo: 'teydra/OpenAutark' }, 2), words, 400), true, 'our own repository needs no stars');
  assert.equal(passesBar(hit({ name: 'release-check', ghStars: 0, stars: 12, votes: 3 }, 2), words), true, 'rated 4.0 by 3 teams needs no stars');
  assert.equal(skillStars(51_000, 500).toFixed(0), '2281');
  assert.equal(sourceText({ repo: 'big/skills', ghStars: 51_000 }, 500), '1 of 500 skills in a 51k★ collection (big/skills)');
  assert.equal(sourceText({ repo: 'solo/skill', ghStars: 1500 }, 1), 'the only skill in a 1.5k★ repository (solo/skill)');
  assert.equal(sourceText({ repo: 'solo/skill', ghStars: 1500 }), 'a 1.5k★ repository (solo/skill)');
  assert.equal(sourceText({ repo: '', ghStars: 0 }), 'shared by an Autark team');
});

test('a find for a person\'s name shows no public skill; a skill copied across repositories comes once; the fitting one comes first', async () => {
  const w = world();
  try {
    w.net.entries([
      row({ id: 'paula-a', name: 'paula-helper', description: 'Paula Paula Paula invoices.', repo: 'big/skills', path: 'p', commit: COMMIT, ghStars: 9000 }),
      row({ id: 'lp-1', name: 'landing-page', description: 'Design a landing page that converts.', repo: 'one/skills', path: 'a', commit: COMMIT, ghStars: 3000 }),
      row({ id: 'lp-2', name: 'Landing Page', description: 'Another copy.', repo: 'two/skills', path: 'b', commit: COMMIT, ghStars: 2000 }), // same name
      row({ id: 'lp-3', name: 'lp-design', description: 'Design a landing page that converts.', repo: 'three/skills', path: 'c', commit: COMMIT, ghStars: 1000 }), // same description
      row({ id: 'lp-4', name: 'page-speed', description: 'Make a page load fast: design budgets, landing metrics.', repo: 'four/skills', path: 'd', commit: COMMIT, ghStars: 90_000 }),
    ]);
    await syncCatalog(w.services);
    assert.deepEqual((await w.find.find(caller, { query: 'Paula' })).filter((one) => one.kind === 'public-skill'), [], 'a name: none');
    const ids = (await w.find.find(caller, { query: 'design a landing page' })).filter((one) => one.kind === 'public-skill').map((one) => one.id);
    assert.deepEqual(ids, ['library:lp-1', 'library:lp-4'], 'the copies of lp-1 left out; the one whose name carries the query first, although lp-4 has more stars');
  } finally { w.done(); }
});

test('a skill that passes the bar on the query\'s common words but carries none of its telling ones is not shown (PUBLIC_FIT, 10.12.2026)', async () => {
  const w = world();
  try {
    const common = Array.from({ length: 8 }, (_, i) => row({ id: `filler-${i}`, description: 'Build and release tools.' })); // below the bar: they only make the words common
    w.net.entries([
      ...common,
      row({ id: 'rc-1', name: 'release-checklist', description: 'Release checklist before an Electron build ships.', repo: 'one/skills', path: 'a', commit: COMMIT, ghStars: 3000 }),
      row({ id: 'ship-it', description: 'Build and release anything.', repo: 'big/skills', path: 'b', commit: COMMIT, ghStars: 90_000 }), // 2 of 4 words: passes the bar
    ]);
    await syncCatalog(w.services);
    const ids = (await w.find.find(caller, { query: 'release checklist electron build' })).filter((one) => one.kind === 'public-skill').map((one) => one.id);
    assert.deepEqual(ids, ['library:rc-1'], 'ship-it carries only "build" and "release", which every row has');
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
