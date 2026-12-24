// One `device` for the phone (0.3.70): a phone by its number or ADB serial runs on the PC that holds it, which gets it as
// `serial`; `serial` and `phone` as agents named them still go through; a PC's number in their place, both at once or a
// phone nobody holds are refused with the way; an older PC gets single actions in its own words and steps not at all.
// Owns: these assertions and the rig. Never: a real phone, adb or a linked PC.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { WorkforceError } from '../../../src/shared/errors.ts';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { SCRIPT_SINCE } from '../../../src/runtime/phone/old-app.ts';
import { phoneTools } from '../../../src/runtime/phone/tools.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolDef } from '../../../src/runtime/tools/types.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { agent } from '../chat/harness.ts';

type Args = Record<string, unknown>;
const pc = (id: string, name: string, extra: Partial<Device> = {}): Device => ({
  id, name, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: { computerUse: true }, status: 'online', self: false, ...extra,
});
const handset = (id: string, name: string, n: number): Device => ({ ...pc(id, name, { n }), kind: 'phone', role: 'client', caps: {} });

// Tower (n2, today's Autark) holds the app phone Pixel (n4) and the ADB phone R58N123; Attic (n3, 0.3.69) holds Galaxy (n5);
// this PC holds the app phone Mine (n7) and the emulator EMU5554; nobody holds Lost (n6).
const DEVICES: Device[] = [
  pc('dev_self', 'Laptop', { self: true, n: 1 }),
  pc('dev_tower', 'Tower', { n: 2, caps: { computerUse: true, appPhones: ['dev_pixel'], adbPhones: ['R58N123'], version: '0.3.70' } as never }),
  pc('dev_attic', 'Attic', { n: 3, caps: { computerUse: true, appPhones: ['dev_galaxy'], version: '0.3.69' } as never }),
  handset('dev_pixel', 'Pixel', 4), handset('dev_galaxy', 'Galaxy', 5), handset('dev_lost', 'Lost', 6), handset('dev_mine', 'Mine', 7),
  pc('dev_inside', 'Pixel Linux', { n: 8, caps: { computerUse: false, onPhone: 'dev_pixel' } as never }),
];
const MODE = { key: 'computer', name: 'Computer', workspace: 'computer', tools: ['phone.*'] } as unknown as ModeInfo;

/** A phone tool that runs here without asking anyone and says which phone it got. */
const peek: ToolDef = {
  name: 'phone.peek', description: 'Peek at the phone', category: 'read', remote: true, onPhone: true,
  inputSchema: { type: 'object', properties: {}, additionalProperties: false },
  describe: () => ({ summary: 'Peek at the phone', reversible: true, external: false }),
  run: async (args) => ({ content: [{ type: 'text', text: `peeked here at ${String(args.serial)}` }] }),
};

function rig() {
  const forwarded: Array<{ deviceId: string; name: string; args: Args }> = [];
  const services = {
    devices: {
      self: () => DEVICES[0], list: () => DEVICES, online: (id: string) => id.startsWith('dev_') && DEVICES.some((device) => device.id === id && device.kind === 'pc'),
      call: async (deviceId: string, method: string, params: { name: string; args: Args }) => {
        if (method === 'ping') return { ok: true };
        if (method !== 'tools.call') throw new WorkforceError('unavailable', method);
        forwarded.push({ deviceId, name: params.name, args: params.args });
        return { content: [{ type: 'text', text: `ran on ${deviceId}` }] };
      },
    },
    phones: { here: () => ({ app: ['dev_mine'], adb: ['EMU5554'] }) },
    modes: { get: () => MODE },
    runs: { item: () => ({ id: 'ri_1' }), updateItem: () => undefined },
    db: { get: () => undefined, all: () => [] },
    secrets: { redact: (text: string) => text, list: () => [] },
    files: { put: async () => ({ id: 'file_1' }) },
    org: { list: () => [], get: () => undefined },
    log: { debug() {}, info() {}, warn() {}, error() {} },
  } as unknown as RuntimeServices;
  const registry = new Registry({ services: () => services });
  for (const tool of [...phoneTools({} as never), peek]) registry.register({ ...tool, worksWhen: undefined });
  const ctx = { agent: agent('ag_1', 'Mira', { mode: 'computer' }), runId: 'run_1', mode: 'computer', signal: new AbortController().signal, status: () => {} };
  let calls = 0;
  const call = async (name: string, args: Args) => {
    forwarded.length = 0;
    const out = await registry.call(name, args, ctx as never, `call_${++calls}`);
    return { out, text: out.content.map((part) => (part.type === 'text' ? part.text : '')).join('\n'), forwarded: [...forwarded] };
  };
  return { call };
}

test('a phone by its number or ADB serial runs on the PC that holds it, which gets it as serial', async () => {
  const { call } = rig();
  for (const [args, deviceId, serial] of [
    [{ device: 4 }, 'dev_tower', 'dev_pixel'],
    [{ device: 'R58N123' }, 'dev_tower', 'R58N123'],
    [{ serial: 'R58N123', device: 2 }, 'dev_tower', 'R58N123'],
    [{ phone: 4 }, 'dev_tower', 'dev_pixel'],
  ] as Array<[Args, string, string]>) {
    const seen = await call('phone.peek', args);
    assert.equal(seen.out.isError ?? false, false, `${JSON.stringify(args)}: ${seen.text}`);
    assert.deepEqual(seen.forwarded, [{ deviceId, name: 'phone.peek', args: { serial } }], JSON.stringify(args));
  }
  for (const [args, serial] of [[{ device: 7 }, 'dev_mine'], [{ serial: 'EMU5554' }, 'EMU5554'], [{ device: 'EMU5554' }, 'EMU5554']] as Array<[Args, string]>) {
    const seen = await call('phone.peek', args);
    assert.deepEqual([seen.text, seen.forwarded], [`peeked here at ${serial}`, []], JSON.stringify(args));
  }
});

test('a PC named as the phone, the phone named twice or a phone nobody holds is refused with the way, and nothing runs', async () => {
  const { call } = rig();
  for (const [args, why] of [
    [{ serial: 2 }, /2 Tower is a PC, not a phone: phone\.status lists the phones/],
    [{ phone: 1 }, /1 Laptop is a PC, not a phone/],
    [{ serial: 'R58N123', phone: 'R58N123' }, /Name the phone once, as device/],
    [{ device: 6 }, /6 Lost is not/],
  ] as Array<[Args, RegExp]>) {
    const seen = await call('phone.peek', args);
    assert.equal(seen.out.isError, true, JSON.stringify(args));
    assert.match(seen.text, why);
    assert.deepEqual(seen.forwarded, [], JSON.stringify(args));
  }
});

test('phone.act on another PC: one action goes in the words of its own tool, steps only to a PC that knows them', async () => {
  const { call } = rig();
  const tap = await call('phone.act', { action: 'tap', x: 1, y: 2, device: 5 });
  assert.deepEqual(tap.forwarded, [{ deviceId: 'dev_attic', name: 'phone.tap', args: { x: 1, y: 2, serial: 'dev_galaxy' } }], tap.text);
  const typed = await call('phone.act', { action: 'type', value: 'Hees', device: 4 });
  assert.deepEqual(typed.forwarded, [{ deviceId: 'dev_tower', name: 'phone.type', args: { text: 'Hees', serial: 'dev_pixel' } }], typed.text);
  const steps = [{ action: 'tap', x: 1, y: 2 }, { action: 'press', key: 'enter' }];
  const old = await call('phone.act', { steps, device: 5 });
  assert.equal(old.out.isError, true);
  assert.match(old.text, /PC Attic runs Autark 0\.3\.69, and this needs 0\.3\.70 there – nothing ran/);
  assert.deepEqual(old.forwarded, []);
  const now = await call('phone.act', { steps, device: 4 });
  assert.deepEqual(now.forwarded, [{ deviceId: 'dev_tower', name: 'phone.act', args: { steps, serial: 'dev_pixel' } }], now.text);
});

test('phone.script refuses a PC\'s number in its own words: a PC\'s terminal, or the phone around a Linux PC; an older PC gets no call', async () => {
  const { call } = rig();
  for (const [args, why] of [
    [{ device: 2 }, /2 Tower is a PC, and phone\.script runs only inside the Autark app on an Android phone\. A PC runs such code in its terminal: shell\.exec with device 2\. Nothing ran\./],
    [{ device: 1 }, /shell\.exec with device 1\./],
    [{ device: 8 }, /8 Pixel Linux is the Linux PC inside the phone 4 Pixel; I pass device 4 instead/],
    [{ device: 5 }, new RegExp(`Attic runs Autark 0\\.3\\.69, and this needs ${SCRIPT_SINCE.replaceAll('.', '\\.')} there`)],
  ] as Array<[Args, RegExp]>) {
    const seen = await call('phone.script', { ...args, code: 'return 1;' });
    assert.equal(seen.out.isError, true, JSON.stringify(args));
    assert.match(seen.text, why);
    assert.deepEqual(seen.forwarded, [], JSON.stringify(args));
  }
  const peeked = await call('phone.peek', { device: 2 });
  assert.equal(peeked.forwarded[0]?.deviceId, 'dev_tower', 'for every other phone tool a PC\'s number still picks the PC');
});