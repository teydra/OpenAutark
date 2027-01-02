// A seat in the PC's own browser: unseen and steered for the meeting, plain while the person signs in, over when it grows too big.
// Owns: these checks with a stand-in browser on the pipe. Never: a real Chrome, page or meeting.

import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { PassThrough } from 'node:stream';
import { test } from 'node:test';
import { tasklistKb } from '../../../src/host/process-memory.ts';
import { BrowserPage, MOST_MB, type BrowserPageInit } from '../../../src/main/meeting-browser-page.ts';
import { MeetingWindows, type MeetingWindowDeps } from '../../../src/main/meeting-window.ts';

type Made = { args: readonly string[]; over: boolean; exit(): void };
const MEET = 'https://meet.google.com/abc-defg-hij';
const until = async (so: () => boolean): Promise<void> => { for (let n = 0; n < 400 && !so(); n++) await new Promise((done) => { setTimeout(done, 5); }); assert.ok(so(), String(so)); };

/** `says`: what the meeting's page shows at the next look. */
function pc(t: { after(fn: () => void): void }, says: { phase: string; words?: string } = { phase: 'in' }, mb = 900) {
  const profile = mkdtempSync(path.join(tmpdir(), 'seat-'));
  const made: Made[] = [];
  const ran: string[] = [];
  const spawn = (_file: string, args: readonly string[]) => {
    const child = Object.assign(new EventEmitter(), { pid: undefined, stdio: [null, null, null, new PassThrough(), new PassThrough()], kill: () => one.exit() });
    const one: Made = { args, over: false, exit: () => { if (!one.over) { one.over = true; child.emit('exit', 0); } } };
    made.push(one);
    (child.stdio[3] as PassThrough).on('data', (data: Buffer) => {
      for (const part of data.toString().split('\0').filter(Boolean)) {
        const { id, method, params } = JSON.parse(part) as { id: number; method: string; params: { expression?: string } };
        if (method === 'Browser.close') { one.exit(); continue; }
        let value: unknown = { value: { leg: 'connected', filmed: true, sharing: false } };
        if (method === 'Runtime.evaluate') { ran.push(params.expression!); if (params.expression!.includes('function lookAtMeeting')) value = says; }
        (child.stdio[4] as PassThrough).write(`${JSON.stringify({ id, result: { targetId: 'p', sessionId: 's', processInfo: [{ id: 1 }], result: { value } } })}\0`);
      }
    });
    return child as never;
  };
  t.after(() => rmSync(profile, { recursive: true, force: true }));
  const files = { file: 'chrome.exe', profile };
  const signIn = () => { mkdirSync(path.join(profile, 'Default'), { recursive: true }); writeFileSync(path.join(profile, 'Default', 'Preferences'), JSON.stringify({ account_info: [{}] })); };
  const seats = new MeetingWindows({ platform: 'win32', seatScript: () => 'seat', browserPage: (init: BrowserPageInit) => new BrowserPage({ ...init, spawn, memory: async () => mb, watchMs: 10 }) } as unknown as MeetingWindowDeps);
  t.after(() => seats.dispose());
  const open = (seat: string, camera?: true, link = MEET) => seats.ask({ seat, do: 'open', link, name: 'Ava (AI)', browser: files, ...(camera ? { camera } : {}) });
  return { seats, open, made, ran, signIn };
}

test('a seat in Google Meet sits unseen in the PC\'s own browser, with its name on the camera, one at a time', async (t) => {
  const { seats, open, made, ran } = pc(t);
  await open('a');
  assert.deepEqual(await seats.ask({ seat: 'a', do: 'look' }), { phase: 'in' });
  assert.ok(made[0]!.args.includes('--headless=new'));
  assert.ok(ran.some((code) => /autarkSeat\.roster\(\["Ava/.test(code)));
  await assert.rejects(open('b'), /already in a Google Meet meeting/);
  await assert.rejects(seats.ask({ seat: 'a', do: 'share', picture: {} as never, sound: {} as never }), /does not work yet/);
  await seats.ask({ seat: 'a', do: 'close' });
  await open('b');
  await seats.ask({ seat: 'b', do: 'look' });
  assert.deepEqual([made.length, made[0]!.over], [2, true], 'the next seat waits for the profile');
});

test('a guest Meet turns away is asked to sign in, in a browser nobody steers; signed in, the seat joins unseen again', async (t) => {
  const says: { phase: string; words?: string } = { phase: 'refused', words: "You can't join this video call" };
  const { seats, open, made, signIn } = pc(t, says);
  await open('a', true);
  assert.equal((await seats.ask({ seat: 'a', do: 'look' })).phase, 'signin');
  await seats.ask({ seat: 'a', do: 'show' });
  await until(() => made.length === 2);
  assert.ok(made[0]!.over);
  assert.ok(!made[1]!.args.some((arg) => /headless|remote-debugging/.test(arg)));
  assert.equal(made[1]!.args.at(-1), `https://accounts.google.com/ServiceLogin?continue=${encodeURIComponent(`${MEET}?hl=en`)}`);
  assert.deepEqual(await seats.ask({ seat: 'a', do: 'look' }), { phase: 'signin' });
  signIn();
  made[1]!.exit();
  await until(() => made.length === 3);
  says.phase = 'in';
  delete says.words;
  assert.deepEqual(await seats.ask({ seat: 'a', do: 'look' }), { phase: 'in' });
  assert.ok(made[2]!.args.includes('--headless=new'));
});

test('Microsoft Teams goes the same way; its no is a no, and its sign-in opens at Teams itself', async (t) => {
  const says: { phase: string; words?: string } = { phase: 'refused', words: 'x' };
  const { seats, open, made } = pc(t, says);
  const link = 'https://teams.live.com/meet/9351?p=abc';
  await open('a', true, link);
  assert.ok(made[0]!.args.includes('--headless=new'));
  assert.equal((await seats.ask({ seat: 'a', do: 'look' })).phase, 'refused');
  await seats.ask({ seat: 'a', do: 'show' });
  await until(() => made.length === 2);
  assert.equal(made[1]!.args.at(-1), 'https://teams.live.com/v2/');
});

test('a no from somebody in the meeting is a no, not a sign-in', async (t) => {
  const says: { phase: string; words?: string } = { phase: 'waiting' };
  const { seats, open } = pc(t, says);
  await open('a', true);
  await seats.ask({ seat: 'a', do: 'look' });
  Object.assign(says, { phase: 'refused', words: 'denied your request' });
  assert.equal((await seats.ask({ seat: 'a', do: 'look' })).phase, 'refused');
});

test('a seat that grows too big ends with a plain sentence', async (t) => {
  const { seats, open, made } = pc(t, { phase: 'in' }, MOST_MB + 1);
  await open('a');
  await until(() => made[0]?.over === true);
  assert.match((await seats.ask({ seat: 'a', do: 'look' })).words!, /grew to 2\.4 GB of memory and was closed/);
});

test('tasklist\'s numbers are read in every way of writing them', () => {
  const text = '"chrome.exe","12","Console","1","1.234.567 K"\r\n"chrome.exe","13","Console","1","2,000 K"\r\n"chrome.exe","99","Console","1","5 K"\r\n';
  assert.equal(tasklistKb(text, new Set([12, 13])), 1_236_567);
});
