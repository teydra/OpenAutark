// Where the person lets recordings show Moonwalk's panel (setting moonwalk.showInRecordings), the panel steps aside for the
// pictures a job takes itself. With pretend hands and a scripted provider.
// Owns: the order around such a picture, and that a job asks for it only with the setting on. Never: the window itself
// (test/ui/moonwalk-quick-window.test.mjs) or the real screen (test/native/window/moon-panel-recording.test.mjs).
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { startPcMoon } from '../../../src/runtime/computer/moon-person.ts';
import { pcPicture, type PcDrawHands } from '../../../src/runtime/computer/moon-pc-draw.ts';
import type { PcReading } from '../../../src/runtime/computer/moon-pc-screen.ts';
import type { PcMoonComputer } from '../../../src/runtime/computer/moon-work.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { cleanupB055, toolCtx } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider } from '../moonwalk/ask-company.ts';

after(cleanupB055);

const SHOT = { data: Buffer.from('x'), mime: 'image/jpeg', width: 800, height: 600 };
const READING = { origin: { x: 0, y: 0 }, screen: { width: 800, height: 600 } } as PcReading;

function hands(did: string[], more: Partial<PcDrawHands> = {}, shot = async (): Promise<unknown> => SHOT): PcDrawHands {
  return {
    computer: { screenshot: async () => { did.push('picture'); return shot(); } } as never,
    signal: new AbortController().signal, how: () => ({}) as never, front: async () => { did.push('front'); }, politely: (go) => go(), ...more,
  };
}

test('the panel is out before the picture and back after it, also when there is no picture', async () => {
  const did: string[] = [];
  const aside = async (on: boolean) => { await null; did.push(on ? 'out' : 'back'); };
  await pcPicture(hands(did, { aside }), READING);
  await assert.rejects(pcPicture(hands(did, { aside }, async () => { throw new Error('no screen'); }), READING), /no screen/);
  await null;
  assert.deepEqual(did, ['front', 'out', 'picture', 'back', 'front', 'out', 'picture', 'back']);
});

test('an app that does not answer holds no picture', async () => {
  const did: string[] = [];
  const got = await pcPicture(hands(did, { aside: async () => { throw new Error('The app did not answer.'); } }), READING);
  assert.equal(got.width, 800);
  assert.deepEqual(did, ['front', 'picture']);
});

/** One job of a person that lists everything in the window, which takes a picture. */
async function job(moonwalk?: { showInRecordings: boolean }): Promise<string[]> {
  const did: string[] = [];
  const computer = {
    canControl: () => true, programNames: async () => [], launch: async () => false,
    windows: async () => [{ hwnd: 7, title: 'Untitled - Paint', process: 'Paint', pid: 7, rect: [0, 0, 800, 600], minimized: false, foreground: true, app: false }],
    nodes: async () => ({ hwnd: 7, title: 'Untitled - Paint', popups: [], truncated: false, nodes: [
      { d: 0, p: -1, rid: '1', role: 'window', name: 'Untitled - Paint', rect: [0, 0, 800, 600] },
      { d: 1, p: 0, rid: '2', role: 'text', name: 'Milk and eggs', rect: [10, 40, 300, 20] },
    ] }),
    screenshot: async () => { did.push('picture'); return SHOT; },
  } as unknown as PcMoonComputer;
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services, {
    host: { ...toolCtx({}).services.host, moonAside: async (on: boolean) => { did.push(on ? 'out' : 'back'); } },
    spend: { record() {} }, secrets: { redact: (text: string) => text },
  });
  const services = h.services as RuntimeServices;
  if (moonwalk) { const all = services.settings.get(); services.settings.get = () => ({ ...all, moonwalk }); }
  let asked = 0;
  const { fetch } = provider(() => answered(asked++ ? '= "It says milk." "Milk and eggs"' : 'e'));
  await startPcMoon(services, 'What does it say?', { computer, fetch, pause: noPause });
  return did;
}

test('a job asks the panel to step aside only where recordings show it', async () => {
  assert.deepEqual(await job(), ['picture']);
  assert.deepEqual(await job({ showInRecordings: false }), ['picture']);
  assert.deepEqual(await job({ showInRecordings: true }), ['out', 'picture', 'back']);
});
