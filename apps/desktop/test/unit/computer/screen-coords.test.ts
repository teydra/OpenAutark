// Screen pictures of a PC with several screens carry the real screen coordinates (main/capture.ts → runtime
// computer/capture.ts): a click at a picture pixel lands on what the picture showed there. The X11 layout below is a
// real one: three screens at scale 2, none starting at y 0, the third in portrait, Electron's DIP boxes as it
// reported them. Live (08.12.2026): one screen came back as "pixel (0,0) = screen (0,0)" and every click missed.
// Owns: these assertions only. Never: Electron, a real screen.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Capture, type CaptureDeps, type DisplayLike, type ImageLike } from '../../../src/main/capture.ts';
import { ComputerService } from '../../../src/runtime/computer/service.ts';
import { computerTools } from '../../../src/runtime/computer/tools.ts';
import { validate } from '../../../src/runtime/tools/validate.ts';
import { encodePng } from '../../../src/runtime/computer/png.ts';
import type { HelperClient } from '../../../src/runtime/computer/helper.ts';
import type { Host } from '../../../src/runtime/host.ts';
import { MemoryLogger } from '../fakes.ts';

const display = (id: number, x: number, y: number, width: number, height: number, origin: [number, number] | undefined, scaleFactor = 2): DisplayLike => ({
  id, scaleFactor, bounds: { x, y, width, height }, size: { width, height }, ...(origin ? { nativeOrigin: { x: origin[0], y: origin[1] } } : {}),
});

// Electron's order is not the screen number's: the primary comes second here on purpose.
const LEFT = display(2, 0, 912, 2560, 1441, [0, 1825]);
const MIDDLE = display(1, 2560, 912, 2560, 1441, [5120, 1825]); // primary
const PORTRAIT = display(4, 5120, 0, 1440, 2560, [10240, 0]);
const NATIVE: Record<number, [number, number]> = { 1: [5120, 2880], 2: [5120, 2880], 4: [2880, 5120] };

// The fake captures come at a quarter of the box (small images, quick tests): the mapping must not lean on their size.
const SHRUNK = 4;

/** A picture of one value (its screen's id); thumbnails keep their screen's shape, like desktopCapturer's. */
function picture(width: number, height: number, bitmap: Uint8Array = new Uint8Array(width * height * 4)): ImageLike {
  return {
    isEmpty: () => false, getSize: () => ({ width, height }),
    toPNG: () => encodePng({ width, height, channels: 4, pixels: bitmap }), toJPEG: () => bitmap, toDataURL: () => '',
    toBitmap: () => bitmap,
    resize: (to) => picture(to.width, to.height, new Uint8Array(to.width * to.height * 4).fill(bitmap[0] ?? 0)),
  };
}

function desktop(platform: NodeJS.Platform, displays: DisplayLike[], primary: DisplayLike, extra: Partial<CaptureDeps['screen']> = {}) {
  const capture = new Capture({
    platform,
    screen: { getAllDisplays: () => displays, getPrimaryDisplay: () => primary, ...extra },
    getSources: async ({ thumbnailSize }) => displays.map((entry) => {
      const [w, h] = NATIVE[entry.id] ?? [entry.size.width * entry.scaleFactor, entry.size.height * entry.scaleFactor];
      const fit = Math.min(thumbnailSize.width / w, thumbnailSize.height / h);
      const width = Math.round((w * fit) / SHRUNK), height = Math.round((h * fit) / SHRUNK);
      return { display_id: String(entry.id), thumbnail: picture(width, height, new Uint8Array(width * height * 4).fill(entry.id * 40)) };
    }),
    appContents: () => null,
    fromBitmap: (data, size) => picture(size.width, size.height, data),
  });
  const clicks: Array<{ x: number; y: number }> = [];
  const helper: HelperClient = {
    call: async <T>(op: string, args: Record<string, unknown> = {}) => { if (op === 'click') clicks.push({ x: Number(args.x), y: Number(args.y) }); return { done: true } as T; },
    running: () => true, dispose: async () => {},
  };
  const host: Host = {
    kind: 'electron',
    encrypt: async () => new Uint8Array(), decrypt: async () => '', notify: async () => false,
    openExternal: async () => {}, openPath: async () => {}, onPower: () => () => {},
    keepAwake: () => () => {}, app: { version: '1.0.0', packaged: false, resourcesDir: '/r', dataDir: '/d', executable: 'node' },
    idleSeconds: async () => 60,
    capture: { screenshot: (target, format, maxEdge) => capture.screenshot(target, format, maxEdge), displays: async () => capture.displays() },
  };
  const computer = new ComputerService({ host, supervisor: { spawn: () => { throw new Error('no processes in tests'); } }, resourcesDir: '/r', log: new MemoryLogger(), helper, platform });
  const clickAt = async (x: number, y: number) => {
    await computer.click({ x, y, coords: 'screenshot', agentId: 'ag_1', motion: 'instant' });
    return clicks.at(-1)!;
  };
  return { capture, computer, clickAt };
}

const near = (actual: { x: number; y: number }, x: number, y: number, within: number, what: string) =>
  assert.ok(Math.abs(actual.x - x) <= within && Math.abs(actual.y - y) <= within, `${what}: clicked ${actual.x},${actual.y}, meant ${x},${y}`);

test('three screens on X11: each picture starts at its screen\'s real place, and a click on it lands there', async () => {
  const { computer, clickAt } = desktop('linux', [LEFT, MIDDLE, PORTRAIT], MIDDLE);
  const expected = [
    { display: 0, origin: { x: 5120, y: 1825 }, size: [1280, 720], scale: 4 },
    { display: 1, origin: { x: 0, y: 1825 }, size: [1280, 720], scale: 4 },
    { display: 2, origin: { x: 10240, y: 0 }, size: [720, 1280], scale: 4 },
  ];
  for (const screen of expected) {
    const shot = await computer.screenshot({ display: screen.display, agentId: 'ag_1' });
    assert.deepEqual([shot.origin, [shot.width, shot.height], shot.scale], [screen.origin, screen.size, screen.scale], `screen ${screen.display}`);
    near(await clickAt(100, 50), screen.origin.x + 400, screen.origin.y + 200, 3, `screen ${screen.display}`);
  }
  assert.deepEqual((await computer.screenshot({ agentId: 'ag_1' })).origin, { x: 5120, y: 1825 }, 'without display: the primary');
  await assert.rejects(computer.screenshot({ display: 3 }), /this PC has 3/);
});

test('three screens on X11: "all" shows the whole X screen with every screen at its place', async () => {
  const { computer, clickAt } = desktop('linux', [LEFT, MIDDLE, PORTRAIT], MIDDLE);
  const shot = await computer.screenshot({ display: 'all', agentId: 'ag_1' });
  assert.deepEqual([shot.origin, shot.width, shot.height], [{ x: 0, y: 0 }, 1600, 624]);
  assert.equal(shot.scale, 13120 / 1600);
  for (const [x, y] of [[2560, 3265], [7680, 3265], [11680, 2560]]) { // each screen's centre
    near(await clickAt(Math.floor(x! / shot.scale), Math.floor(y! / shot.scale)), x!, y!, 9, 'all screens');
  }
});

test('the tool names every screen with its place, and takes display "all"', async () => {
  const { computer } = desktop('linux', [LEFT, MIDDLE, PORTRAIT], MIDDLE);
  const tool = computerTools(computer).find((entry) => entry.name === 'computer.screenshot')!;
  for (const value of [0, 2, 'all']) assert.deepEqual(validate({ display: value }, tool.inputSchema), [], String(value));
  assert.notDeepEqual(validate({ display: 'left' }, tool.inputSchema), []);
  const ctx = { agent: { id: 'ag_1' }, status: () => {}, signal: new AbortController().signal } as unknown as Parameters<typeof tool.run>[1];
  const result = await tool.run({ display: 1 }, ctx);
  const said = result.content.map((part) => (part.type === 'text' ? part.text : '')).join('');
  assert.match(said, /Image pixel \(0,0\) = screen \(0,1825\); 1 image pixel = 4 screen pixels\./);
  assert.match(said, /0 \(primary\) at 5120,1825 5120×2880 · 1 at 0,1825 5120×2880 · 2 at 10240,0 2880×5120\. This picture shows screen 1/);
});

test('macOS and the Windows host fallback: a second screen is not at 0,0 either', async () => {
  const main = display(1, 0, 0, 1440, 900, undefined, 2);
  const side = display(2, 1440, 0, 1920, 1080, undefined, 1);
  NATIVE[7] = [1920, 1080];
  const mac = desktop('darwin', [main, { ...side, id: 7 }], main);
  const onMac = await mac.computer.screenshot({ display: 1, agentId: 'ag_1' });
  assert.deepEqual(onMac.origin, { x: 2880, y: 0 }, 'points × the main screen\'s scale, as the macOS helper counts');
  assert.equal(onMac.scale, 3840 / onMac.width, 'its 1920 px picture covers 3840 of those');
  const win = desktop('win32', [main, { ...side, id: 7 }], main, { dipToScreenRect: (_window, rect) => (rect.x ? { x: -1920, y: 40, width: 1920, height: 1080 } : { x: 0, y: 0, width: 2880, height: 1800 }) });
  assert.deepEqual((await win.capture.screenshot({ display: 1 })).area, { x: -1920, y: 40, width: 1920, height: 1080 });
});
