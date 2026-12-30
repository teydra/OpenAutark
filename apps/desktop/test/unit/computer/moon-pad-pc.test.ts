// A key pad in a Windows program, with a pretend window: its keys go by their signs, also where they are called "Seven", and Send is
// held against the display, as on a phone (phone/moon-pad.test.ts) and a web page (moonwalk/pad-web.test.ts).
// Owns: that a PC has both. Never: which numbers count as the same (moonwalk/display.test.ts). No real window or network.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MoonTabPage } from '../../../src/runtime/browser/moon-page.ts';
import { MoonPcSide } from '../../../src/runtime/computer/moon-side.ts';
import type { PcMoonComputer } from '../../../src/runtime/computer/moon-work.ts';
import type { UiNode } from '../../../src/runtime/computer/tree.ts';
import { moonwalk } from '../../../src/runtime/moonwalk/job.ts';
import { MoonPhone } from '../../../src/runtime/phone/moon-run.ts';
import { models } from '../moonwalk/job-stage.ts';

/** One window with these keys. `shown`: what stands above them after these presses. */
async function work(keys: readonly string[], shown: (presses: string[]) => string, answers: readonly string[], job: string) {
  const presses: string[] = [];
  const nodes = (): UiNode[] => [
    { p: -1, role: 'window', name: 'Pad', rect: [0, 0, 420, 640] },
    { p: 0, role: 'text', name: shown(presses), rect: [40, 60, 340, 60] },
    ...keys.map((name, i) => ({ p: 0, role: 'button', name, patterns: ['invoke'], rect: [40 + (i % 4) * 90, 200 + Math.floor(i / 4) * 60, 84, 54] })),
  ].map((node, i) => ({ d: node.p < 0 ? 0 : 1, rid: String(i), ...node }) as unknown as UiNode);
  const computer = {
    canControl: () => true,
    programNames: async () => [],
    windows: async () => [{ hwnd: 7, title: 'Pad', process: 'Pad', pid: 7, rect: [0, 0, 420, 640], minimized: false, foreground: true, app: false }],
    nodes: async () => ({ hwnd: 7, title: 'Pad', popups: [], truncated: false, nodes: nodes() }),
    focusWindow: async () => ({ focused: true }),
    refTo: ({ rid }: { rid: string }) => rid,
    act: async ({ ref }: { ref: string }) => {
      const now = nodes()[Number(ref)]!;
      presses.push(now.name!);
      return { now };
    },
  } as unknown as PcMoonComputer;
  let now = 1000;
  const side = new MoonPcSide({ computer, caller: {} as never, signal: new AbortController().signal, launch: async () => false, wait: async (ms: number) => { now += ms; }, now: () => now });
  const page = await new MoonTabPage(new MoonPhone(side).run, { apps: true, pc: true, now: () => now }).open();
  const { ask } = models(answers);
  const r = await moonwalk({ job, page, ask });
  return { presses, heard: r.messages.slice(2).map((m) => m.content).join(' ') };
}

const TILL = [...'123456789.0', 'Send'];
const amount = (presses: string[]): string => `${presses.join('') || '0'} EUR`;
const SEND = 111;

test('an amount goes in by its signs, then Send, in one answer', async () => {
  const { presses } = await work(TILL, amount, [`n "37.50"\n${SEND}`, 'x "enough"'], 'Send Lena 37.50 euros.');
  assert.deepEqual(presses, ['3', '7', '.', '5', '0', 'Send']);
});

test('a key by its row number does not go, nor the Send behind it: 107 for the 7 sent 38.50 (30.12.2026)', async () => {
  const { presses, heard } = await work(TILL, amount, [`102\n107\n109\n104\n110\n${SEND}`, 'x "enough"'], 'Send Lena 37.50 euros.');
  assert.deepEqual(presses, []);
  assert.match(heard, /is the key 3 of a pad: type there with n/);
});

test('a key that did not land: Send does not go', async () => {
  const { presses, heard } = await work(TILL, (all) => amount(all.filter((_, i) => i !== 1)), [`n "37.50"\n${SEND}`, 'x "enough"'], 'Send Lena 37.50 euros.');
  assert.ok(!presses.includes('Send'));
  assert.match(heard, /the display shows 3\.50 EUR, but you typed 37\.50/);
});

test('the calculator of Windows, whose keys are words, in English and German', async () => {
  const english = ['Seven', 'Eight', 'Nine', 'Four', 'Five', 'Six', 'One', 'Two', 'Three', 'Zero', 'Plus', 'Minus', 'Multiply by', 'Divide by', 'Decimal separator', 'Equals'];
  const first = await work(english, () => 'Display is 0', ['n "57*8.9-4="', 'x "enough"'], 'Work it out.');
  assert.deepEqual(first.presses, ['Five', 'Seven', 'Multiply by', 'Eight', 'Decimal separator', 'Nine', 'Minus', 'Four', 'Equals']);
  const german = ['Sieben', 'Acht', 'Neun', 'Vier', 'Fünf', 'Sechs', 'Eins', 'Zwei', 'Drei', 'Null', 'Plus', 'Minus', 'Multiplizieren mit', 'Dividieren durch', 'Dezimaltrennzeichen', 'Gleich'];
  const second = await work(german, () => 'Anzeige: 0', ['n "50/2,5="', 'x "enough"'], 'Rechne das aus.');
  assert.deepEqual(second.presses, ['Fünf', 'Null', 'Dividieren durch', 'Zwei', 'Dezimaltrennzeichen', 'Fünf', 'Gleich']);
});
