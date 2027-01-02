// A person's own Moonwalk job in the programs of their PC (src/runtime/computer/moon-person.ts) with pretend windows and a
// scripted provider.
// Owns: the window it begins in, and the words said in the instant it ends. Never: retests the loop or a real window.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { moonLiveOf } from '../../../src/runtime/browser/moon-live.ts';
import { callerOf } from '../../../src/runtime/computer/lease.ts';
import { hearAhead, listPrograms } from '../../../src/runtime/computer/moon-ahead.ts';
import { startPcMoon } from '../../../src/runtime/computer/moon-person.ts';
import { beginsIn } from '../../../src/runtime/computer/moon-place.ts';
import { workPcMoon, type PcMoonComputer } from '../../../src/runtime/computer/moon-work.ts';
import type { RuntimeServices } from '../../../src/runtime/contracts.ts';
import { cleanupB055, toolCtx } from '../browser/b055-fakes.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider, type Sent } from '../moonwalk/ask-company.ts';

after(cleanupB055);

const PAINT = 7;
const NOTEPAD = 8;
const window = (hwnd: number, process: string, foreground: boolean) =>
  ({ hwnd, title: `Untitled - ${process}`, process, pid: hwnd, rect: [0, 0, 800, 600], minimized: false, foreground, app: false });

/** Paint stands in front; Notepad opens when this PC has it. Both hold one line. */
async function rig(options: { quick?: boolean; programs?: string[]; says?: (sent: Sent) => string; onText?: (text: string) => void } = {}) {
  const windows = [window(PAINT, 'Paint', true)];
  const read: number[] = [];
  const launched: string[] = [];
  const computer = {
    canControl: () => true,
    programNames: async () => ['Notepad', 'Paint'],
    windows: async () => windows.map((w) => ({ ...w })),
    launch: async (name: string) => {
      launched.push(name);
      if (!(options.programs ?? ['Notepad']).includes(name)) return false;
      windows[0]!.foreground = false;
      windows.push(window(NOTEPAD, 'Notepad', true));
      return true;
    },
    nodes: async ({ window: hwnd }: { window: number }) => {
      read.push(hwnd);
      const { title } = windows.find((w) => w.hwnd === hwnd)!;
      return { hwnd, title, popups: [], truncated: false, nodes: [
        { d: 0, p: -1, rid: '1', role: 'window', name: title, rect: [0, 0, 800, 600] },
        { d: 1, p: 0, rid: '2', role: 'text', name: 'Milk and eggs', rect: [10, 40, 300, 20] },
      ] };
    },
  } as unknown as PcMoonComputer;
  const h = await company([entered('acc_key', 'anthropic'), ...(options.quick ? [entered('acc_openai', 'openai')] : [])]);
  Object.assign(h.services, {
    host: toolCtx({}).services.host, spend: { record() {} },
    secrets: { redact: (text: string) => { options.onText?.(text); return text; } },
  });
  const services = h.services as RuntimeServices;
  const mock = provider((sent) => answered(options.says?.(sent) ?? '= "It says milk." "Milk and eggs"'));
  const line = { fetch: mock.fetch, pause: noPause };
  return { services, computer, line, read, launched, live: moonLiveOf(services), start: (job: string, alone?: true) => startPcMoon(services, job, { computer, alone, ...line }) };
}

test('the program a job says to begin with, as they wrote it', () => {
  for (const [job, want] of [
    ['Open Notepad and write three lines', 'Notepad'], ['Please start the calculator', 'calculator'], ['Öffne den Editor und schreib', 'Editor'],
    ['In Excel, sum the first column', 'Excel'], ['Im Taschenrechner 3 mal 4', 'Taschenrechner'],
    ['Write this into Notepad', undefined], ['Open the file in Notepad', undefined], ['Open settings.txt', undefined], ['What is in front of me?', undefined],
  ] as const) assert.equal(beginsIn(job), want, job);
});

test('a job that names its program begins there and never reads what stands in front', async () => {
  const r = await rig();
  await r.start('Open Notepad and tell me what it says');
  assert.deepEqual(r.launched, ['Notepad']);
  assert.deepEqual([...new Set(r.read)], [NOTEPAD]);
  assert.equal(r.live.state().jobs[0]!.end!.kind, 'answer');
});

test('a program opened while they still spoke is where the job begins, whatever its words say, and is not started again', async () => {
  const r = await rig({ quick: true });
  const settled = async () => { for (let i = 0; i < 50; i += 1) await new Promise((go) => setImmediate(go)); };
  const computer = r.computer as never;
  listPrograms(r.services, computer);
  await settled();
  hearAhead(r.services, 'I need Notepad for a moment', { computer, fetch: async () => Response.json({ answers: [{ choice: '0', confidence: 0.97 }] }) });
  await settled();
  assert.deepEqual(r.launched, ['Notepad']);
  await r.start('I need Notepad for a moment: what does it say?');
  assert.deepEqual(r.launched, ['Notepad']);
  assert.deepEqual([...new Set(r.read)], [NOTEPAD]);
  assert.equal(r.live.state().jobs[0]!.end!.kind, 'answer');
});

test('a program that is missing: a person\'s job goes on from the window in front, an agent hears it', async () => {
  const r = await rig({ programs: [] });
  await r.start('Open Notepad and tell me what it says');
  assert.deepEqual([...new Set(r.read)], [PAINT]);
  assert.equal(r.live.state().jobs[0]!.end!.kind, 'answer');

  const { signal } = new AbortController();
  await assert.rejects(workPcMoon(r.services, {
    computer: r.computer, caller: callerOf({ agent: { id: 'ag_ada', name: 'Ada' } }), app: 'Notepad', job: 'What does it say?', signal, payer: 'ag_ada', ref: 'run_1',
  }, r.line), /no program "Notepad"/);
});

test('ordered in a call, a question ends the job instead of waiting where nobody sees it', async () => {
  const r = await rig({ says: () => '? "Which list?"' });
  await r.start('Open Notepad and read the list', true);
  const { end } = r.live.state().jobs[0]!;
  assert.deepEqual([end?.kind, end?.asked], ['stopped', 'Which list?']);
});

test('words in the instant the job ends are worked on in the window it ended in', async () => {
  let said = false;
  const r = await rig({
    says: ({ body }) => (JSON.stringify(body.messages).includes('And the eggs') ? '= "And eggs too." "Milk and eggs"' : '= "It says milk." "Milk and eggs"'),
    onText: (text) => {
      if (said || text !== 'It says milk.') return;
      said = true;
      assert.equal(r.live.say(r.live.mine()!.id, 'And the eggs?'), true);
    },
  });
  await r.start('Open Notepad and tell me what it says');
  const [job] = r.live.state().jobs;
  assert.equal(said, true);
  assert.equal(job!.end!.text, 'It says milk.\nAnd eggs too.');
  assert.equal(job!.job, 'Open Notepad and tell me what it says\nAnd the eggs?');
  assert.deepEqual(r.launched, ['Notepad'], 'not opened a second time');
  assert.deepEqual([...new Set(r.read)], [NOTEPAD]);
  assert.equal(r.live.say(job!.id, 'And bread?'), false, 'now it is over');
});
