// What waits in a home until "New company" is open or the folder is a company (runtime/onboarding/home-steps.ts), and which
// ways out of a home begin it (user-home.ts leaveHome). The whole start with real services: home-begins.test.ts.
// Owns: order, once-only and the moment. Never: starts a runtime, a tool or a download.
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test, type TestContext } from 'node:test';
import { readHome } from '../../../src/host/user-home.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { Db } from '../../../src/runtime/db/database.ts';
import { finishFirstRun, markSetUp } from '../../../src/runtime/devices/connect.ts';
import { companyBegins, homeSteps, prepareCompany } from '../../../src/runtime/onboarding/home-steps.ts';
import { inHome, leaveHome } from '../../../src/runtime/onboarding/user-home.ts';
import { KvRepo } from '../../../src/runtime/store/kv.ts';
import { homePc } from '../host/home-fixture.ts';

type Services = Pick<RuntimeServices, 'db' | 'log' | 'settings'>;

function folder(step = 'tour') {
  const warned: Array<{ step?: string }> = [];
  const db = {} as Db; // only the key the two moments are found by
  const s = {
    db, log: { warn: (_line: string, data: { step?: string }) => { warned.push(data); } },
    settings: { get: () => ({ onboarding: { step } }) },
  } as unknown as Services;
  return { s, db, warned };
}

test('a folder that is no home runs every step where it stands, and an error is the start\'s', () => {
  const { s, db } = folder();
  const ran: string[] = [];
  const { prepare, begin } = homeSteps(s, false);
  const off = begin('one', () => { ran.push('one'); return () => ran.push('one off'); });
  prepare('two', () => { ran.push('two'); });
  assert.deepEqual(ran, ['one', 'two']);
  assert.throws(() => begin('three', () => { throw new Error('as before'); }), /as before/);
  companyBegins(db);
  off();
  assert.deepEqual(ran, ['one', 'two', 'one off']);
});

test('in a home nothing runs before its moment; each step then runs once, in the order of the start', () => {
  const { s, db } = folder();
  const ran: string[] = [];
  const { prepare, begin } = homeSteps(s, true);
  begin('a', () => { ran.push('a'); });
  prepare('b', () => { ran.push('b'); });
  begin('c', () => { ran.push('c'); });
  prepare('d', () => { ran.push('d'); });
  assert.deepEqual(ran, []);
  prepareCompany(db);
  prepareCompany(db);
  assert.deepEqual(ran, ['b', 'd']);
  companyBegins(db);
  companyBegins(db);
  assert.deepEqual(ran, ['b', 'd', 'a', 'c']);
});

test('a company that begins without "New company" gets what that would have prepared first', () => {
  const { s, db } = folder();
  const ran: string[] = [];
  const { prepare, begin } = homeSteps(s, true);
  begin('company', () => { ran.push('company'); });
  prepare('tools', () => { ran.push('tools'); });
  companyBegins(db);
  assert.deepEqual(ran, ['tools', 'company']);
});

test('a step the start reaches after its moment runs at once', () => {
  const { s, db } = folder();
  const ran: string[] = [];
  const { prepare, begin } = homeSteps(s, true);
  companyBegins(db);
  begin('late', () => { ran.push('late'); });
  prepare('late too', () => { ran.push('late too'); });
  assert.deepEqual(ran, ['late', 'late too']);
});

test('the end of the app drops a step that still waits and ends one that ran, once', () => {
  const { s, db } = folder();
  const ran: string[] = [];
  const { begin } = homeSteps(s, true);
  const waiting = begin('waiting', () => { ran.push('waiting'); });
  const running = begin('running', () => { ran.push('running'); return () => ran.push('running off'); });
  waiting();
  companyBegins(db);
  running();
  running();
  assert.deepEqual(ran, ['running', 'running off']);
});

test('a step that fails after Start is written down by name, and the next one still runs', () => {
  const { s, db, warned } = folder();
  const ran: string[] = [];
  const { begin } = homeSteps(s, true);
  begin('broken', () => { throw new Error('test'); });
  begin('next', () => { ran.push('next'); });
  companyBegins(db);
  assert.deepEqual(ran, ['next']);
  assert.deepEqual(warned.map((data) => data.step), ['broken']);
});

test('a home closed on a later card prepares at its start, and still begins nothing', () => {
  for (const [step, expected] of [['tour', []], ['ai', ['tools']], ['about', ['tools']]] as const) {
    const { s } = folder(step);
    const ran: string[] = [];
    const { prepare, begin } = homeSteps(s, true);
    prepare('tools', () => { ran.push('tools'); });
    begin('company', () => { ran.push('company'); });
    assert.deepEqual(ran, expected, step);
  }
});

test('the start holds exactly these steps back, in this order', () => {
  // A step of the start that is new and belongs to a company goes through begin or prepare too, and then stands here.
  const source = readFileSync(new URL('../../../src/runtime/main.ts', import.meta.url), 'utf8');
  const steps = [...source.matchAll(/\b(begin|prepare)\('([^']+)'/g)].map((found) => `${found[1]} ${found[2]}`);
  assert.deepEqual(steps, [
    'prepare shells', 'begin Manager', 'begin archived chats', 'begin private chats', 'begin text feed',
    'begin text reviews', 'begin tasks given twice', 'begin feed tasks', 'begin data tasks', 'begin first answer', 'begin GitHub sign-in',
    'begin company picture', 'begin old schedules', 'begin face tasks', 'begin portrait switch', 'begin picture task',
    'begin timed tasks and watches', 'prepare plan proofs', 'prepare plan readings', 'prepare models', 'begin public library',
    'prepare AI tools', 'prepare newer AI tools', 'prepare PowerShell 7',
  ]);
});

/** A real home on a private test PC, with one step of each line that says when it ran. */
function home(t: TestContext) {
  const p = homePc(t);
  p.home(1);
  const { s, db, say, listeners } = p.boot(1);
  const ran: string[] = [];
  assert.ok(inHome(db));
  const warn = () => assert.fail('no step may fail here');
  const steps = homeSteps({ ...s, log: { warn } } as unknown as Services, inHome(db));
  steps.begin('company', () => { ran.push('company'); });
  steps.prepare('tools', () => { ran.push('tools'); });
  return { p, s, db, kv: new KvRepo(db), ran, say, listeners };
}

test('a join begins the company when its first run is finished, not when it is committed', (t) => {
  const { s, db, kv, ran, say } = home(t);
  leaveHome(db, () => db.tx(() => {
    kv.set('company', 'key', {}, 1);
    kv.set('company', 'joining', {}, 1);
  }));
  assert.deepEqual(ran, []);
  finishFirstRun({ ...s, settings: { ...s.settings, update: () => say('done') } } as unknown as Parameters<typeof finishFirstRun>[0]);
  assert.deepEqual(ran, ['tools', 'company']);
});

test('nothing begins before the outer transaction is written', (t) => {
  const { s, db, ran, listeners } = home(t);
  db.tx(() => {
    markSetUp(s);
    assert.deepEqual(ran, []);
  });
  assert.deepEqual(ran, ['tools', 'company']);
  assert.equal(listeners(), 0, 'a company does not follow the step any more');
});

test('a set-up that fails or is rolled back begins nothing; the next one that stands does', (t) => {
  const { s, db, kv, ran } = home(t);
  assert.throws(() => leaveHome(db, () => { throw new Error('test'); }), /test/);
  assert.throws(() => db.tx(() => {
    markSetUp(s);
    throw new Error('rolled back');
  }), /rolled back/);
  assert.ok(!kv.has('company.state', 'setUp'));
  assert.deepEqual(ran, []);
  markSetUp(s);
  assert.deepEqual(ran, ['tools', 'company']);
});

test('the step changes in the settings file or on another device: a home prepares and begins like after its own cards', (t) => {
  const { p, db, ran, say, listeners } = home(t);
  say('tour');
  assert.deepEqual(ran, []);
  say('ai');
  say('about');
  assert.deepEqual(ran, ['tools']);
  assert.ok(inHome(db));
  say('done');
  assert.equal(readHome(p.first), undefined);
  assert.deepEqual(ran, ['tools', 'company']);
  assert.equal(listeners(), 0);
});

test('a save on the way out says "done" before the way out is through: the company begins once, after it', (t) => {
  const { db, ran, say } = home(t);
  leaveHome(db, () => {
    say('done');
    assert.deepEqual(ran, []);
  });
  assert.deepEqual(ran, ['tools', 'company']);
});

test('a save on the way out fails, but it found "done" in the settings file: the company begins, and no mark comes back', (t) => {
  const { p, db, ran, say } = home(t);
  writeFileSync(path.join(p.first, 'settings.json'), JSON.stringify({ onboarding: { completed: true, step: 'done' } }));
  assert.throws(() => leaveHome(db, () => {
    say('done');
    throw new Error('disk full');
  }), /disk full/);
  assert.deepEqual(ran, ['tools', 'company']);
  assert.equal(readHome(p.first), undefined);
});

test('"done" is in the settings file, and the transaction around it is taken back: the company begins all the same, once', async (t) => {
  const { db, ran, say, listeners } = home(t);
  assert.throws(() => db.tx(() => {
    say('done');
    assert.deepEqual(ran, []);
    throw new Error('rolled back');
  }), /rolled back/);
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(ran, ['tools', 'company']);
  assert.equal(listeners(), 0);
  say('done');
  await new Promise((resolve) => { setImmediate(resolve); });
  assert.deepEqual(ran, ['tools', 'company']);
});
