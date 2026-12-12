// call.look with camera: "webcam" (task 3.1.264): off by default and refused without asking the camera; switched on by the
// person only; then the camera of the PC the call runs on is asked, the picture goes to the model and into the file
// library, the person gets a notice; `device` picks the PC, and never goes with a call share; a call without `camera` is
// the call share as before. Through the real registry, so placement and the refusals are the ones an agent meets.
// Owns: these assertions only. Never: a real camera (a fake host).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Registry } from '../../../src/runtime/tools/registry.ts';
import { callLookTools } from '../../../src/runtime/tools/builtin/call-look.ts';
import { resolveNeed, settingsNeed } from '../../../src/runtime/security/rpc-needs.ts';
import { cameraOf, effective, securityDefaults } from '../../../src/shared/model/security-settings.ts';
import { securityOf } from '../../../src/shared/model/system.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import type { ToolContext, ToolOutput } from '../../../src/runtime/tools/types.ts';
import type { CameraShot } from '../../../src/shared/api/host-bridge.ts';
import type { Device } from '../../../src/shared/model/devices.ts';
import type { ModeInfo } from '../../../src/shared/model/knowledge.ts';
import { switchMode } from '../../../src/ui/settings/security-model.ts';
import { agent } from '../chat/harness.ts';
import { rpcFixture } from '../rpc/s1-helpers.ts';

const look = callLookTools.find((tool) => tool.name === 'call.look')!;
const MODE = { key: 'general', name: 'General', workspace: 'chat', tools: ['*'] } as unknown as ModeInfo;
const pc = (id: string, name: string, n: number, self: boolean): Device => ({ id, name, n, self, kind: 'pc', role: 'home', fingerprint: `fp_${id}`, addresses: [], caps: {}, status: 'online' });
const DEVICES = [pc('dev_self', 'Laptop', 1, true), pc('dev_tower', 'Tower', 2, false)];
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 1, 2, 3]);

function rig(t: { after(fn: () => void): void }) {
  const f = rpcFixture();
  t.after(f.cleanup);
  const asked: number[] = [];
  const notices: Array<{ title: string; body: string }> = [];
  const forwarded: Array<{ deviceId: string; args: Record<string, unknown> }> = [];
  let shot: CameraShot = { pictures: [{ data: JPEG, width: 1280, height: 720 }], black: false, camera: 'Integrated Camera' };
  const services = f.services as RuntimeServices;
  Object.assign(services, {
    modes: { get: () => MODE },
    catalog: { get: (id: string) => ({ id, name: 'Eyes', caps: { vision: id !== 'x:text' } }) },
    devices: {
      self: () => DEVICES[0], list: () => DEVICES, online: () => true,
      call: async (deviceId: string, _method: string, params: { args: Record<string, unknown> }) => { forwarded.push({ deviceId, args: params.args }); return { content: [{ type: 'text', text: 'ran there' }] }; },
    },
    host: {
      ...services.host,
      notify: async (input: { title: string; body: string }) => { notices.push(input); return false; },
      camera: async ({ seconds }: { seconds: number }) => { asked.push(seconds); return shot; },
    },
  });
  const registry = new Registry({ services: () => services });
  for (const tool of callLookTools) registry.register(tool);
  const ava = f.org.add(agent('ag_ava', 'Ava')) ?? agent('ag_ava', 'Ava');
  let calls = 0;
  const call = (args: Record<string, unknown>, extra: Partial<ToolContext> = {}): Promise<ToolOutput> => registry.call('call.look', args, { agent: ava, runId: 'run_1', mode: 'general', signal: new AbortController().signal, status: () => undefined, ...extra }, `call_${++calls}`);
  const person = (on: 'on' | 'off') => f.services.settings.update({ security: { ...securityOf(f.services.settings.get()), camera: on } });
  return { f, services, asked, notices, forwarded, call, person, give: (next: CameraShot) => { shot = next; } };
}

const textOf = (out: ToolOutput) => out.content.map((part) => part.type === 'text' ? part.text : '').join('\n');
const images = (out: ToolOutput) => out.content.filter((part) => part.type === 'image');

test('the camera is off unless the person switched it on: one plain line, and the camera is never asked', async (t) => {
  const r = rig(t);
  assert.equal(cameraOf(securityOf(r.services.settings.get())), 'off');
  const out = await r.call({ camera: 'webcam' });
  assert.equal(out.isError, true);
  assert.match(textOf(out), /^The camera of Laptop is off\. .+ switches it on in Autark on that PC: Settings › Security, "Camera"; I do not switch it on for them\.$/);
  assert.deepEqual([r.asked, r.notices.length], [[], 0]);
});

test('switched on: the camera is asked, the picture reaches the model and the file library, and the person hears of it', async (t) => {
  const r = rig(t);
  r.person('on');
  const out = await r.call({ camera: 'webcam' });
  assert.equal(out.isError, undefined, textOf(out));
  assert.deepEqual(r.asked, [0]);
  assert.equal(images(out).length, 1);
  assert.match(textOf(out), /Camera of Laptop · Integrated Camera, 1280×720, \d\d:\d\d:\d\d/);
  assert.match(textOf(out), /I answer in one line/);
  const id = /Saved as media ([a-f0-9]{64})/.exec(textOf(out))![1];
  assert.equal(r.services.files.get(id)?.mime, 'image/jpeg');
  assert.match(textOf(out), new RegExp(`"fileId":"${id}","kind":"image"`));
  assert.deepEqual([r.notices.length, r.notices[0].title], [1, 'Ava uses the camera']);
});

test('seconds: the clip is stored and its pictures, one a second, reach the model; a black picture is said', async (t) => {
  const r = rig(t);
  r.person('on');
  const picture = { data: JPEG, width: 640, height: 480 };
  r.give({ pictures: [picture, picture, picture], clip: { data: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3, 9]), mime: 'video/webm', durationMs: 3_000 }, black: true, camera: '' });
  const out = await r.call({ camera: 'webcam', seconds: 3 });
  assert.deepEqual(r.asked, [3]);
  assert.equal(images(out).length, 3);
  assert.match(textOf(out), /The picture is black/);
  const id = /Saved as media ([a-f0-9]{64}) \(the clip\)/.exec(textOf(out))![1];
  assert.equal(r.services.files.get(id)?.mime, 'video/webm');
  assert.match(textOf(out), /"kind":"video"/);
});

test('`device` picks the PC: another PC is asked there, this one here', async (t) => {
  const r = rig(t);
  r.person('on');
  await r.call({ camera: 'webcam', device: 2 });
  assert.deepEqual(r.forwarded, [{ deviceId: 'dev_tower', args: { camera: 'webcam' } }]);
  assert.deepEqual(r.asked, [], 'not this PC\'s camera');
  await r.call({ camera: 'webcam', device: 1 });
  assert.deepEqual(r.asked, [0]);
});

test('`device` never goes with a call share: refused here, nothing sent to the other PC', async (t) => {
  const r = rig(t);
  for (const device of [1, 2]) {
    const out = await r.call({ device });
    assert.equal(out.isError, true);
    assert.match(textOf(out), /A call share is seen where the call is, so it takes no `device`/);
  }
  assert.deepEqual(r.forwarded, []);
});

test('without `camera` it is the call share as before, switch on or off, and the camera is never asked', async (t) => {
  const r = rig(t);
  const off = await r.call({});
  r.person('on');
  const on = await r.call({ seconds: 2 });
  for (const out of [off, on]) assert.match(textOf(out), /Live calls are not available in this runtime/);
  assert.deepEqual(r.asked, []);
});

test('camera takes no call share arguments, and a model that cannot see takes no picture', async (t) => {
  const r = rig(t);
  r.person('on');
  assert.match(textOf(await r.call({ camera: 'webcam', who: 'Pixel' })), /leave out room and who/);
  assert.match(textOf(await r.call({ camera: 'webcam' }, { modelId: 'x:text' })), /cannot see images/);
  assert.deepEqual([r.asked, r.notices.length], [[], 0]);
});

test('only the person sets the switch, it stays through Trust mode and a mode change, and only off | on is taken', (t) => {
  const r = rig(t);
  // settings.update with `security` is the person's own step in every mode: an agent's wf is refused (rpc-guard)
  assert.deepEqual(resolveNeed(settingsNeed, { security: { ...securityDefaults('trust'), camera: 'on' } }, 'ag_ava'), { kind: 'person', always: true });
  const trust = { ...securityDefaults('trust'), camera: 'on' as const };
  assert.equal(cameraOf(effective(trust)), 'on');
  assert.equal(cameraOf(switchMode(trust, 'secure')), 'on');
  assert.equal(cameraOf(switchMode({ ...trust, mode: 'secure' }, 'trust')), 'on');
  assert.equal(cameraOf(securityDefaults('trust')), 'off');
  assert.equal(cameraOf(securityDefaults('secure')), 'off');
  assert.throws(() => r.person('yes' as never), /security\.camera/);
  assert.equal(cameraOf(securityOf(r.services.settings.get())), 'off');
});
