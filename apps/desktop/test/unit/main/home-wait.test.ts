// What main holds back while a folder is only a user's home (main/home-wait.ts): the moments themselves, and that desktop.ts
// starts the bubble, "Stop all agent work", the start at sign-in and the wake helper by them alone.
// Owns: when they may start. Never: starts Electron, a runtime or a helper. The mark while a runtime runs:
// onboarding/home-begins.test.ts.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { readHome, USER_HOME_FILE, writeHome } from '../../../src/host/user-home.ts';
import { homeWait } from '../../../src/main/home-wait.ts';
import { markSetUp } from '../../../src/runtime/devices/connect.ts';
import { companyWaits, homeSteps } from '../../../src/runtime/onboarding/home-steps.ts';
import { inHome, leaveHome } from '../../../src/runtime/onboarding/user-home.ts';
import { userHomes } from '../../../src/shared/model/my-id.ts';
import { homePc } from '../host/home-fixture.ts';

const at = (step: string) => ({ onboarding: { step } });
const ai = at('ai'), about = at('about'), done = at('done');

/** Main's side for one folder, with what it started, in order. */
function main(dir: string) {
  const did: string[] = [];
  const note = (what: string) => () => { did.push(what); };
  return { did, home: homeWait(dir, { bubble: note('bubble'), workStop: note('stop'), began: note('began') }) };
}

test('without homes nothing ever waits, whatever stands in the folder', (t) => {
  const pc = homePc(t);
  pc.home(1);
  userHomes.on = false; // the fixture puts back what it found
  const { home, did } = main(pc.folder(1));
  assert.equal(home.waits(), false);
  assert.equal(home.isHome(), false);
  home.up();
  home.shown();
  home.up(); // the runtime started again
  assert.deepEqual(did, ['stop', 'bubble', 'stop']);
  assert.equal(home.before(ai, done), ai);
  assert.equal(home.before(null, done), null);
});

test('a home starts nothing; its first company starts all of it once and counts as a first load', (t) => {
  const pc = homePc(t);
  pc.home(1);
  const { s } = pc.boot(1);
  const { home, did } = main(pc.folder(1));
  home.shown();
  home.up();
  assert.equal(home.before(null, ai), null);
  assert.equal(home.before(ai, about), ai);
  home.up();
  assert.equal(home.waits(), true);
  assert.equal(home.isHome(), true);
  assert.deepEqual(did, []);
  markSetUp(s);
  assert.equal(home.isHome(), false, 'an end right now starts the wake helper');
  assert.equal(home.before(about, done), null);
  assert.equal(home.waits(), false);
  assert.deepEqual(did, ['bubble', 'stop', 'began']);
  assert.equal(home.before(done, done), done);
  home.up();
  assert.deepEqual(did, ['bubble', 'stop', 'began', 'stop']);
});

test('the runtime starts again right after Start: the settings that come then still count as a first load', (t) => {
  const pc = homePc(t);
  pc.home(1);
  const { s } = pc.boot(1);
  const { home, did } = main(pc.folder(1));
  home.up();
  home.before(null, about);
  markSetUp(s);
  home.up();
  assert.deepEqual(did, ['stop', 'began'], 'no bubble before the main page');
  assert.equal(home.before(about, done), null);
  home.shown();
  assert.deepEqual(did, ['stop', 'began', 'bubble']);
});

test('a company waits only until its runtime is up, also when its settings cannot be read', (t) => {
  const pc = homePc(t);
  pc.add(1);
  const { s } = pc.boot(1, { step: 'done' });
  markSetUp(s);
  const { home, did } = main(pc.folder(1));
  assert.equal(home.waits(), true);
  assert.equal(home.isHome(), false, 'an end before that starts the wake helper');
  home.up();
  assert.equal(home.waits(), false);
  assert.deepEqual(did, ['stop', 'began']);
});

test('a Start that fails: the mark is away for a moment, and main goes on waiting', (t) => {
  const pc = homePc(t);
  pc.home(1);
  const { s, db } = pc.boot(1);
  const { home, did } = main(pc.folder(1));
  home.shown();
  home.up();
  const still = (when: string) => {
    assert.equal(home.before(ai, about), ai, when);
    assert.equal(home.waits(), true, when);
    assert.equal(home.isHome(), true, when);
    assert.deepEqual(did, [], when);
  };
  assert.throws(() => leaveHome(db, () => {
    assert.equal(readHome(pc.folder(1)), undefined);
    still('during it');
    throw new Error('disk full');
  }), /disk full/);
  assert.ok(readHome(pc.folder(1)));
  still('after it');
  assert.throws(() => db.tx(() => {
    markSetUp(s);
    throw new Error('rolled back');
  }), /rolled back/);
  still('"set up" was taken back');
  markSetUp(s);
  assert.equal(home.before(about, done), null);
  assert.deepEqual(did, ['bubble', 'stop', 'began']);
});

test('a settings file that says "done" but was not taken starts nothing', (t) => {
  const pc = homePc(t);
  pc.home(1);
  const { home, did } = main(pc.folder(1));
  home.shown();
  home.up();
  writeFileSync(path.join(pc.folder(1), 'settings.json'), JSON.stringify(done));
  assert.equal(home.before(ai, about), ai);
  assert.equal(home.waits(), true);
  assert.equal(home.isHome(), true);
  assert.deepEqual(did, []);
  assert.equal(home.before(about, done), null, 'taken now');
  assert.deepEqual(did, ['bubble', 'stop', 'began']);
});
test('the settings already say "done", the folder cannot be asked: that is enough', (t) => {
  const pc = homePc(t);
  pc.home(1);
  const { home, did } = main(pc.folder(1));
  home.up();
  writeFileSync(path.join(pc.folder(1), 'workforce.db'), 'no database');
  assert.equal(home.before(ai, about), ai);
  assert.deepEqual(did, []);
  assert.equal(home.before(about, done), null);
  assert.deepEqual(did, ['stop', 'began']);
});

test('a marked folder that cannot be read is no company yet, a folder without a mark is one', (t) => {
  const pc = homePc(t);
  const broken: Array<[string, string]> = [['workforce.db', 'no database'], ['settings.json', '{'], [USER_HOME_FILE, '{']];
  for (const [n, [name, text]] of broken.entries()) {
    pc.home(n + 1);
    writeFileSync(path.join(pc.folder(n + 1), name), text);
    const { home, did } = main(pc.folder(n + 1));
    assert.equal(home.isHome(), true, `${name}, before the runtime was up`);
    home.up();
    assert.equal(home.waits(), true, name);
    assert.equal(home.isHome(), true, name);
    assert.deepEqual(did, [], name);
  }
  pc.add(4);
  writeFileSync(path.join(pc.folder(4), 'settings.json'), '{');
  const { home, did } = main(pc.folder(4));
  home.up();
  assert.equal(home.waits(), false);
  assert.deepEqual(did, ['stop', 'began']);
});

test('a mark that no longer counts holds no company back: an old one, or somebody else\'s', (t) => {
  const pc = homePc(t);
  pc.home(1);
  writeFileSync(path.join(pc.folder(1), 'settings.json'), JSON.stringify(done));
  writeHome(pc.add(2), { user: pc.registered() });
  for (const n of [1, 2]) {
    const { home, did } = main(pc.folder(n));
    home.up();
    assert.equal(home.waits(), false);
    assert.deepEqual(did, ['stop', 'began']);
  }
});

test('desktop.ts starts what belongs to a company only by those moments', () => {
  const source = readFileSync(new URL('../../../src/main/desktop.ts', import.meta.url), 'utf8');
  const lines = source.split('\n');
  const only = (start: string, guard: RegExp) => {
    const found = lines.filter((line) => line.includes(start));
    assert.equal(found.length, 1, `${start} stands in one place`);
    assert.match(found[0]!, guard, start);
  };
  only('bubble.start()', /const home = homeWait\(paths\.data, \{ bubble: \(\) => bubble\.start\(\)/);
  only('workStop.start()', /const home = homeWait\(.* workStop: \(\) => \{ void workStop\.start\(\)/);
  only('home.up(', /if \(status\.state === 'up'\) \{ home\.up\(status\.waits\); void screenCursor\.start\(\).*; void companyMenus\?\.refresh\(\); \}/); // the order from before there were homes
  only('startSleeper(waker)', /!home\.isHome\(\) && startSleeper\(waker\)/);
  only('dueFollower(', /dueFollower\(\(\) => !home\.waits\(\) && /);
  only('task.write(', /if \(registers && .*applyLauncher\(inHome \? 'off' : /);
  only('applyWaker(', /if \(registers && .*applyWaker\(!inHome && /);
  const launchers = [...source.matchAll(/applyLauncher\(('off'|inHome \? 'off')?/g)].map((found) => found[1]);
  assert.deepEqual(launchers, ["'off'", "inHome ? 'off'"], 'the other one takes a removed company away');
  assert.match(source, /settings\.onChange\(\(next, before\) => \{\s*const previous = home\.before\(before, next\), .*registers = !inHome \|\| !previous;/);
  assert.equal(source.split('home.shown()').length - 1, 2, 'the page has loaded, or a start in the background');
});

test('the runtime says whether a company runs: what stands in the folder for a moment decides nothing', (t) => {
  const pc = homePc(t);
  pc.home(1);
  const { s, db } = pc.boot(1);
  homeSteps({ ...s, log: { warn: () => {} } } as never, inHome(db)); // as at the runtime's start: its word comes from here
  const { home, did } = main(pc.folder(1));
  home.shown();
  writeFileSync(path.join(pc.folder(1), 'settings.json'), JSON.stringify(done)); // saved from outside, not read yet
  home.up(companyWaits(db));
  home.before(null, s.settings.get() as never);
  assert.equal(did.length, 0);
  writeFileSync(path.join(pc.folder(1), 'settings.json'), JSON.stringify(ai));
  assert.throws(() => leaveHome(db, () => { home.up(companyWaits(db)); throw new Error('the file is in use'); }), /in use/);
  home.before(null, ai);
  assert.equal(did.length, 0, 'the mark is away only until the Start is through');
  markSetUp(s);
  home.up(companyWaits(db));
  assert.ok(did.includes('began'));
});
