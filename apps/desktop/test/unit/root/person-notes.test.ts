// The notes about people that this PC keeps beside its companies (runtime/knowledge/pc-memory.ts), with several users on it:
// each user's notes are their own, those that are there already stay where they are, and a stop in the middle costs nobody one.
// Owns: a temporary PC with Lou, who was there before, and Kim, who was added. Never: the real notes folder of this PC.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs, { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { after, test, type TestContext } from 'node:test';
import { LOCAL_USERS_ON } from '../../../src/shared/model/local-user-picker.ts';
import { forgetPersonNote, keepPersonNote, pcMemoryDir, syncPersonMemory } from '../../../src/runtime/knowledge/pc-memory.ts';
import { listCompanies } from '../../../src/runtime/root/companies.ts';
import { companiesOfUser, createLocalUser, openLocalUser, usersApart } from '../../../src/runtime/root/local-users.ts';
import { bind, bindingFile, LEGACY, type App } from '../../../src/runtime/root/person.ts';
import { createForLocalUser, createForProfile, profileEntries, saveProfile } from '../../../src/runtime/root/profiles.ts';
import { stoppedEverywhere } from './stopped.ts';

const tmp = mkdtempSync(path.join(os.tmpdir(), 'autark-person-notes-'));
after(() => rmSync(tmp, { recursive: true, force: true }));

const ANNA = 'people/anna.md';
const BEN = 'people/ben.md';
const CARA = 'references/cara/words.md';

/** The switch for several users on one PC, as the app would have it, for one test. */
function apart(t: TestContext, on = true): void {
  usersApart.on = on;
  t.after(() => { usersApart.on = LOCAL_USERS_ON; });
}

/** Lou has the first folder. Kim comes with `kim()`, as the picker of this PC's users adds somebody. */
function pc() {
  const first = path.join(mkdtempSync(path.join(tmp, 'pc-')), 'App');
  const dir = first + ' Companies';
  const at = (id: string | null): App => ({ companies: { first, dir }, dataDir: id === null ? first : path.join(dir, id) });
  const lou = randomUUID();
  mkdirSync(first);
  mkdirSync(dir);
  bind(first, { id: lou, storeId: lou });
  saveProfile(at(null), 'Lou');
  const memory = (id: string | null) => path.join(at(id).dataDir, 'memory');
  const shared = path.join(dir, 'person-memory');
  const entries = () => profileEntries(at(null), listCompanies(at(null)));
  /** A note as it stands in a file, last written `age` minutes ago. */
  const put = (root: string, rel: string, text: string, age = 0): void => {
    const file = path.join(root, rel);
    mkdirSync(path.dirname(file), { recursive: true });
    writeFileSync(file, text);
    const when = Math.floor(Date.now() / 1000) - age * 60;
    utimesSync(file, when, when);
  };
  return {
    at, dir, first, lou, memory, shared, put,
    kim: () => createLocalUser(at(null), 'Kim').id,
    /** One more company of an added user. */
    added: (id: string, company = 'Kims') => createForLocalUser(at(null), { profileId: id, company }),
    /** One more company of Lou's, as "+" makes it. */
    more: (company = 'Workshop') => createForProfile(at(null), entries(), { company, profileId: lou }),
    /** What a company does with these notes at its start, at a write and at a forget (knowledge/service.ts). */
    start(id: string | null) { const to = pcMemoryDir(at(id)); return to ? syncPersonMemory(memory(id), to) : undefined; },
    write(id: string | null, rel: string, text: string, age = 0) {
      put(memory(id), rel, text, age);
      const to = pcMemoryDir(at(id));
      if (to) keepPersonNote(memory(id), to, rel);
    },
    forget(id: string | null, rel: string) {
      rmSync(path.join(memory(id), rel));
      const to = pcMemoryDir(at(id));
      if (to) forgetPersonNote(to, rel);
    },
  };
}

/** The Markdown notes below `root` with their words, `/` between the folders; `hidden`: also those in folders with a dot. */
function notes(root: string, hidden = false): Record<string, string> {
  const found = existsSync(root) ? readdirSync(root, { recursive: true, encoding: 'utf8' }).map((rel) => rel.replaceAll('\\', '/')) : [];
  return Object.fromEntries(found.filter((rel) => rel.endsWith('.md') && (hidden || !rel.split('/').some((part) => part.startsWith('.')))).sort()
    .map((rel) => [rel, readFileSync(path.join(root, rel), 'utf8')]));
}

const times = (root: string) => Object.keys(notes(root)).map((rel) => [rel, statSync(path.join(root, rel)).mtimeMs]);

test('each user of a PC has notes of their own, and those that are there stay where they are', (t) => {
  apart(t, false);
  const p = pc();
  p.write(null, ANNA, 'Lou on Anna', 30);
  p.write(null, CARA, 'Lou on Cara', 20);
  p.start(null);
  const lous = notes(p.shared);
  const when = times(p.shared);
  assert.deepEqual(lous, { [ANNA]: 'Lou on Anna', [CARA]: 'Lou on Cara' });

  usersApart.on = true;
  const kim = p.kim();
  const kims = p.added(kim);
  assert.deepEqual(p.start(kims), { brought: 0, kept: 0 });
  assert.deepEqual(notes(p.memory(kims)), {}, 'a new user starts with no notes');
  p.write(kims, ANNA, 'Kim on Anna');
  p.write(kims, BEN, 'Kim on Ben');
  p.start(kims);
  p.start(null);
  assert.deepEqual(notes(p.shared), lous, 'the notes from before are the same, in the same place');
  assert.deepEqual(times(p.shared), when);
  assert.deepEqual(notes(p.memory(null)), lous);

  const workshop = p.more();
  assert.deepEqual(p.start(workshop), { brought: 2, kept: 0 });
  assert.deepEqual(notes(p.memory(workshop)), lous, 'a new company of Lou knows what Lou noted, and only that');
  const second = p.added(kim, 'Studio');
  assert.deepEqual(p.start(second), { brought: 2, kept: 0 });
  assert.deepEqual(notes(p.memory(second)), { [ANNA]: 'Kim on Anna', [BEN]: 'Kim on Ben' }, 'and a new one of Kim what Kim noted');
  const mia = p.added(createLocalUser(p.at(null), 'Mia').id, 'Mias');
  assert.deepEqual(p.start(mia), { brought: 0, kept: 0 }, 'a third user begins with none either');
  assert.deepEqual(notes(p.memory(mia)), {});
});

test('a note one user forgets stays with the other, whoever it is', (t) => {
  apart(t);
  const p = pc();
  const kim = p.kim();
  const kims = p.added(kim);
  p.write(null, ANNA, 'Lou on Anna');
  p.write(null, BEN, 'Lou on Ben');
  p.write(kims, ANNA, 'Kim on Anna');
  p.write(kims, BEN, 'Kim on Ben');
  p.forget(kims, ANNA);
  p.forget(null, BEN);
  const [lousNext, kimsNext] = [p.more(), p.added(kim, 'Studio')];
  p.start(lousNext);
  p.start(kimsNext);
  assert.deepEqual(notes(p.memory(lousNext)), { [ANNA]: 'Lou on Anna' });
  assert.deepEqual(notes(p.memory(kimsNext)), { [BEN]: 'Kim on Ben' });
});

test('one person whose companies carry two different profile ids keeps one set of notes and sees all that is theirs', (t) => {
  apart(t);
  const p = pc();
  const old = 'company-2'; // as an old company that nothing placed: an id of its own (root/person.ts)
  mkdirSync(p.at(old).dataDir);
  bind(p.at(old).dataDir, { id: randomUUID(), storeId: LEGACY });
  const kims = p.added(p.kim());
  assert.equal(openLocalUser(p.at(null), p.lou).companies.length, 1, 'by the id alone they would be two people');
  for (const id of [null, old]) {
    assert.equal(pcMemoryDir(p.at(id)), p.shared);
    assert.deepEqual(companiesOfUser(p.at(id)).map((entry) => entry.id), [null, old]);
  }
  p.write(null, ANNA, 'Anna, from the first company', 10);
  p.write(old, BEN, 'Ben, from the old one', 10);
  p.start(null);
  p.start(old);
  assert.deepEqual(notes(p.shared), { [ANNA]: 'Anna, from the first company', [BEN]: 'Ben, from the old one' });
  assert.deepEqual(notes(p.memory(old)), notes(p.shared));
  p.start(kims);
  assert.deepEqual(notes(p.memory(kims)), {});
});

for (const on of [true, false]) {
  const switched = on ? 'on' : 'off';

  test(`a PC that never had a second user keeps one folder for all its companies (${switched})`, (t) => {
    apart(t, on);
    const p = pc();
    const next = p.more();
    for (const id of [null, next]) assert.equal(pcMemoryDir(p.at(id)), p.shared);
    assert.equal(pcMemoryDir({ dataDir: p.first }), undefined);
    p.write(null, ANNA, 'Lou on Anna');
    assert.deepEqual(p.start(next), { brought: 1, kept: 0 });
    assert.deepEqual(readdirSync(p.memory(next)).sort(), ['.person-memory-seeded', 'people']);
    p.write(next, BEN, 'Lou on Ben');
    p.forget(next, ANNA);
    assert.deepEqual(notes(p.shared, true), { [BEN]: 'Lou on Ben' });
    assert.deepEqual(readdirSync(p.shared), ['people']);
    rmSync(bindingFile(p.at(next).dataDir));
    writeFileSync(path.join(p.at(next).dataDir, 'settings.json'), '{}');
    mkdirSync(path.join(p.dir, '.profiles', 'local'), { recursive: true }); // as after an adding that ended before it began
    assert.equal(pcMemoryDir(p.at(next)), p.shared, 'also a company without a record of its own');
  });

  test(`an added user's folder is there with the user, and a company of theirs keeps it, also one that never started (${switched})`, (t) => {
    apart(t, on);
    const p = pc();
    const kim = p.kim();
    const own = path.join(p.shared, '.users', kim);
    assert.deepEqual(readdirSync(own), []);
    const kims = p.added(kim);
    p.write(null, ANNA, 'Lou on Anna');
    assert.equal(pcMemoryDir(p.at(kims)), own);
    assert.equal(pcMemoryDir(p.at(null)), p.shared);
    rmSync(path.join(p.dir, '.profiles', 'local', kim), { recursive: true });
    for (const now of [on, !on, on]) {
      usersApart.on = now;
      assert.equal(pcMemoryDir(p.at(kims)), own, `without the registration, switched ${now ? 'on' : 'off'}`);
      assert.deepEqual(p.start(kims), { brought: 0, kept: 0 });
    }
    p.write(kims, BEN, 'Kim on Ben');
    p.start(null);
    const next = p.more();
    assert.deepEqual(p.start(next), { brought: 1, kept: 0 });
    assert.deepEqual(notes(p.memory(next)), { [ANNA]: 'Lou on Anna' });
    assert.deepEqual(notes(p.memory(kims)), { [BEN]: 'Kim on Ben' });
    assert.deepEqual(notes(p.shared), { [ANNA]: 'Lou on Anna' });

    const record = bindingFile(p.at(kims).dataDir);
    const whole = readFileSync(record);
    writeFileSync(record, '{');
    assert.equal(pcMemoryDir(p.at(kims)), undefined, 'whose company it is cannot be read: it waits');
    assert.equal(p.start(kims), undefined);
    assert.equal(pcMemoryDir(p.at(null)), p.shared, 'nobody else waits for it');
    rmSync(record);
    writeFileSync(path.join(p.at(kims).dataDir, 'settings.json'), '{}');
    assert.equal(pcMemoryDir(p.at(kims)), undefined, 'nor without any record');
    writeFileSync(record, whole);
    assert.equal(pcMemoryDir(p.at(kims)), own);
  });

  test(`a company whose user's registration cannot be read keeps their folder; with that gone too it waits, and goes on once the file is back (${switched})`, (t) => {
    apart(t, on);
    const p = pc();
    const kim = p.kim();
    const kims = p.added(kim);
    const own = path.join(p.shared, '.users', kim);
    p.write(null, ANNA, 'Lou on Anna');
    const file = path.join(p.dir, '.profiles', 'local', kim, 'profile.json');
    const whole = readFileSync(file);
    for (const lose of [() => rmSync(file), () => writeFileSync(file, '{')]) {
      lose();
      assert.equal(pcMemoryDir(p.at(kims)), own, 'a folder that is there stays theirs, whatever the file says');
      rmSync(path.dirname(own), { recursive: true }); // by hand, past the app
      assert.equal(pcMemoryDir(p.at(kims)), undefined);
      assert.equal(p.start(kims), undefined);
      assert.deepEqual(notes(p.memory(kims)), {});
      assert.equal(pcMemoryDir(p.at(null)), p.shared, 'nobody else waits for it');
      writeFileSync(file, whole);
      assert.deepEqual(p.start(kims), { brought: 0, kept: 0 });
      assert(existsSync(own), 'their folder is there again before the first note');
    }
  });

  test(`with nothing of a user left on the PC, a company of theirs counts with the first ones (${switched})`, (t) => {
    apart(t, on);
    const p = pc();
    const kim = p.kim();
    const kims = p.added(kim);
    for (const gone of [kim, createLocalUser(p.at(null), 'Mia').id]) { // Kim's is gone while Mia is still there, then both are
      for (const theirs of [path.join(p.dir, '.profiles', 'local', gone), path.join(p.shared, '.users', gone)]) rmSync(theirs, { recursive: true });
      assert.equal(pcMemoryDir(p.at(kims)), p.shared);
    }
  });
}

test('the notes of a user come into a company once; a company that goes to another user gets that user\'s, once as well', (t) => {
  apart(t);
  const p = pc();
  const kim = p.kim();
  const kims = p.added(kim);
  p.write(null, ANNA, 'Lou on Anna');
  p.write(kims, BEN, 'Kim on Ben');
  const moving = p.more();
  assert.deepEqual(p.start(moving), { brought: 1, kept: 0 });
  rmSync(path.join(p.memory(moving), ANNA)); // by hand, past the app
  assert.deepEqual(p.start(moving), { brought: 0, kept: 0 }, 'brought in once');
  bind(p.at(moving).dataDir, { id: kim, storeId: kim });
  assert.deepEqual(p.start(moving), { brought: 1, kept: 0 });
  assert.deepEqual(notes(p.memory(moving)), { [BEN]: 'Kim on Ben' });
  rmSync(path.join(p.memory(moving), BEN));
  assert.deepEqual(p.start(moving), { brought: 0, kept: 0 });
  assert.deepEqual(notes(p.shared), { [ANNA]: 'Lou on Anna' });
});

test('while it cannot be read whose a company is, its notes stay in it, and the next start goes on', (t) => {
  apart(t);
  const p = pc();
  const kim = p.kim();
  const kims = p.added(kim);
  p.write(null, ANNA, 'Lou on Anna');
  const registration = path.join(p.dir, '.profiles', 'local', kim, 'profile.json');
  const folderGone = () => rmSync(path.join(p.shared, '.users'), { recursive: true }); // by hand, past the app: with their folder there it is known whose a company is
  for (const file of [registration, bindingFile(p.at(kims).dataDir)]) {
    folderGone();
    const whole = readFileSync(file);
    writeFileSync(file, '{');
    assert.equal(pcMemoryDir(p.at(kims)), undefined);
    assert.equal(p.start(kims), undefined);
    p.write(kims, BEN, 'Kim on Ben');
    assert.equal(pcMemoryDir(p.at(null)), p.shared, 'nobody else waits for it');
    assert.deepEqual(notes(p.shared, true), { [ANNA]: 'Lou on Anna' });
    writeFileSync(file, whole);
    assert.deepEqual(p.start(kims), { brought: 0, kept: 1 });
    assert.deepEqual(notes(p.memory(kims)), { [BEN]: 'Kim on Ben' });
  }
  folderGone();
  rmSync(bindingFile(p.at(kims).dataDir));
  writeFileSync(path.join(p.at(kims).dataDir, 'settings.json'), '{}');
  assert.equal(pcMemoryDir(p.at(kims)), undefined, 'nor does a company without any record count as somebody\'s');
});

/** The files a copy grows in (devices/files/writer.ts tempBeside), and names like theirs. */
const temps = (root: string) => (existsSync(root) ? readdirSync(root, { recursive: true, encoding: 'utf8' }) : [])
  .map((rel) => rel.replaceAll('\\', '/')).filter((rel) => rel.endsWith('.tmp')).sort();
const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;

test('a copy that a stop left unfinished goes a day later; a younger one and every other file stay', (t) => {
  apart(t);
  const p = pc();
  const kims = p.added(p.kim());
  p.start(kims);
  const temp = (rel: string) => `${rel}.${randomUUID()}.tmp`;
  const unfinished = [temp('people/anna.md'), temp('references/cara/note.md')];
  const others = ['people/anna.md.tmp', temp('people/anna.txt'), temp('company/plan.md')].sort();
  const all = [...unfinished, ...others].sort();
  const mine = [p.memory(null), p.shared];
  const theirs = [p.memory(kims), pcMemoryDir(p.at(kims))!];
  for (const root of [...mine, ...theirs]) for (const rel of all) p.put(root, rel, 'half', 3 * 24 * 60); // a copy has its note's time, days ago
  const beside = (root: string) => temps(root).filter((rel) => !rel.startsWith('.users/'));
  for (const later of [0, DAY - MINUTE]) {
    syncPersonMemory(p.memory(null), p.shared, Date.now() + later);
    for (const root of mine) assert.deepEqual(beside(root), all, 'another start may be writing it');
  }
  assert.deepEqual(syncPersonMemory(p.memory(null), p.shared, Date.now() + DAY + MINUTE), { brought: 0, kept: 0 });
  for (const root of mine) assert.deepEqual(beside(root), others);
  for (const root of theirs) assert.deepEqual(temps(root), all, 'another user\'s are not looked at');
});

/** From now on nothing can be put in the place of a held file, as on Windows while another program has it open; answers with the end of that. */
function holding(t: TestContext, held: (file: string) => boolean): () => void {
  const rename = fs.renameSync;
  const end = () => { fs.renameSync = rename; syncBuiltinESMExports(); };
  t.after(end);
  fs.renameSync = (from, to) => {
    if (held(String(to))) throw Object.assign(new Error('EPERM: operation not permitted, rename'), { code: 'EPERM' });
    rename(from, to);
  };
  syncBuiltinESMExports();
  return end;
}
const isAnna = (file: string) => path.basename(file) === path.basename(ANNA);

test('a note whose place is held is copied over it', (t) => {
  apart(t);
  const p = pc();
  p.put(p.memory(null), ANNA, 'Anna, newer');
  p.put(p.shared, ANNA, 'Anna, older', 50);
  const next = p.more();
  const end = holding(t, isAnna);
  assert.deepEqual(p.start(null), { brought: 0, kept: 1 });
  assert.deepEqual(notes(p.shared), { [ANNA]: 'Anna, newer' });
  p.start(next);
  assert.deepEqual(notes(p.memory(next)), { [ANNA]: 'Anna, newer' });
  end();
  assert.deepEqual([...temps(p.shared), ...temps(p.memory(next))], []);
});

test('a note that cannot be put in place now holds up no other, and comes at a later start', (t) => {
  apart(t);
  const p = pc();
  const big = 'Anna. '.repeat(800_000); // more than is copied over in one step (writer.ts putInPlaceSync)
  p.put(p.memory(null), ANNA, big);
  p.put(p.memory(null), BEN, 'Ben');
  p.put(p.memory(null), CARA, 'Cara');
  let end = holding(t, isAnna);
  assert.throws(() => p.start(null), { code: 'EPERM' });
  assert.deepEqual(notes(p.shared), { [BEN]: 'Ben', [CARA]: 'Cara' });
  end();
  assert.deepEqual(p.start(null), { brought: 0, kept: 1 });

  const next = p.more();
  const DAN = 'people/dan.md';
  p.put(p.memory(next), DAN, 'Dan');
  end = holding(t, isAnna);
  assert.throws(() => p.start(next), { code: 'EPERM' });
  assert.deepEqual(notes(p.memory(next)), { [BEN]: 'Ben', [DAN]: 'Dan', [CARA]: 'Cara' });
  assert.equal(notes(p.shared)[DAN], 'Dan', 'and its own go out');
  end();
  assert.deepEqual(p.start(next), { brought: 1, kept: 0 });
  assert.equal(notes(p.memory(next))[ANNA], big);
  rmSync(path.join(p.memory(next), ANNA)); // by hand, past the app
  assert.deepEqual(p.start(next), { brought: 0, kept: 0 }, 'all are in now: brought in once');
  assert.deepEqual([...temps(p.shared), ...temps(p.memory(next))], []);
});

test('a note with a name as long as a disk takes goes out and comes in like any other', (t) => {
  apart(t);
  const p = pc();
  const long = `people/${'a'.repeat(250)}.md`;
  p.write(null, long, 'Lou on somebody');
  assert.deepEqual(notes(p.shared), { [long]: 'Lou on somebody' });
  const next = p.more();
  assert.deepEqual(p.start(next), { brought: 1, kept: 0 });
  assert.deepEqual(notes(p.memory(next)), { [long]: 'Lou on somebody' });
});

for (const who of ['Lou', 'Kim', 'Lou, switched off'] as const) {
  test(`a start stopped at any moment leaves every note whole, and the next start has them all (${who})`, (t) => {
    const on = who !== 'Lou, switched off';
    apart(t, on);
    const [fresh, older] = ['Anna, newer. '.repeat(40), 'Anna, older. '.repeat(30)];
    const [here, there] = ['Ben, only in the company. '.repeat(40), 'Cara, only beside it. '.repeat(40)];
    const all = { [ANNA]: fresh, [BEN]: here, [CARA]: there };
    const whole = new Set([fresh, older, here, there]);
    let left = 0;
    const places = stoppedEverywhere(() => {
      const p = pc();
      const kims = p.added(p.kim());
      const [mine, other] = who === 'Kim' ? [kims, null] : [null, kims];
      const to = pcMemoryDir(p.at(mine))!;
      p.put(p.memory(mine), ANNA, fresh, 5);
      p.put(p.memory(mine), BEN, here, 5);
      p.put(to, ANNA, older, 50);
      p.put(to, CARA, there, 5);
      p.write(other, ANNA, 'The other user on Anna', 1);
      return { p, mine, other, to };
    }, ({ p, mine }) => ({ work: 'notes', app: p.at(mine), input: { root: p.memory(mine) }, on }), ({ p, mine, other, to }, stopAt) => {
      for (const root of [p.memory(mine), to]) {
        for (const [rel, text] of Object.entries(notes(root))) assert(whole.has(text), `${rel} is whole after a stop at change ${stopAt}`);
      }
      assert.equal(notes(p.memory(mine))[ANNA], fresh);
      assert.equal(notes(p.memory(mine))[BEN], here);
      assert.equal(notes(to)[CARA], there);
      p.start(mine);
      assert.deepEqual(notes(p.memory(mine)), all, `after a stop at change ${stopAt}`);
      assert.deepEqual(notes(to), all, `after a stop at change ${stopAt}`);
      left += [p.memory(mine), to].flatMap((root) => temps(root)).length;
      syncPersonMemory(p.memory(mine), to, Date.now() + DAY + MINUTE);
      assert.deepEqual([p.memory(mine), to].flatMap((root) => temps(root)), [], `nothing unfinished stays after a stop at change ${stopAt}`);
      const others = { [ANNA]: 'The other user on Anna' };
      assert.deepEqual(notes(p.memory(other)), others);
      assert.deepEqual(notes(pcMemoryDir(p.at(other))!), others);
    });
    assert(places >= 10, `stopped at ${places} places`);
    assert(left > 0, 'some of these stops left a copy unfinished');
  });
}
