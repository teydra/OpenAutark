// Moonwalk's panel in screenshots and recordings (src/main/moon-window.ts): left out, unless moonwalk.showInRecordings is on,
// and out of every picture Moonwalk takes itself. With a stand-in window.
// Owns: when the window is protected. Never: what the real screen shows (test/native/window/moon-panel-recording.test.mjs).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { moonWindow } from '../../../src/main/moon-window.ts';
import type { MoonwalkSettings } from '../../../src/shared/model/moonwalk.ts';

function rig(settings?: MoonwalkSettings) {
  const hidden: boolean[] = []; // what each opened window was told last
  class Panel extends EventEmitter {
    at = hidden.push(false) - 1;
    gone = false;
    webContents = Object.assign(new EventEmitter(), { isLoading: () => false, setWindowOpenHandler() {}, executeJavaScript: async () => {} });
    setContentProtection(on: boolean) { assert.ok(!this.gone); hidden[this.at] = on; }
    isDestroyed() { return this.gone; }
    destroy() { this.gone = true; this.emit('closed'); }
    async loadURL() {}
    setAlwaysOnTop() {} setVisibleOnAllWorkspaces() {} show() {} showInactive() {} focus() {}
  }
  let panel: Panel | undefined;
  const nothing = () => {};
  const session = { protocol: { handle: nothing, unhandle: nothing }, webRequest: { onBeforeRequest: nothing },
    setPermissionRequestHandler: nothing, setPermissionCheckHandler: nothing, setDevicePermissionHandler: nothing };
  const moon = moonWindow({
    BrowserWindow: class extends Panel { constructor() { super(); panel = this; } }, session: { fromPartition: () => session },
    screen: { getDisplayNearestPoint: () => ({ workArea: { x: 0, y: 0, width: 1280, height: 800 } }), getCursorScreenPoint: () => ({ x: 0, y: 0 }) },
    globalShortcut: { register: () => true, unregister: nothing },
  } as never, {
    follow: () => nothing, hear: async () => ({ words: '' }), show: nothing, choose: nothing, log: nothing,
    settings: () => settings, rpc: { call: async () => ({ at: 0, jobs: [] }) } as never,
  });
  return { moon, hidden, open: () => moon.open({ listen: false }), shut: () => panel!.destroy(), set: (next: MoonwalkSettings) => { settings = next; } };
}

test('recordings leave the panel out, and show it from its next opening once the person wants it', () => {
  const r = rig();
  r.open();
  assert.deepEqual(r.hidden, [true]);
  r.set({ showInRecordings: true });
  r.shut();
  r.open();
  assert.deepEqual(r.hidden, [true, false]);
  r.moon.close();
});

test('the panel is out of Moonwalk\'s own pictures, with two at once until the last one is taken', async () => {
  const r = rig({ showInRecordings: true });
  await r.moon.aside(true); // no panel: nothing to hide
  await r.moon.aside(false);
  r.open();
  await Promise.all([r.moon.aside(true), r.moon.aside(true)]);
  assert.deepEqual(r.hidden, [true]);
  await r.moon.aside(false);
  assert.deepEqual(r.hidden, [true]);
  await r.moon.aside(false);
  assert.deepEqual(r.hidden, [false]);
  // Closed during a picture: the end of it is no error, and the next panel is seen again.
  await r.moon.aside(true);
  r.shut();
  await r.moon.aside(false);
  r.open();
  assert.deepEqual(r.hidden, [true, false]);
  r.moon.close();
});
