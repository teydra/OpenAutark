import { test } from 'node:test';
import assert from 'node:assert/strict';
import { PhoneLinks, type PhoneLinksDeps } from '../../../src/runtime/devices/phones/link.ts';
import type { SecureChannel } from '../../../src/shared/link/channel.ts';

function rig(enable: boolean) {
  const prior = process.env.AUTARK_PHONE_SYNC_TRACE;
  if (enable) process.env.AUTARK_PHONE_SYNC_TRACE = '1';
  else delete process.env.AUTARK_PHONE_SYNC_TRACE;
  const logs: string[] = [];
  const frames: Array<{ id: number; phoneSyncTrace?: string }> = [];
  const timer = new Map<number, () => void>();
  let nextTimer = 0;
  let receive = (_frame: object) => {};
  const deps = {
    scope: () => ({}), bus: { on: () => () => {} }, rpc: { attach: () => () => {} },
    log: { info: (message: string) => logs.push(message) },
    timers: { set: (run: () => void) => (timer.set(++nextTimer, run), nextTimer), clear: (id: number) => timer.delete(id) },
  } as unknown as PhoneLinksDeps;
  let links: PhoneLinks;
  try { links = new PhoneLinks(deps); }
  finally {
    if (prior === undefined) delete process.env.AUTARK_PHONE_SYNC_TRACE;
    else process.env.AUTARK_PHONE_SYNC_TRACE = prior;
  }
  const channel = {
    closed: false, onClose: () => {},
    onMessage: (fn: typeof receive) => { receive = fn; },
    send: (frame: (typeof frames)[number], written?: () => void) => { frames.push(frame); written?.(); },
    close: () => {},
  } as unknown as SecureChannel;
  links.add(channel, 'private-device', 'direct');
  return {
    call: (method = 'sync.lists') => links.call('private-device', method, { message: 'private-params' }),
    reply: (index: number) => receive({ id: frames[index].id, phoneSyncTrace: frames[index].phoneSyncTrace, result: 'private-result' }),
    expire: () => [...timer.values()].at(-1)?.(),
    logs, frames,
  };
}

test('sync calls carry distinct random tags across the wire, reply and timeout; diagnostics contain no payload', async () => {
  const r = rig(true);
  const a = r.call();
  const b = r.call();
  const expired = assert.rejects(b, /did not answer/);
  const [first, second] = r.frames.map((frame) => frame.phoneSyncTrace);
  assert.match(first ?? '', /^[0-9a-f]{32}$/);
  assert.match(second ?? '', /^[0-9a-f]{32}$/);
  assert.notEqual(first, second);
  r.reply(0);
  assert.equal(await a, 'private-result');
  r.expire();
  await expired;
  const parsed = r.logs.map((line) => {
    const row = /^phone-sync-trace ([0-9a-f]{32}) (pc-[a-z-]+) ms=([0-9]+) path=direct$/.exec(line);
    assert.ok(row, line);
    return [row[1], row[2]];
  });
  assert.deepEqual(parsed, [
    [first, 'pc-queue'], [first, 'pc-wire-write'],
    [second, 'pc-queue'], [second, 'pc-wire-write'],
    [first, 'pc-receive-result'], [second, 'pc-timeout'],
  ]);
});

test('with tracing off, sync frames and deadlines add no tag and nothing is logged', async () => {
  const r = rig(false);
  const deadline = assert.rejects(r.call(), /did not answer/);
  assert.deepEqual(r.frames, [{ id: 1, method: 'sync.lists', params: { message: 'private-params' } }]);
  r.expire();
  await deadline;
  assert.deepEqual(r.logs, []);
});

test('explicit tracing does not touch non-sync calls', async () => {
  const r = rig(true);
  const answer = r.call('phoneUse.request');
  assert.equal('phoneSyncTrace' in r.frames[0], false);
  r.reply(0);
  await answer;
  assert.deepEqual(r.logs, []);
});
