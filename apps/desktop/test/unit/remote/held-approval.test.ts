// Synthetic holder state only. No pairing, credentials or evidence of protected human presence.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import type { ClientScope } from '../../../src/shared/api/protocol.ts';
import { mayAccept } from '../../../src/runtime/company/rules.ts';
import type { Numbers } from '../../../src/runtime/numbers/types.ts';
import { TargetRequests, type TargetDeps } from '../../../src/runtime/remote/requests.ts';
import { withCaller } from '../../../src/runtime/rpc/caller.ts';

function heldJoin() {
  const numbers = {
    deviceByKey: (key) => key === 'holder' ? { user: 1 } : undefined,
    user: (n) => n === 1 ? { n, kind: 'human', role: 'member', status: 'active' } : undefined,
  } as Numbers;
  const effects: string[] = [];
  const deps: Partial<TargetDeps> = {
    now: () => 0,
    person: () => 'Alex',
    mayAccept: (decider, user) => mayAccept(numbers, decider ?? 'holder', user),
    changed: () => { effects.push('changed'); },
    link: async () => { effects.push('link'); },
  };
  const target = new TargetRequests(deps as TargetDeps);

  // Seed the state after reveal without a handshake or a production test hook.
  const sessions = target['bySession'];
  type Request = NonNullable<ReturnType<typeof sessions.get>>;
  const shown: Partial<Request> = {
    id: 'rr_0000000000000001', session: 'synthetic', stage: 'shown', expiresAt: 300_000,
    meaning: { kind: 'personal', user: 1 }, label: 'New phone',
    info: { id: 'dev_newphone001', name: 'New phone', kind: 'phone', pub: 'synthetic', addresses: [] },
    waiters: new Set([() => { effects.push('wake'); }]),
  };
  const request = shown as Request;
  sessions.set(request.session, request);
  return { target, request, effects };
}

test('agent authority cannot consume a shown join even when the holder may decide for this user', () => {
  const { target, request, effects } = heldJoin();
  const before = target.incoming();
  assert.equal(before[0].id, request.id);
  for (const scope of [
    { kind: 'owner', agentId: 'ag_alex' },
    { kind: 'owner', agentId: 'ag_alex', person: true },
    { kind: 'owner' },
    { kind: 'agent', agentId: 'ag_alex', runId: 'run_alex' },
    { kind: 'external', memberId: 'agent', conversationId: 'chat', tokenId: 'synthetic' },
    { kind: 'device', deviceId: 'insecure', secure: false },
    { kind: 'peer', deviceId: 'other' },
  ] satisfies ClientScope[]) {
    assert.throws(() => withCaller({ scope }, () =>
      target.decide(request.id, true, { name: 'Renamed', replace: true })), { code: 'forbidden' });
    assert.deepEqual(target.incoming(), before);
    assert.equal(request.accepted, undefined);
    assert.equal(request.info.name, 'New phone');
    assert.deepEqual(effects, []);
  }

  // Trust AI already permits this caller to decline, subject to the holder's device authorization.
  withCaller({ scope: { kind: 'owner', agentId: 'ag_alex' } }, () => {
    assert.throws(() => target.decide(request.id, false, {}, 'unknown'), { code: 'forbidden' });
    assert.deepEqual(target.incoming(), before);
    assert.deepEqual(effects, []);
    target.decide(request.id, false);
    assert.equal(request.stage, 'declined');
    assert.deepEqual(target.incoming(), []);
    assert.throws(() => target.decide(request.id, false), { code: 'not_found' });
    assert.deepEqual(effects, ['wake', 'changed']);
  });
});
