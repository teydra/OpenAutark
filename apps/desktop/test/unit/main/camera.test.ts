// Task 3.1.264: the webcam job behind call.look with camera: "webcam" (main/camera.ts, host op 'camera.capture'): one window
// per job, destroyed after it so the camera is let go; what the page answers is checked; a browser error becomes a plain
// line; only the camera window's session may use a camera, video only, from its own origin; the op crosses the bridge.
// Owns: these assertions only. Never: opens an Electron window or a camera (fakes).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CAMERA_ORIGIN, CAMERA_PARTITION, CameraCapture, cameraShot } from '../../../src/main/camera.ts';
import { electronAnalyzerWindows, type ElectronAnalyzerDeps } from '../../../src/main/media-analyzer-window.ts';
import { HostServices, type HostServicesDeps } from '../../../src/main/host-services.ts';
import type { HiddenWindow } from '../../../src/main/hidden-jobs.ts';
import { HostBridgeClient, createElectronHost } from '../../../src/runtime/host-electron.ts';
import { parseRuntimeMessage, type HostRequest } from '../../../src/shared/api/host-bridge.ts';

const b64 = (...bytes: number[]) => Buffer.from(bytes).toString('base64');
const PICTURE = { data: b64(0xff, 0xd8, 0xff, 7), width: 1280, height: 720 };

function camera(answer: unknown) {
  const log: string[] = [];
  const made = new CameraCapture({
    setTimer: () => 0, clearTimer: () => undefined,
    open: (): HiddenWindow => {
      log.push('open');
      return {
        load: async (url) => { log.push(`load ${url}`); },
        run: async (code) => { log.push(`run ${/\)\((\{.*\})\)$/.exec(code)![1]}`); return answer; },
        onGone: () => undefined,
        destroy: () => { log.push('destroy'); },
      };
    },
  });
  return { made, log };
}

test('a photo: its own page, the picture checked and returned, and the window is gone after the job', async () => {
  const { made, log } = camera({ pictures: [PICTURE], mean: 90, camera: 'Integrated Camera' });
  const shot = await made.capture({ seconds: 0 });
  assert.deepEqual([...shot.pictures[0]!.data], [0xff, 0xd8, 0xff, 7]);
  assert.deepEqual([shot.black, shot.camera, shot.clip], [false, 'Integrated Camera', undefined]);
  assert.deepEqual(log, ['open', `load ${CAMERA_ORIGIN}/`, 'run {"seconds":0,"width":1280,"height":720,"warmMs":1000,"bitsPerSecond":1000000}', 'destroy']);
  await made.capture({ seconds: 0 });
  assert.equal(log.filter((line) => line === 'open').length, 2, 'a fresh window each time');
});

test('a clip and a black picture; more pictures than asked, no clip or no picture are refused', () => {
  const clip = { data: b64(0x1a, 0x45), durationMs: 2000 };
  const shot = cameraShot({ pictures: [PICTURE, PICTURE], clip, mean: 2 }, 2);
  assert.deepEqual([shot.pictures.length, shot.clip?.mime, shot.clip?.durationMs, shot.black], [2, 'video/webm', 2000, true]);
  for (const answer of [{ pictures: [PICTURE, PICTURE] }, { pictures: [] }, {}, { pictures: [{ ...PICTURE, width: 0 }] }]) {
    assert.throws(() => cameraShot(answer, 0), /no picture that can be read/);
  }
  assert.throws(() => cameraShot({ pictures: [PICTURE] }, 2), /no picture that can be read/);
});

test('why no picture came, in plain words; wrong seconds never open a window', async () => {
  for (const [name, message] of [['NotFoundError', /This PC has no camera/], ['NotReadableError', /another program holds it/], ['NotAllowedError', /Privacy & security › Camera/], ['OddError', /\(OddError\)/]] as const) {
    await assert.rejects(camera({ error: name }).made.capture({ seconds: 0 }), message);
  }
  const { made, log } = camera({});
  for (const seconds of [-1, 6, 1.5, '2' as unknown as number]) await assert.rejects(made.capture({ seconds }), /Invalid seconds/);
  assert.deepEqual(log, []);
});

test('only the camera window may use a camera: video only, from its own origin; no other hidden window may', () => {
  type Request = (contents: unknown, permission: string, callback: (ok: boolean) => void, details?: unknown) => void;
  type Check = (contents: unknown, permission: string, origin: string, details?: unknown) => boolean;
  const sessions = new Map<string, { request?: Request; check?: Check }>();
  class Window {
    webContents = { setAudioMuted: () => undefined, on: () => undefined, setWindowOpenHandler: () => undefined };
    on(): void { /* no events in this fake */ }
    isDestroyed(): boolean { return false; }
    destroy(): void { /* nothing to free */ }
  }
  const fromPartition = (partition: string) => {
    const held: { request?: Request; check?: Check } = {};
    sessions.set(partition, held);
    return {
      setPermissionRequestHandler: (handler: Request) => { held.request = handler; },
      setPermissionCheckHandler: (handler: Check) => { held.check = handler; },
      setDevicePermissionHandler: () => undefined,
      webRequest: { onBeforeRequest: () => undefined },
      protocol: { handle: () => undefined },
    };
  };
  const deps = { BrowserWindow: Window, fromPartition } as unknown as ElectronAnalyzerDeps;
  const serve = async () => new Response('');
  electronAnalyzerWindows(deps, { partition: CAMERA_PARTITION, origin: CAMERA_ORIGIN, camera: true })(serve);
  electronAnalyzerWindows(deps)(serve);
  const grants = (partition: string, details: { mediaTypes?: string[]; requestingUrl?: string }, permission = 'media') => {
    let answer: boolean | undefined;
    sessions.get(partition)!.request!(null, permission, (ok) => { answer = ok; }, details);
    return answer;
  };
  const own = { mediaTypes: ['video'], requestingUrl: `${CAMERA_ORIGIN}/` };
  assert.equal(grants(CAMERA_PARTITION, own), true);
  assert.equal(grants(CAMERA_PARTITION, { ...own, mediaTypes: ['audio'] }), false, 'never sound');
  assert.equal(grants(CAMERA_PARTITION, { ...own, mediaTypes: ['video', 'audio'] }), false);
  assert.equal(grants(CAMERA_PARTITION, { ...own, requestingUrl: 'https://example.com/' }), false);
  assert.equal(grants(CAMERA_PARTITION, own, 'geolocation'), false);
  assert.equal(grants('wf-media-analyzer', { mediaTypes: ['video'], requestingUrl: 'wf-file://media-analyzer/' }), false);
  const check = sessions.get(CAMERA_PARTITION)!.check!;
  assert.equal(check(null, 'media', CAMERA_ORIGIN, { mediaType: 'video' }), true);
  assert.equal(check(null, 'media', CAMERA_ORIGIN, { mediaType: 'audio' }), false);
  assert.equal(check(null, 'media', 'https://example.com', { mediaType: 'video' }), false);
});

test('camera.capture crosses the host bridge: the runtime asks, main takes the picture', async () => {
  const sent: HostRequest[] = [];
  const bridge = new HostBridgeClient({ postMessage: (message) => { sent.push(message as HostRequest); } });
  const host = createElectronHost(bridge, { version: '1', packaged: false, resourcesDir: '', dataDir: '', executable: '' });
  const asked = host.camera!({ seconds: 2 });
  assert.deepEqual(parseRuntimeMessage(sent[0]), { id: sent[0]!.id, type: 'host', op: 'camera.capture', args: { seconds: 2 } });
  const shot = { pictures: [], black: true, camera: 'x' };
  const main = new HostServices({ camera: async (args: { seconds: number }) => ({ ...shot, camera: `asked ${args.seconds}` }) } as unknown as HostServicesDeps);
  bridge.resolve({ id: sent[0]!.id, type: 'host-result', ok: true, result: await main.handle(sent[0]!) });
  assert.equal((await asked).camera, 'asked 2');
  await assert.rejects(new HostServices({} as HostServicesDeps).handle(sent[0]!), /camera is not available/);
});
