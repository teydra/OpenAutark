// A finger on the emulator's glass. What `input tap` and the page's DevTools send counts for the app as a program's touch (MyIdScreen.glass),
// and rightly: so a step only the person may do is touched here as the screen's own driver would report it, written as root into the
// kernel's input device.
// Owns: the touch, and where a thing of the page or a view of the app lies on the screen. Never: what a touch must do (the proof says that).

import { screenSize, shell } from './emulator-page.mjs';
import { sleep } from './stand-in.mjs';

const TOUCH = '/data/local/tmp/touch.bin';
const SYN = 0, KEY = 1, ABS = 3, BTN_TOUCH = 330;
const AXES = { ABS_MT_SLOT: 47, ABS_MT_TOUCH_MAJOR: 48, ABS_MT_POSITION_X: 53, ABS_MT_POSITION_Y: 54, ABS_MT_TOOL_TYPE: 55, ABS_MT_TRACKING_ID: 57, ABS_MT_PRESSURE: 58 };

/** The touch screen among what `getevent -lp` lists: its device, whether it has a key for the touch, and the largest value of each axis. */
export function touchScreen(listed) {
  const found = listed.split(/^add device \d+: /m).slice(1).map((text) => ({
    path: text.split('\n')[0].trim(), name: /name:\s+"([^"]*)"/.exec(text)?.[1], key: /\bBTN_TOUCH\b/.test(text),
    most: Object.fromEntries([...text.matchAll(/\b(ABS_MT_\w+)\s*:.*?\bmax (-?\d+)/g)].map(([, axis, max]) => [axis, Number(max)])),
  })).filter((one) => one.most.ABS_MT_POSITION_X && one.most.ABS_MT_POSITION_Y);
  const number = (one) => Number(/\d+$/.exec(one.path)?.[0]);
  const screen = found.find((one) => one.name === 'virtio_input_multi_touch_1') ?? found.sort((a, b) => number(a) - number(b))[0];
  if (!screen) throw new Error('this emulator lists no touch screen');
  return screen;
}

/** One struct input_event of a 64-bit kernel: its time (the kernel sets it), type, code, value. */
const event = (type, code, value) => { const bytes = Buffer.alloc(24); bytes.writeUInt16LE(type, 16); bytes.writeUInt16LE(code, 18); bytes.writeInt32LE(value, 20); return bytes; };

/** Down and up of one finger at that place, `width` × `height` being the screen as the app sees it. */
export function finger(screen, { x, y }, { width, height }, id) {
  const axis = (name, value) => (name in screen.most ? [event(ABS, AXES[name], value)] : []);
  const raw = (at, size, most) => Math.min(most, Math.max(0, Math.round((at / size) * most)));
  const key = (down) => (screen.key ? [event(KEY, BTN_TOUCH, down)] : []), end = event(SYN, 0, 0);
  return {
    down: Buffer.concat([...axis('ABS_MT_SLOT', 0), event(ABS, AXES.ABS_MT_TRACKING_ID, id), ...axis('ABS_MT_TOOL_TYPE', 0),
      event(ABS, AXES.ABS_MT_POSITION_X, raw(x, width, screen.most.ABS_MT_POSITION_X)), event(ABS, AXES.ABS_MT_POSITION_Y, raw(y, height, screen.most.ABS_MT_POSITION_Y)),
      ...axis('ABS_MT_TOUCH_MAJOR', 5), ...axis('ABS_MT_PRESSURE', Math.max(1, Math.round((screen.most.ABS_MT_PRESSURE ?? 0) / 2))), ...key(1), end]),
    up: Buffer.concat([...axis('ABS_MT_SLOT', 0), event(ABS, AXES.ABS_MT_TRACKING_ID, -1), ...key(0), end]),
  };
}

/** The views `dumpsys activity <activity>` draws as a tree: class, whether it is visible, its place on the screen, its children. */
export function views(dump) {
  const lines = dump.split('\n'), from = lines.findIndex((line) => line.includes('View Hierarchy:')), top = { depth: -1, x: 0, y: 0, children: [] };
  const open = [top];
  for (const line of lines.slice(from + 1)) {
    const at = /^(\s*)([\w.$]+)\{\w+ (\S+) \S+ (-?\d+),(-?\d+)-(-?\d+),(-?\d+)/.exec(line);
    if (!at) { if (open.length > 1) break; continue; }
    const depth = at[1].length, [left, up, right, down] = at.slice(4).map(Number);
    while (open.at(-1).depth >= depth) open.pop();
    const over = open.at(-1), view = { depth, kind: at[2].split('.').at(-1), seen: at[3].startsWith('V'), x: over.x + left, y: over.y + up, width: right - left, height: down - up, children: [] };
    over.children.push(view);
    open.push(view);
  }
  return top.children;
}

/** The keys of My ID's number pad (MyIdPad): a line with what stands there, then four rows of three. `action`: the key under them, where
 *  the pad has one (Scan, or Connect once a number stands there). Undefined while no pad is on the screen. */
export function padKeys(roots) {
  const isPad = ({ children: [line, ...rows] }) => line?.kind === 'TextView' && rows.length >= 4 && rows.slice(0, 4).every((row) => row.children.length === 3 && row.children.every((key) => key.kind === 'TextView'));
  const find = (view) => { if (!view.seen || !view.width || !view.height) return undefined; return isPad(view) ? view : view.children.map(find).find(Boolean); };
  const pad = roots.map(find).find(Boolean);
  if (!pad) return undefined;
  const keys = pad.children.slice(1, 5).flatMap((row) => row.children), middle = ({ x, y, width, height }) => ({ x: x + width / 2, y: y + height / 2 });
  const under = pad.children[5], action = under?.children.at(-1) ?? under;
  return { ...Object.fromEntries([...'123456789 0<'].map((name, no) => [name, middle(keys[no])])), ...(action?.seen && action.width ? { action: middle(action) } : {}) };
}

export class Glass {
  constructor(phone, activity) { Object.assign(this, { phone, activity, id: 100 }); }
  /** Needs root (EmulatorPhone.asRoot) and the size the proof keeps. */
  async ready() {
    this.screen = touchScreen(await shell('getevent -lp'));
    const size = await screenSize();
    this.size = Array.isArray(size) ? { width: size[0], height: size[1] } : { width: size.width ?? size.x, height: size.height ?? size.y };
    if (!(this.size.width > 0 && this.size.height > 0)) throw new Error('the size of the screen is not known');
  }
  async touch(at) {
    const { down, up } = finger(this.screen, at, this.size, this.id += 1);
    // Both in one write: a second process for the lift can come so late on a busy emulator that the page takes the touch for a long press.
    // Through a file: base64 writes a line at a time, so a 10 among the bytes (a place near the top has one) would cut an event in two, which the kernel refuses.
    await shell(`echo ${Buffer.concat([down, up]).toString('base64')} | base64 -d > ${TOUCH} && cat ${TOUCH} > ${this.screen.path}`);
  }
  /** Where the page lies on the screen: one finger in its middle, which the page tells and nothing else hears. */
  async measure() {
    const { page, until } = this.phone, at = { x: this.size.width / 2, y: this.size.height / 2 };
    await page.eval(`void (() => {
      window.felt = null;
      const hush = (event) => { event.preventDefault(); event.stopImmediatePropagation(); }, kinds = ['pointerdown', 'pointerup', 'mousedown', 'mouseup', 'click'];
      const hear = (event) => { hush(event); if (event.type === 'pointerdown') window.felt = { x: event.clientX, y: event.clientY, scale: devicePixelRatio }; };
      for (const kind of kinds) addEventListener(kind, hear, { capture: true });
      window.unhush = () => { for (const kind of kinds) removeEventListener(kind, hear, { capture: true }); };
    })()`);
    await this.touch(at);
    // Just after its start on a busy emulator the page can hear the finger only seconds later (31.12.2026).
    await until(() => page.eval('Boolean(window.felt)'), (is) => is === true, 'the page to feel a finger on the glass', 15_000);
    await sleep(1400); // the lift and the click are hushed too
    const felt = await page.eval('(() => { window.unhush(); return window.felt; })()');
    this.origin = { x: at.x - felt.x * felt.scale, y: at.y - felt.y * felt.scale, scale: felt.scale };
  }
  /** A finger on what `selector` (and `name`) finds on the page, until the page says that very thing was clicked. */
  async tap(selector, name, ms = 30_000) {
    const { page, until } = this.phone, what = `${selector}${name ? ` "${name}"` : ''} to be there for a finger`;
    for (let tries = 0; ; tries += 1) {
      await until(async () => Boolean((await page.spot(selector, name))?.hit), (is) => is === true, what, ms);
      await sleep(400); // what slides in stands still
      const spot = await page.spot(selector, name);
      if (!spot?.hit) continue;
      await page.eval(`void (() => {
        const from = performance.now(), came = window.tapCame = { on: null, heard: [] };
        const hear = (event) => {
          const { target } = event, at = event.changedTouches?.[0] ?? event;
          came.heard.push(event.type + ' ' + (target.localName ?? 'window') + (typeof target.className === 'string' && target.className ? '.' + target.className.split(' ')[0] : '') + ' ' + Math.round(at.clientX) + ',' + Math.round(at.clientY) + ' ' + Math.round(performance.now() - from) + 'ms');
          if (event.type === 'click') came.on = event.composedPath().includes(window.aimedAt);
        };
        for (const kind of ['pointerdown', 'pointerup', 'pointercancel', 'contextmenu', 'click']) addEventListener(kind, (event) => { if (window.tapCame === came && came.on === null) hear(event); }, { capture: true });
      })()`);
      await this.touch({ x: this.origin.x + spot.x * this.origin.scale, y: this.origin.y + spot.y * this.origin.scale });
      for (let look = 0; look < 15; look += 1) {
        if (await page.eval('window.tapCame ? window.tapCame.on : true')) return;
        await sleep(200);
      }
      if (tries === 2) throw new Error(`three fingers did not reach ${what.replace(' to be there for a finger', '')} at ${Math.round(spot.x)},${Math.round(spot.y)}; the page heard: ${await page.eval('window.tapCame.heard.join("; ")') || 'nothing'}`);
      await this.measure();
    }
  }
  async keys() { return padKeys(views(await shell(`dumpsys activity ${this.activity}`))); }
  /** Whether a view of that class stands on the screen; undefined when Android told nothing of its views. */
  async shows(kind) {
    const roots = views(await shell(`dumpsys activity ${this.activity}`)), has = (view) => view.seen && (view.kind === kind || view.children.some(has));
    return roots.length ? roots.some(has) : undefined;
  }
}
