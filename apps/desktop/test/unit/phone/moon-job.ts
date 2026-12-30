// One Moonwalk job on a pretend phone, from the worker's line to the touch. Never: a real phone, model, app or account.
import assert from 'node:assert/strict';
import type { MoonScreen } from '../../../src/runtime/phone/moon-touch.ts';
import { workPhoneMoon, type PhoneMoonWork } from '../../../src/runtime/phone/moon-work.ts';
import { entered } from '../models/harness.ts';
import { answered, company, noPause, provider, type Sent } from '../moonwalk/ask-company.ts';
import { PretendPhone, type Row } from './pretend-phone.ts';

export type Aim = (name: string) => string;
type Line = string | ((n: Aim) => string);

/** A name as the worker is shown it: without signs nobody sees. */
const escaped = (text: string): string => text.normalize('NFC').replace(/\p{Cf}/gu, '').replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Works one screen with these answers of the worker. */
export async function work(rows: Row[], lines: Line[], more: Partial<MoonScreen> = {}, onAct?: (phone: PretendPhone, act: string) => void, own: { job?: string; secrets?: object; app?: string } = {}) {
  const phone = new PretendPhone(rows, more);
  if (onAct) phone.onAct = (act) => onAct(phone, act);
  const h = await company([entered('acc_key', 'anthropic')]);
  Object.assign(h.services, { secrets: own.secrets ?? { redact: (s: string) => s }, spend: { record: () => {} } });
  const seen: string[] = [];
  const missed: string[] = [];
  let at = 0;
  const mock = provider((sent: Sent) => {
    if (/sonnet/.test(String(sent.body.model))) return answered('x "stop"'); // the stronger model, asked before the worker's x ends the job
    const text = JSON.stringify(sent.body.messages);
    seen.push(text);
    const line = [...lines, 'x "stop"'][Math.min(at, lines.length)]!;
    at += 1;
    if (typeof line === 'string') return answered(line);
    // '' is the thing without a name: its number stands alone in the brackets.
    return answered(line((name) => {
      const all = [...text.matchAll(new RegExp(name ? `\\[(?:\\w+ )?(\\d{3,4}) [^\\]]*?${escaped(name)}` : '\\[(\\d{3,4})\\]', 'g'))];
      if (!all.length) missed.push(name || '(no name)');
      return all.at(-1)?.[1] ?? '999';
    }));
  });
  const phoneOf = { moon: async (_serial: string | undefined, args: Record<string, unknown>) => (args.act === 'open' ? { ...await phone.step({ still: true }) as object, done: true } : phone.step(args)), open: async () => {}, appFor: async () => ({ pkg: phone.now.pkg }) };
  const { result } = await workPhoneMoon(h.services, {
    job: own.job ?? 'Look what is on this screen and go on.', phone: phoneOf as unknown as PhoneMoonWork['phone'], signal: new AbortController().signal, payer: 'ag_ada', ref: 'run_1', ...(own.app ? { app: own.app } : {}),
  }, { fetch: mock.fetch, pause: noPause });
  assert.deepEqual(missed, [], `the test itself: not on the screen the worker was sent: ${seen[0]?.slice(-600)}`);
  return { phone, result, seen, sent: JSON.stringify(mock.sent.map((s) => s.body)), events: JSON.stringify(h.events) };
}

export const ROOT: Row = { cls: 'FrameLayout' };
export const button = (text: string, more: Row = {}): Row => ({ in: 0, cls: 'Button', text, clickable: true, bounds: [0, 1700, 1000, 1850], ...more });
export const icon = (more: Row = {}): Row => ({ in: 0, cls: 'ImageButton', clickable: true, bounds: [880, 1700, 1000, 1850], ...more });
export const words = (text: string, top = 200, more: Row = {}): Row => ({ in: 0, cls: 'TextView', text, bounds: [0, top, 1000, top + 80], ...more });
export const field = (hint: string, more: Row = {}): Row => ({ in: 0, cls: 'EditText', edit: true, hint, bounds: [0, 1700, 600, 1850], ...more });
/** A button made of a clickable box with several texts in it, as Compose and most shops build it. */
export const made = (...texts: string[]): Row[] => [
  { in: 0, cls: 'View', clickable: true, bounds: [0, 1700, 1000, 1850] },
  ...texts.map((text, i): Row => ({ in: 1, cls: 'TextView', text, bounds: [i * 300, 1720, i * 300 + 290, 1820] })),
];
