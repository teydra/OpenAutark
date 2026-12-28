// 2.1.87: a headless runtime's start with a join code (remote/headless-join.ts) – one try, a few more while no device of
// the company is reachable yet, one line per outcome and never the code; a start that is in a company already skips it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { FIND_FOR_MS, joinOnStart, type HeadlessJoinDeps } from '../../../src/runtime/remote/headless-join.ts';
import { NO_INVITE_DEVICE } from '../../../src/runtime/remote/find.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { RemoteOutgoing } from '../../../src/shared/model/remote.ts';
import { AccountRepo } from '../../../src/runtime/accounts/repo.ts';
import { row } from '../accounts/harness.ts';
import { World, settle } from '../company/rig.ts';

const CODE = 'AJ1-123456789-AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const SECRET = CODE.slice(-43);

function fake(connect: (n: number) => Promise<RemoteOutgoing>, states: Array<RemoteOutgoing | undefined> = []) {
  let now = 0;
  let calls = 0;
  let companyId: string | undefined;
  const lines: string[] = [];
  const deps: HeadlessJoinDeps = {
    remote: {
      ids: () => (companyId ? { companyId } : {}),
      keyReady: async () => !!companyId,
      connect: async () => connect(++calls),
      state: () => {
        const outgoing = states.length > 1 ? states.shift() : states[0];
        if (outgoing?.status === 'accepted') companyId = '123456789';
        return { self: { deviceId: 'dev_x', name: 'x', fingerprint: 'f', findable: true }, incoming: [], ...(outgoing ? { outgoing } : {}) };
      },
    },
    line: (text) => lines.push(text),
    now: () => now,
    sleep: async (ms) => { now += ms; },
  };
  return { deps, lines, calls: () => calls, setCompany: (id: string) => { companyId = id; } };
}
const asked = (status: RemoteOutgoing['status'], reason?: string): RemoteOutgoing => ({
  id: 'ro_1', typed: '123456789', kind: 'company', company: 'Alpha Co', invite: true, deviceId: 'dev_a', name: 'Alpha', fingerprint: 'f', code: '', status, expiresAt: 0,
  ...(reason ? { reason } : {}),
});

test('in a company already: the code is not used (a restart with the same environment changes nothing)', async () => {
  const run = fake(async () => { throw new Error('not asked'); });
  run.setCompany('987654321');
  assert.equal(await joinOnStart(run.deps, CODE), 'already');
  assert.equal(run.calls(), 0);
  assert.match(run.lines[0], /in company 987654321 already/);
});

test('a company waiting for its number is not replaced on a restart', async () => {
  const run = fake(async () => { throw new Error('not asked'); });
  run.deps.remote.keyReady = async () => true;
  assert.equal(await joinOnStart(run.deps, CODE), 'already');
  assert.equal(run.calls(), 0);
  assert.match(run.lines[0], /in a company already/);
});

test('not a join code: one clear line, nothing asked', async () => {
  const run = fake(async () => { throw new Error('not asked'); });
  assert.equal(await joinOnStart(run.deps, '123456789'), 'failed');
  assert.equal(run.calls(), 0);
  assert.match(run.lines[0], /not a join code/);
});

test('no device of the company reachable yet: it tries again for three minutes, says so once, then joins', async () => {
  const run = fake(async (n) => {
    if (n < 4) throw new WorkforceError('not_found', NO_INVITE_DEVICE);
    return asked('waiting');
  }, [asked('waiting'), asked('waiting'), asked('accepted')]);
  assert.equal(await joinOnStart(run.deps, CODE), 'joined');
  assert.equal(run.calls(), 4);
  assert.equal(run.lines.filter((line) => line.includes('Trying again')).length, 1);
  assert.match(run.lines.at(-1)!, /^\[join\] joined Alpha Co \(company 123456789\) through Alpha\.$/);
  assert.ok(run.lines.every((line) => !line.includes(SECRET) && !line.includes('AJ1-')), 'the code is in no line');
});

test('still unreachable after three minutes: it fails with the reason', async () => {
  const run = fake(async () => { throw new WorkforceError('unavailable', 'The meeting server is not reachable.'); });
  assert.equal(await joinOnStart(run.deps, CODE), 'failed');
  assert.equal(run.calls(), FIND_FOR_MS / 10_000 + 1);
  assert.match(run.lines.at(-1)!, /^\[join\] failed: The meeting server is not reachable\.$/);
});

test('a refusal (used, expired, not valid) ends it at once with the refusal', async () => {
  const run = fake(async () => { throw new WorkforceError('conflict', 'This join code was used already. Make a new one with devices.invite.'); });
  assert.equal(await joinOnStart(run.deps, CODE), 'failed');
  assert.equal(run.calls(), 1);
  assert.equal(run.lines.at(-1), '[join] failed: This join code was used already. Make a new one with devices.invite.');
});

test('an answer that is not accepted, or a request that went: a failed line', async () => {
  const declined = fake(async () => asked('waiting'), [asked('waiting'), asked('failed', 'This join code is not valid.')]);
  assert.equal(await joinOnStart(declined.deps, CODE), 'failed');
  assert.equal(declined.lines.at(-1), '[join] failed (failed): This join code is not valid.');
  const gone = fake(async () => asked('waiting'), [undefined]);
  assert.equal(await joinOnStart(gone.deps, CODE), 'failed');
  assert.match(gone.lines.at(-1)!, /ended without an answer/);
  const slow = fake(async () => asked('waiting'), [asked('waiting')]);
  assert.equal(await joinOnStart(slow.deps, CODE), 'failed');
  assert.match(slow.lines.at(-1)!, /no answer from the company in time/);
});

test('through the pairing flow: a fresh device joins with the code, and a second start skips it', async () => {
  const world = new World({ realNumbers: true });
  const a = await world.add('Alpha', 'http://10.0.0.1:47812');
  await settle();
  const { code } = await a.remote.invite({});
  const b = await world.add('Beta', 'http://10.0.0.2:47812', { setUp: false });
  const plans = new AccountRepo(b.db);
  plans.save(row('acc_mine', { provider: 'codex', auth: 'cli', thisPcOnly: true, onlyFor: { ref: 'nobody_there', at: 5 } }));
  const lines: string[] = [];
  const deps: HeadlessJoinDeps = { remote: b.remote, line: (text) => lines.push(text), now: () => b.clock.now(), sleep: () => settle(2) };
  assert.equal(await joinOnStart(deps, code), 'joined', lines.join('\n'));
  assert.equal(b.company.ids().companyId, a.company.ids().companyId);
  assert.equal(await joinOnStart(deps, code), 'already');
  assert.equal(a.remote.invites()[0].status, 'used');
  const person = a.numbers.user(b.numbers.self()!.user)!.ref;
  assert.deepEqual(plans.get('acc_mine')?.onlyFor, { ref: person, at: 5 }, 'the plan it brought is its person\'s by the company\'s list (company/joined.ts)');
  assert.ok(lines.every((line) => !line.includes(code.slice(-43))), lines.join('\n'));
});
