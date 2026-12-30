// What main settles for an outside meeting's window: who gets a camera, when the page may read this PC's devices, what a
// redirect is called and what may be shared on a stranger's page.
// Owns: these checks, with a stand-in window and session. Never: a real window, page or meeting.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MeetingWindows, type MeetingWindowDeps } from '../../../src/main/meeting-window.ts';
import { WorkforceError } from '../../../src/shared/errors.ts';

type Handler = (...args: unknown[]) => unknown;

function hidden(t: { after(fn: () => void): void }) {
  const made: Array<{ extra: string[]; on: Record<string, Handler>; ran: string[]; did: string[]; check: (permission: string, origin: string) => boolean }> = [];
  let check: (contents: unknown, permission: string, origin: string) => boolean = () => false;
  const session = {
    getUserAgent: () => 'Chrome/1', setUserAgent: () => undefined, webRequest: { onBeforeRequest: () => undefined }, on: () => undefined,
    setPermissionCheckHandler: (handler: typeof check) => { check = handler; }, setPermissionRequestHandler: () => undefined,
    setDevicePermissionHandler: () => undefined, setDisplayMediaRequestHandler: () => undefined, resolveHost: async () => ({ endpoints: [] }),
  };
  class Window {
    webContents: unknown;
    constructor(options: { webPreferences: { additionalArguments: string[] } }) {
      const on: Record<string, Handler> = {};
      const ran: string[] = [];
      this.does = on;
      made.push({ extra: options.webPreferences.additionalArguments, on, ran, did: this.did, check: () => false });
      this.webContents = {
        getURL: () => this.did.findLast((one) => one.startsWith('https:')) ?? '',
        on: (name: string, handler: Handler) => { on[name] = handler; }, once: (name: string, handler: Handler) => { on[name] = handler; },
        setAudioMuted: () => undefined, setWindowOpenHandler: () => undefined,
        mainFrame: { executeJavaScript: async (code: string) => { ran.push(code); return code.includes('function lookAtMeeting') ? { phase: 'in' } : { value: { sharing: false } }; } },
      };
      this.loadURL = async (url) => { this.did.push(url); on['dom-ready']?.(); }; // as in Electron: the seat's scripts wait for the first page
    }
    readonly did: string[] = [];
    readonly does: Record<string, Handler>;
    loadURL: (url: string) => Promise<void>;
    on = (name: string, handler: Handler) => { this.does[`window ${name}`] = handler; };
    show = () => { this.did.push('show'); };
    hide = () => { this.did.push('hide'); };
    focus = () => undefined;
    setTitle = () => undefined;
    setSkipTaskbar = () => undefined;
    isDestroyed = () => false;
    destroy = () => { this.did.push('destroy'); };
  }
  const seats = new MeetingWindows({
    BrowserWindow: Window, fromPartition: () => session, preload: 'preload.js', platform: 'win32',
    screens: () => [{ area: { x: 0, y: 0, width: 800, height: 600 }, display: { id: 1 } }], getSources: async () => [{ id: 'screen:1', display_id: '1', name: 'Screen' }],
  } as unknown as MeetingWindowDeps);
  t.after(() => seats.dispose());
  // One stand-in session: each window keeps the permission check that was set for it while it opened.
  const open = async (seat: string, link: string, camera = false) => {
    await seats.ask({ seat, do: 'open', link, name: 'Ava (AI)', ...(camera ? { camera } : {}) });
    const window = made.at(-1)!;
    const handler = check;
    window.check = (permission, origin) => handler(null, permission, origin);
    return window;
  };
  return { seats, open };
}

test('Teams gets the camera that shows the agent\'s own name; the others get none', async (t) => {
  const { seats, open } = hidden(t);
  const teams = await open('t', 'https://teams.microsoft.com/meet/1234567890?p=abc');
  assert.deepEqual(teams.extra, ['--autark-camera']);
  await seats.ask({ seat: 't', do: 'look' });
  assert.ok(teams.ran.some((code) => /autarkSeat\.roster\(\["Ava[^"]*AI"\]\)/.test(code)), 'the card carries the name');
  for (const [seat, link] of [['m', 'https://meet.google.com/abc-defg-hij'], ['w', 'https://talk.example.org/room']]) {
    const other = await open(seat, link);
    await seats.ask({ seat, do: 'look' });
    assert.deepEqual([other.extra, other.ran.some((code) => code.includes('roster'))], [[], false], link);
  }
});

test('a stranger\'s page passes no media check unless the agent is just sharing', async (t) => {
  const { open } = hidden(t);
  const web = await open('w', 'https://talk.example.org/room');
  assert.equal(web.check('media', 'https://talk.example.org/'), false);
  const meet = await open('m', 'https://meet.google.com/abc-defg-hij');
  assert.equal(meet.check('media', 'https://meet.google.com/'), true);
});

test('a redirect is a sign-in only to a sign-in host', async (t) => {
  const { seats, open } = hidden(t);
  const goes = async (seat: string, link: string, to: string) => {
    const window = await open(seat, link);
    window.on['will-redirect']({ url: to, isMainFrame: true, preventDefault: () => undefined });
    return seats.ask({ seat, do: 'look' });
  };
  assert.deepEqual(await goes('a', 'https://talk.example.org/room', 'https://accounts.example.org/in'), { phase: 'signin', words: 'the page goes on at accounts.example.org' });
  assert.deepEqual(await goes('b', 'https://www.talk.example.org/room', 'https://talk.example.org/room'), { phase: 'refused', words: 'the page goes on at talk.example.org, where I do not follow' });
});

test("a call's own window comes to a person's screen for their step, may follow their sign-in only then, and closing it ends nothing", async (t) => {
  const { seats, open } = hidden(t);
  const zoom = 'https://zoom.us/j/81234567890';
  await assert.rejects(open('a', zoom), WorkforceError, 'no agent goes into Zoom by itself');
  const call = await open('z', zoom, true);
  assert.deepEqual(call.extra, ['--autark-camera', '--autark-pictures']);
  const leaves = (url: string): boolean => { let kept = false; call.on['will-navigate']({ url, preventDefault: () => { kept = true; } }); return !kept; };
  assert.equal(leaves('https://login.example.org/in'), false, 'hidden: its own site only');
  await seats.ask({ seat: 'z', do: 'show' });
  assert.equal(call.did.at(-1), 'show');
  assert.deepEqual([leaves('https://login.example.org/in'), leaves('http://login.example.org/in'), leaves('https://192.168.0.5/')], [true, false, false]);
  assert.equal(call.check('media', 'https://login.example.org/'), false, 'a sign-in page gets no microphone');
  let kept = false;
  call.on['window close']({ preventDefault: () => { kept = true; } });
  assert.deepEqual([kept, call.did.at(-1), leaves('https://login.example.org/in')], [true, 'hide', false]);
  await open('own', 'https://meet.google.com/abc-defg-hij');
  await assert.rejects(seats.ask({ seat: 'own', do: 'show' }), /Only a call's own window/);
});

test('a Riverside link may lead from one of its two addresses to the other', async (t) => {
  const { open } = hidden(t);
  const studio = await open('r', 'https://riverside.fm/studio/weekly?t=abc', true);
  const goes = (url: string): boolean => { let kept = false; studio.on['will-redirect']({ url, isMainFrame: true, preventDefault: () => { kept = true; } }); return !kept; };
  assert.deepEqual([goes('https://riverside.com/studio/weekly?t=abc'), goes('https://example.org/')], [true, false]);
});

test('on a stranger\'s page no area of a screen is shared', async (t) => {
  const { seats, open } = hidden(t);
  await open('w', 'https://talk.example.org/room');
  await seats.ask({ seat: 'w', do: 'look' });
  await assert.rejects(seats.ask({ seat: 'w', do: 'share', picture: { area: { x: 0, y: 0, width: 200, height: 200 } }, sound: { mic: false, pc: false } }), /not an area: the site could see the whole screen/);
});
