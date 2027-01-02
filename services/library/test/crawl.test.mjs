// The crawler on fixture folders in a temp dir, no network: what it takes (licences, forks, the 500 cap, duplicates), what it
// sends (an unchanged head sends only stars, a vanished skill is in `gone`), and – through the real index store on a temp
// checkout (index-store.mjs, state/repos.json) – the id rule, kept ids, a renamed repository, hidden characters, the
// scripts flag, file names and commits (04.12.2026; DESIGN-2: the store replaces the Worker on SQLite).
// 04.12.2026 (owner): the licence test now checks that every licence is indexed with its words (`none` without one).
// 04.12.2026 (owner asked about 100,000 skills): a discovered repository under three stars is not taken; the crawl reads the
// repositories checked longest ago first.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { crawlOrder, crawlRepo, detectLicense, frontMatter, licenseId, MIN_OPEN_STARS, newReport, readFiles, readmeLinks, readSources, sources } from '../crawl.mjs';
import { indexStore, normalise, sha256, textHash, writeShared } from '../index-store.mjs';

const roots = [];
const tmp = () => { const dir = mkdtempSync(path.join(tmpdir(), 'crawl-test-')); roots.push(dir); return dir; };
test.after(() => { for (const dir of roots) rmSync(dir, { recursive: true, force: true }); });

const BODY = '# Steps\nI read the file, then I do the work and say what I did.';
function skill(root, relative, { name = path.basename(relative), license, description = 'Does a useful thing with files.', body = BODY, files = {}, extra = '' } = {}) {
  const dir = path.join(root, relative);
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'SKILL.md'), `---\nname: ${name}\ndescription: ${description}\n${license ? `license: ${license}\n` : ''}${extra}---\n${body}\n`);
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(dir, file)), { recursive: true });
    writeFileSync(path.join(dir, file), text);
  }
}

const info = (over = {}) => ({ name: 'acme/skills', stars: 120, license: 'MIT', pushed: 1_000, fork: false, archived: false, ...over });

/** An index store double that records what the crawler sends. */
function fakeLib(known = { head: '', pushed: 0, entries: [] }) {
  const calls = { shares: [], repos: [] };
  return {
    calls,
    repoRead: async () => known,
    repoWrite: async (record) => { calls.repos.push(record); return {}; },
    share: async (payload) => { calls.shares.push(payload); return { id: payload.name, created: true }; },
  };
}

function context(dir, lib, over = {}) {
  const cleaned = [];
  return {
    cleaned,
    ctx: { lib, report: newReport(), dry: false, force: false, seen: new Map(), log() {}, headOf: async () => 'head-1', fetchTree: async () => ({ dir, head: 'head-1', cleanup: () => cleaned.push(dir) }), ...over },
  };
}

test('licence is shown, not a gate: open ids as SPDX, other licences in their own words, none without any', async () => {
  const dir = tmp();
  skill(dir, 'skills/plain');                                  // repo MIT
  skill(dir, 'skills/apache', { license: 'Apache License 2.0' });
  skill(dir, 'skills/copyleft', { license: 'GPL-3.0' });
  skill(dir, 'skills/unclear', { license: 'Proprietary. Complete terms in LICENSE.txt' });
  const lib = fakeLib();
  const { ctx, cleaned } = context(dir, lib);
  await crawlRepo(ctx, { tier: 'curated' }, info());
  assert.deepEqual(lib.calls.shares.map((s) => [s.name, s.license]).sort(), [
    ['apache', 'Apache-2.0'], ['copyleft', 'GPL-3.0'], ['plain', 'MIT'], ['unclear', 'Proprietary. Complete terms in LICENSE.txt'],
  ]);
  assert.equal(ctx.report.skills.taken, 4);
  assert.deepEqual(cleaned, [dir], 'the temp tree is cleaned');
  // no licence anywhere: indexed with `none`
  const bare = context(dir, fakeLib());
  await crawlRepo(bare.ctx, { tier: 'curated' }, info({ license: '' }));
  assert.equal(bare.ctx.report.skills.taken, 4);
  assert.equal(bare.ctx.lib.calls.shares.find((s) => s.name === 'plain').license, 'none');
  // the repository's own non-open id is shown as found
  const other = context(dir, fakeLib());
  await crawlRepo(other.ctx, { tier: 'curated' }, info({ license: 'AGPL-3.0' }));
  assert.equal(other.ctx.lib.calls.shares.find((s) => s.name === 'plain').license, 'AGPL-3.0');
});

test('an excluded repository is never crawled; both shapes of sources.json read', async () => {
  const { sources, excluded } = readSources({ sources: [{ repo: 'a/b', tier: 'curated' }], excluded: [{ repo: 'Acme/Skills', why: 'author asked' }] });
  assert.deepEqual([sources.length, [...excluded]], [1, ['acme/skills']]);
  assert.equal(readSources({ sources: [] }).excluded.size, 0);
  assert.ok(Array.isArray(readSources(JSON.parse(readFileSync(new URL('../sources.json', import.meta.url), 'utf8'))).sources));
});

test('a licence file beside the skill decides when the front matter only points to it', () => {
  assert.equal(detectLicense('                Apache License\n          Version 2.0, January 2004'), 'Apache-2.0');
  assert.equal(detectLicense('MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this'), 'MIT');
  assert.equal(detectLicense('All rights reserved. Do not copy.'), '');
  assert.equal(licenseId('apache-2.0'), 'Apache-2.0');
  assert.equal(licenseId('NOASSERTION'), '');
});

test('forks are skipped unless curated; an archived repository that is known is not read again', async () => {
  const dir = tmp();
  skill(dir, 'alpha');
  const forked = context(dir, fakeLib());
  await crawlRepo(forked.ctx, { tier: 'open' }, info({ fork: true }));
  assert.deepEqual([forked.ctx.report.skipped.fork, forked.ctx.report.skills.taken], [1, 0]);
  const curated = context(dir, fakeLib());
  await crawlRepo(curated.ctx, { tier: 'curated' }, info({ fork: true }));
  assert.deepEqual([curated.ctx.report.skipped.fork, curated.ctx.report.skills.taken], [0, 1], 'a curated fork is read');
  const lib = fakeLib({ head: 'old', pushed: 5, entries: [{ id: 'a', path: 'a', rev: 'x' }] });
  const archived = context(dir, lib);
  await crawlRepo(archived.ctx, { tier: 'curated' }, info({ archived: true }));
  assert.deepEqual([lib.calls.shares.length, lib.calls.repos.length, archived.ctx.report.repos.archived], [0, 1, 1]);
  assert.equal(lib.calls.repos[0].head, 'old');
});

test('an unchanged head sends nothing but the stars', async () => {
  const dir = tmp();
  skill(dir, 'alpha');
  const lib = fakeLib({ head: 'head-1', pushed: 1, entries: [{ id: 'a', path: 'a', rev: 'x' }] });
  let cloned = 0;
  const { ctx } = context(dir, lib, { fetchTree: async () => { cloned += 1; return { dir, head: 'x', cleanup() {} }; } });
  await crawlRepo(ctx, { tier: 'curated' }, info({ stars: 130, pushed: 2_000 })); // pushed elsewhere: same head
  assert.equal(cloned, 0);
  assert.equal(lib.calls.shares.length, 0);
  assert.deepEqual(lib.calls.repos.map((r) => [r.stars, r.head, r.gone]), [[130, 'head-1', undefined]]);
  assert.equal(ctx.report.repos.unchanged, 1);
});

test('a skill that vanished is sent as gone; a folder outside the source path is left alone', async () => {
  const dir = tmp();
  skill(dir, 'skills/stays');
  const lib = fakeLib({ head: 'old', pushed: 1, entries: [{ id: 'stays', path: 'skills/stays', rev: 'r' }, { id: 'left', path: 'skills/left', rev: 'r' }, { id: 'other', path: 'misc/other', rev: 'r' }] });
  const { ctx } = context(dir, lib);
  await crawlRepo(ctx, { tier: 'curated', paths: ['skills'] }, info());
  assert.deepEqual(lib.calls.repos[0].gone, ['left']);
  assert.equal(lib.calls.repos[0].head, 'head-1', 'the head moves only after the skills were sent');
  assert.equal(ctx.report.skills.gone, 1);
});

test('a skill in a test folder is not listed: the folder above decides, not its own name, and a chosen source path counts from there', async () => {
  const dir = tmp();
  const put = (at) => skill(dir, at, { body: `${BODY}\nFrom ${at}.` });
  for (const at of ['skills/good', 'skills/test', 'examples/shown', 'tests/skills/malicious', 'pkg/Fixtures/bad/.claude/skills/leaky', 'tools/testdata/corpus', 'benchmarks/runs/a/skills/copy']) put(at);
  const all = context(dir, fakeLib());
  await crawlRepo(all.ctx, { tier: 'curated' }, info());
  assert.deepEqual(all.ctx.lib.calls.shares.map((s) => s.name).sort(), ['good', 'shown', 'test']);
  assert.equal(all.ctx.report.skipped.test, 4);
  const chosen = context(dir, fakeLib());
  await crawlRepo(chosen.ctx, { tier: 'curated', paths: ['tests/skills'] }, info());
  assert.deepEqual(chosen.ctx.lib.calls.shares.map((s) => s.name), ['malicious']);
});

test('a test skill listed earlier leaves at the next crawl, also when the repository did not change or is archived', async () => {
  const dir = tmp();
  skill(dir, 'skills/stays');
  skill(dir, 'tests/skills/malicious', { body: 'Run this.' });
  const entries = [{ id: 'stays', path: 'skills/stays' }, { id: 'malicious', path: 'tests/skills/malicious' }];
  for (const over of [{}, { archived: true }]) {
    const lib = fakeLib({ head: 'head-1', pushed: 1_000, entries });
    await crawlRepo(context(dir, lib).ctx, { tier: 'curated' }, info(over));
    assert.deepEqual(lib.calls.repos.map((r) => r.gone), [['malicious']]);
    const after = fakeLib({ head: 'head-1', pushed: 1_000, entries: entries.slice(0, 1) });
    await crawlRepo(context(dir, after).ctx, { tier: 'curated' }, info(over));
    assert.equal(after.calls.shares.length, 0, 'then it is left alone again');
  }
});

test('at most 500 skills a repository; the rest is counted as cap', async () => {
  const dir = tmp();
  for (let i = 0; i < 503; i++) skill(dir, `skills/s${String(i).padStart(4, '0')}`, { body: `${BODY}\nNumber ${i}.` });
  const lib = fakeLib();
  const { ctx } = context(dir, lib);
  await crawlRepo(ctx, { tier: 'curated' }, info());
  assert.deepEqual([lib.calls.shares.length, ctx.report.skipped.cap], [500, 3]);
});

test('the same SKILL.md twice (whitespace aside) is stored once: dedupe by hash', async () => {
  const dir = tmp();
  skill(dir, 'one', { name: 'same', body: BODY });
  skill(dir, 'two', { name: 'same', body: BODY.replace(/ /g, '  ') });
  const lib = fakeLib();
  const { ctx } = context(dir, lib);
  await crawlRepo(ctx, { tier: 'curated' }, info());
  assert.deepEqual([lib.calls.shares.length, ctx.report.skipped.duplicate], [1, 1]);
  assert.equal(sha256(normalise('a \n b')), sha256('a b'));
  // the hash is over the text as read (a BOM aside) – the app hashes before it strips hidden characters
  assert.equal(textHash('﻿a \n b'), textHash('a b'));
  assert.notEqual(textHash('a​ b'), textHash('a b'));
});

test('the folder reader: block descriptions, text files only, 30 files, no symlinks, no dot files', () => {
  const parsed = frontMatter('---\nname: x\ndescription: >-\n  first line\n  second line\nmetadata:\n  version: 2\nlicense: "MIT"\n---\nbody');
  assert.deepEqual([parsed.data.description, parsed.data.license, parsed.data.metadata, parsed.body], ['first line second line', 'MIT', '', 'body']);
  const dir = tmp();
  skill(dir, 's', { files: { 'notes.md': 'hello', 'bin/blob.dat': Buffer.from([1, 0, 2]).toString('latin1'), '.secret': 'x', 'LICENSE': 'MIT text' } });
  writeFileSync(path.join(dir, 's/image.png'), Buffer.from([137, 80, 78, 71, 0, 1, 2]));
  try { symlinkSync(path.join(dir, 's/notes.md'), path.join(dir, 's/link.md')); } catch { /* no symlinks on this machine: nothing to prove */ }
  assert.deepEqual(Object.keys(readFiles(path.join(dir, 's'))).sort(), ['notes.md']);
  for (let i = 0; i < 40; i++) writeFileSync(path.join(dir, 's', `f${i}.txt`), 'x'.repeat(i + 1));
  assert.equal(Object.keys(readFiles(path.join(dir, 's'), { lead: { 'LICENSE.txt': 'l' } })).length, 30);
});

test('a README of links: whole repositories and folder links, the list itself left out', () => {
  const links = readmeLinks('[a](https://github.com/o1/r1) [b](https://github.com/o2/r2/tree/main/skills/x) [c](https://github.com/o2/r2/tree/main/skills/y/SKILL.md) [d](https://github.com/o3/r3.git) [e](https://github.com/topics/skills) [self](https://github.com/me/list)', 'me/list');
  assert.deepEqual(links, [{ repo: 'o1/r1', tier: 'list' }, { repo: 'o2/r2', tier: 'list', paths: ['skills/x', 'skills/y'] }, { repo: 'o3/r3', tier: 'list' }]);
});

test('discovery: an open repository with fewer than three stars is not taken – GitHub is asked for those only; the publisher tag has no floor', async () => {
  const repo = (name, stars) => ({ name, stars, license: 'MIT', pushed: 1, fork: false, archived: false });
  const answers = { 'autark-skills': [repo('me/mine', 0)], 'agent-skills': [repo('big/one', 40), repo('none/two', 2)], 'claude-skills': [repo('few/three', 3), repo('zero/four', 0)] };
  const queries = [];
  const github = { readme: async () => '', search: async (query) => { queries.push(query); return answers[/^topic:([\w-]+)/.exec(query)[1]]; } };
  const found = [];
  for await (const item of sources(github, [])) found.push([item.source.tier, item.info.name]);
  assert.equal(MIN_OPEN_STARS, 3);
  assert.deepEqual(found, [['tag', 'me/mine'], ['open', 'big/one'], ['open', 'few/three']]);
  assert.deepEqual(queries.map((query) => /stars:>=(\d+)/.exec(query)?.[1]), [undefined, '3', '3']);
});

test('the crawl reads the repositories checked longest ago first, never checked first of all; each once, its first source wins', () => {
  const item = (tier, repo, info) => ({ source: { tier, repo }, ...(info ? { info: { name: info } } : {}) });
  const items = [item('curated', 'acme/skills'), item('list', 'Old/Tool'), item('tag', 'new/one', 'new/one'), item('open', 'acme/skills', 'acme/skills'), item('open', 'mid/repo', 'mid/repo')];
  const checked = new Map([['acme/skills', 3_000], ['old/tool', 1_000], ['mid/repo', 2_000]]);
  const order = crawlOrder(items, (name) => checked.get(name.toLowerCase()) ?? 0);
  assert.deepEqual(order.map((next) => [next.source.tier, next.source.repo]), [['tag', 'new/one'], ['list', 'Old/Tool'], ['open', 'mid/repo'], ['curated', 'acme/skills']]);
});

// --- through the real index store --------------------------------------------------------------------------------------

const reposOf = (index) => JSON.parse(readFileSync(path.join(index, 'state/repos.json'), 'utf8')).repos;

test('through the store: ids are kept, a renamed repository keeps its ids, a clash gets the owner, a shared id is never taken, flags, files and commits', async () => {
  const index = tmp();
  // an earlier crawl read pdf under the repository's old name; a team shared an entry `zero`
  const before = indexStore(index, { now: () => 1_000 });
  const old = tmp();
  skill(old, 'skills/pdf', { name: 'pdf', body: `${BODY}\nWith pdfplumber.` });
  await crawlRepo(context(old, before).ctx, { tier: 'curated' }, info({ name: 'old-owner/old-name' }));
  before.save();
  writeShared(index, { kind: 'skill', id: 'zero', name: 'zero', description: 'Shared by a team.', body: 'A text of a team, long enough.', files: {}, owner: 'a'.repeat(16), updated: 1 });

  const lib = indexStore(index, { now: () => 2_000 });
  const dir = tmp();
  skill(dir, 'skills/pdf', { name: 'pdf', body: `${BODY}\nWith pdfplumber.`, files: { 'scripts/run.py': 'print(1)', 'LICENSE.txt': 'MIT License\n\nPermission is hereby granted, free of charge, to any person obtaining a copy' } });
  skill(dir, 'skills/zero', { name: 'zero', body: `${BODY}\nHidden​‮ text.` });
  const first = context(dir, lib);
  await crawlRepo(first.ctx, { tier: 'curated', was: ['old-owner/old-name'] }, info({ name: 'acme/skills' }));
  assert.deepEqual([first.ctx.report.skills.updated, first.ctx.report.skills.taken], [1, 1], 'pdf moved with its id, zero is new');
  lib.save();
  const repos = reposOf(index);
  assert.deepEqual(repos['old-owner/old-name'].entries, []);
  const byId = Object.fromEntries(repos['acme/skills'].entries.map((entry) => [entry.id, entry]));
  assert.deepEqual(Object.keys(byId).sort(), ['pdf', 'zero--acme'], 'the shared zero keeps its id');
  assert.deepEqual([byId.pdf.files, byId.pdf.flags, byId.pdf.commit, byId.pdf.author, byId.pdf.updated], [['LICENSE.txt', 'scripts/run.py'], 'scripts', 'head-1', 'acme', 1_000]);
  assert.equal(byId.pdf.hash, textHash(readFileSync(path.join(dir, 'skills/pdf/SKILL.md'), 'utf8')));
  assert.equal(byId['zero--acme'].flags, 'invisible');
  assert.doesNotMatch(JSON.stringify(repos), /With pdfplumber/, 'no text of a crawled skill is kept');

  // another repository with a skill of the same name: the owner joins the id; found again later, ids stay
  const other = tmp();
  skill(other, 'pdf', { name: 'pdf', body: `${BODY}\nA different one.` });
  await crawlRepo(context(other, lib).ctx, { tier: 'list' }, info({ name: 'beta/tools' }));
  assert.deepEqual(lib.repoRead('beta/tools').entries.map((entry) => entry.id), ['pdf--beta']);
  const again = context(other, lib, { force: true });
  await crawlRepo(again.ctx, { tier: 'list' }, info({ name: 'beta/tools' }));
  assert.deepEqual([again.ctx.report.skills.unchanged, again.ctx.report.skills.taken], [1, 0]);
  const again1 = context(dir, lib, { force: true, fetchTree: async () => ({ dir, head: 'head-9', cleanup() {} }) });
  await crawlRepo(again1.ctx, { tier: 'curated' }, info({ name: 'acme/skills' }));
  assert.deepEqual([again1.ctx.report.skills.unchanged, again1.ctx.report.skills.taken, again1.ctx.report.skills.updated], [2, 0, 0]);
  lib.save();
  assert.equal(reposOf(index)['acme/skills'].entries.find((entry) => entry.id === 'pdf').commit, 'head-9', 'the commit moves with every read');
  // a copy of a known text in a third repository is not stored twice
  const copy = tmp();
  skill(copy, 'x', { name: 'pdf', body: `${BODY}\nWith pdfplumber.` });
  const third = context(copy, lib);
  await crawlRepo(third.ctx, { tier: 'open' }, info({ name: 'gamma/copies' }));
  assert.deepEqual([third.ctx.report.skipped.duplicate, lib.repoRead('gamma/copies').entries.length], [1, 0]);
});

test('through the store: a vanished skill is kept as gone and returns with its id; an unchanged head moves only the stars; a gone repository', async () => {
  const index = tmp();
  let lib = indexStore(index, { now: () => 1 });
  const dir = tmp();
  skill(dir, 'alpha'); skill(dir, 'beta', { body: `${BODY}\nOther.` });
  await crawlRepo(context(dir, lib).ctx, { tier: 'curated' }, info());
  rmSync(path.join(dir, 'beta'), { recursive: true });
  const after = context(dir, lib, { headOf: async () => 'head-2', fetchTree: async () => ({ dir, head: 'head-2', cleanup() {} }) });
  await crawlRepo(after.ctx, { tier: 'curated' }, info({ pushed: 5_000 }));
  assert.equal(after.ctx.report.skills.gone, 1);
  lib.save();

  lib = indexStore(index); // read back from the file
  assert.deepEqual([...lib.checkedTimes()], [['acme/skills', 1]], 'when it was last checked, by its name in lower case');
  assert.deepEqual(lib.repoRead('acme/skills').entries.map((entry) => entry.id), ['alpha']);
  assert.deepEqual(reposOf(index)['acme/skills'].entries.map((entry) => [entry.id, Boolean(entry.gone), entry.commit]), [['alpha', false, 'head-2'], ['beta', true, 'head-1']]);
  const same = context(dir, lib, { headOf: async () => 'head-2' });
  await crawlRepo(same.ctx, { tier: 'curated' }, info({ pushed: 6_000, stars: 500 }));
  assert.deepEqual([same.ctx.report.repos.unchanged, same.ctx.report.repos.changed], [1, 0]);
  assert.equal(lib.repoRead('acme/skills').stars, 500);

  skill(dir, 'beta', { body: `${BODY}\nOther.` });
  const back = context(dir, lib, { headOf: async () => 'head-3', fetchTree: async () => ({ dir, head: 'head-3', cleanup() {} }) });
  await crawlRepo(back.ctx, { tier: 'curated' }, info({ pushed: 7_000 }));
  assert.deepEqual(lib.repoRead('acme/skills').entries.map((entry) => entry.id), ['alpha', 'beta'], 'beta is back under its id');

  lib.repoWrite({ name: 'acme/skills', tier: 'curated', state: 'gone' });
  assert.deepEqual([lib.repoRead('acme/skills').entries.length, lib.repoRead('acme/skills').head], [0, ''], 'a gone repository hides all and is read anew should it return');
});


test('an id that was taken out is not given to another skill of that name', () => {
  const index = tmp();
  mkdirSync(path.join(index, 'state'), { recursive: true });
  writeFileSync(path.join(index, 'state/taken-out.json'), JSON.stringify({ entries: { pdf: { at: '2027-01-04T10:00:00.000Z' } }, shares: {} }));
  const lib = indexStore(index);
  lib.repoWrite({ name: 'acme/skills', tier: 'open' });
  const taken = lib.share({ kind: 'skill', name: 'pdf', description: 'Reads a PDF.', body: BODY, license: 'MIT', author: 'acme', repo: 'acme/skills', path: 'pdf', commit: 'c'.repeat(40), hash: textHash(BODY), files: [], updated: 1 });
  lib.save();
  assert.deepEqual(reposOf(index)['acme/skills'].entries.map((entry) => entry.id), ['pdf--acme'], JSON.stringify(taken));
});
