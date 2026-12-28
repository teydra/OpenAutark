// The gate of the person's own Moonwalk job: what a security switch of theirs holds for agents is left for them to press. The
// person sits in front of the page, so nobody is asked and no card appears; the job ends with the button's name instead.
// Owns: these assertions, against the real security service and settings. Never: a real page or real words of a person.

import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import os from 'node:os';
import path from 'node:path';
import { harness } from '../chat/harness.ts';
import { SettingsStore } from '../../../src/runtime/settings/service.ts';
import { Security } from '../../../src/runtime/security/service.ts';
import { securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';
import type { TargetRead } from '../../../src/shared/model/commit-target.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { MoonCommand } from '../../../src/runtime/moonwalk/types.ts';
import { personGate } from '../../../src/runtime/browser/moon-gate.ts';
import { cleanupB055 } from './b055-fakes.ts';

after(cleanupB055);

const SEND: TargetRead = { role: 'button', name: 'Send', url: 'https://mail.example/compose', inForm: true, formHasText: true, formHasPayment: false, textHash: 'hash-a', preview: 'Hello team' };
const PAY: TargetRead = { role: 'button', name: 'Place order', url: 'https://shop.example/checkout', inForm: true, formHasText: false, formHasPayment: true, textHash: '', preview: '' };
const MENU: TargetRead = { role: 'button', name: 'Open menu', url: 'https://mail.example/inbox', inForm: false, formHasText: false, formHasPayment: false, textHash: '', preview: '' };
const press: MoonCommand = { do: 'press', n: 100 };

function rig(mode: 'trust' | 'secure', switches: Partial<Record<'message' | 'publish' | 'money', 'yes' | 'ask'>> = {}) {
  const h = harness();
  const settings = new SettingsStore({ db: h.db, bus: h.bus, clock: h.clock, env: { locale: 'en-US', timezone: 'UTC' } });
  settings.update({ profile: { name: 'Mia' }, security: { ...securityDefaults(mode), ...switches } } as never);
  const services = Object.assign(h.services, { settings }) as unknown as RuntimeServices;
  const at = (name: string) => path.join(os.tmpdir(), `wf-moon-gate-${name}`);
  services.paths = { data: at('data'), workspace: at('work'), resources: at('res'), temp: at('tmp') } as RuntimeServices['paths']; // without them every look at a switch throws, and that counts as held
  const security = new Security({ services: () => services, waitMs: 5_000 });
  services.security = security;
  const seen = { reads: 0 };
  const gate = personGate(services);
  return {
    security, seen,
    judge: (target: TargetRead | null, command = press) => gate(command, async () => { seen.reads += 1; return target; }),
    gate,
  };
}

test('a send the person wants to be asked about is left for them, by its name, and no card appears', async () => {
  const r = rig('secure', { message: 'ask' });
  const verdict = await r.judge(SEND);
  assert.match(verdict.blocked ?? '', /^The next press would .*\("Send"\)\. Your security settings ask before that, so I left it for you to press\.$/);
  assert.equal(r.security.requests().length, 0);
});

test('money is left for the person in Secure mode', async () => {
  const r = rig('secure');
  assert.match((await r.judge(PAY)).blocked ?? '', /\("Place order"\)/);
});

test('a press that sends nothing goes on', async () => {
  assert.deepEqual(await rig('secure', { message: 'ask' }).judge(MENU), {});
});

test('with every switch open the page is not even read', async () => {
  const r = rig('trust');
  assert.deepEqual(await r.judge(SEND), {});
  assert.equal(r.seen.reads, 0);
});

test('Trust AI holds nothing, whatever an older Ask stored there says', async () => {
  const r = rig('trust', { message: 'ask', publish: 'ask', money: 'ask' });
  assert.deepEqual(await r.judge(SEND), {});
  assert.deepEqual(await r.judge(PAY), {});
});

test('in Secure mode a send the person allowed goes on, and money still stays with them', async () => {
  const r = rig('secure', { message: 'yes', publish: 'yes', money: 'yes' });
  assert.deepEqual(await r.judge(SEND), {});
  assert.match((await r.judge(PAY)).blocked ?? '', /\("Place order"\)/);
});

test('a thing that is gone is looked for again; the person at the page is no refusal', async () => {
  const r = rig('secure', { message: 'ask' });
  assert.deepEqual(await r.judge(null), { retry: '100 is not on the page any more' });
  const theirs = new WorkforceError('conflict', 'The person is using this tab.');
  await assert.rejects(r.gate(press, async () => { throw theirs; }), (error) => error === theirs);
});
