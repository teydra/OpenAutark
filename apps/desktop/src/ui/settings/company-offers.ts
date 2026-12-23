// "Companies" at the bottom of Settings › Devices (Stanislaus 23.12.2026): what CompaniesField.tsx shows and what a tap does.
// The companies the person has on their other devices and not here come as an offer; one tap adds one, without a code.
// - In the desktop window this PC's runtime finds and adds them (companies.offers, companies.addHere).
// - In the phone app the app itself does (native-port.ts OFFERS), because a new company gets a key of its own there.
// - One this device was taken out of on another device needs an Accept there: the ordinary join, with the code filled in.
// Owns: the rows as they stand, what each tap came to, and the sentences. Never: decides who may add (runtime/remote/
// company-offers.ts does), and never adds one by itself.

import { signal } from '@preact/signals';
import { platform } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { nativeCan, onNative, sendNative } from '../pwa/native-port.ts';
import { phoneStatus, picture, switchCompany } from '../pwa/phone-companies.ts';

/** One company of the field; `on`: the device that has it, `off`: that one is offline, `ask`: needs an Accept, `again`: deleted from this phone earlier, `adding`: this PC has been adding it for so many ms. */
export interface OfferRow { key: string; name: string; icon?: string; on?: string; off?: boolean; ask?: boolean; again?: boolean; adding?: number }
/** What the tap on a row came to: on its way (`slow`: for a while now), waiting for the Accept (the phone app asked), going on in the window that opened (a PC: it asks there), in (`id` opens it), or why not. */
export type OfferStep = { at: 'busy'; slow?: true } | { at: 'asking' } | { at: 'window' } | { at: 'in'; id: string } | { at: 'failed'; text: string };
type Steps = ReadonlyMap<string, OfferStep>;

/** The rows (undefined until the first answer), why the last look failed, and the taps. */
export const offerRows = signal<OfferRow[] | undefined>(undefined);
export const offersFailed = signal<string | null>(null);
export const offerSteps = signal<Steps>(new Map());

const phone = (): boolean => platform !== 'desktop';
export const here = (): 'device' | 'phone' => (phone() ? 'phone' : 'device');
/** Whether the phone app offers companies (its 'status' says offers:true; an older app shows no field). */
export const phoneOffers = (): boolean => phoneStatus.value !== null && nativeCan('offers');

/** The rows hold still: what is shown keeps its place, and one just added stays with its "Open". */
export function keepRows(shown: OfferRow[], offers: OfferRow[], steps: Steps): OfferRow[] {
  const now = new Map(offers.map((offer) => [offer.key, offer]));
  const held = (key: string): boolean => ['busy', 'in'].includes(steps.get(key)?.at ?? '');
  const kept = shown.filter(({ key }) => now.has(key) || held(key)).map((row) => now.get(row.key) ?? row);
  const had = new Set(kept.map((row) => row.key));
  return [...kept, ...offers.filter((offer) => !had.has(offer.key))];
}

/** A new list: a company offered again is not in any more, and one that waited for an Accept and is gone has it. */
export function takeOffers(offers: OfferRow[]): void {
  const offered = new Set(offers.map((offer) => offer.key));
  const steps = new Map([...offerSteps.peek()].filter(([key, { at }]) => (at === 'in' ? !offered.has(key) : at === 'asking' || at === 'window' ? offered.has(key) : true)));
  offerRows.value = keepRows(offerRows.peek() ?? [], offers, steps);
  offerSteps.value = steps;
  offersFailed.value = null;
}

function step(key: string, to: OfferStep | undefined): void {
  const steps = new Map(offerSteps.peek());
  if (to) steps.set(key, to); else steps.delete(key);
  offerSteps.value = steps;
}

/** After this long the row says that it takes longer. A device under load needs minutes to start one more company, and the tap waits for it. */
const SLOW_MS = 20_000;
function begin(key: string): void {
  const busy: OfferStep = { at: 'busy' };
  step(key, busy);
  const timer = setTimeout(() => { if (offerSteps.peek().get(key) === busy) step(key, { at: 'busy', slow: true }); }, SLOW_MS) as unknown as { unref?(): void };
  timer.unref?.(); // node only: a test does not wait for it
}
/** It is on its way: by a tap on this page, or by one before the page was opened anew. */
export const isAdding = (row: OfferRow, now: OfferStep | undefined): boolean => now?.at === 'busy' || (row.adding !== undefined && now?.at !== 'in' && now?.at !== 'failed');

const text = (value: unknown, max: number): string => (typeof value === 'string' ? value.trim().slice(0, max) : '');
/** As runtime/remote/company-offers.ts bounds them. */
const MOST = 100;
const ICON_MAX = 48_000;

/** The app's 'offers' message; a row without a key or a name is skipped. */
export function parseOffers(msg: Record<string, unknown>): OfferRow[] {
  const out = new Map<string, OfferRow>();
  for (const row of Array.isArray(msg.list) ? msg.list.slice(0, MOST) as unknown[] : []) {
    const item = (row && typeof row === 'object' ? row : {}) as Record<string, unknown>;
    const key = text(item.key, 64);
    const name = text(item.name, 80);
    const on = text(item.on, 80);
    const icon = picture(item.icon, ICON_MAX);
    if (!key || !name || out.has(key)) continue;
    out.set(key, { key, name, ...(icon ? { icon } : {}), ...(on ? { on } : {}), ...(item.off === true && on ? { off: true } : {}),
      ...(item.ask === true ? { ask: true } : {}), ...(item.again === true ? { again: true } : {}) });
  }
  return [...out.values()];
}

const NOT_ADDED = 'This company could not be added now. Try again in a moment.';

/** The app's word on a tap. */
export function takeAdded(msg: Record<string, unknown>): void {
  const key = text(msg.key, 64);
  if (!key) return;
  const on = text(msg.on, 80);
  if (msg.ok === true) step(key, { at: 'in', id: text(msg.id, 64) });
  else if (msg.asking === true) step(key, { at: 'asking' });
  else if (msg.off === true && on) {
    step(key, undefined);
    offerRows.value = offerRows.peek()?.map((row) => (row.key === key ? { ...row, on, off: true } : row));
  } else step(key, { at: 'failed', text: text(msg.error, 300) || NOT_ADDED });
}

let turn = 0;
/** Looks again. The app answers with a message; on a PC the last look counts, so one that began before an add never brings the row back. */
export async function lookForOffers(): Promise<void> {
  if (phone()) { sendNative({ t: 'offers' }); return; }
  const mine = ++turn;
  try {
    const { offers } = await rpc.call('companies.offers');
    if (mine === turn) takeOffers(offers);
  } catch (error) { if (mine === turn) offersFailed.value = errorText(error); }
}

let wired = false;
/** The page opens: the app's messages are heard from now on, and what an earlier visit left behind goes. */
export function startOffers(): void {
  const steps = offerSteps.peek();
  offerRows.value = offerRows.peek()?.filter((row) => steps.get(row.key)?.at !== 'in');
  offerSteps.value = new Map([...steps].filter(([, { at }]) => at === 'busy' || (at === 'asking' && phone())));
  if (!phone() || wired) return;
  wired = true;
  onNative('offers', (msg) => takeOffers(parseOffers(msg)));
  onNative('offerAdded', takeAdded);
}

/** The phone app adds one company at a time: while it does, the other buttons wait. */
export const addingOne = (): boolean => phone() && [...offerSteps.value.values()].some(({ at }) => at === 'busy');

/** "Add to this device"; `askToJoin`: on a PC, what an Accept takes – the join with the company's code filled in. */
export async function addOffer(row: OfferRow, askToJoin: (code: string) => Promise<void>): Promise<void> {
  const { key } = row;
  const now = offerSteps.peek().get(key);
  if (now?.at === 'asking' || isAdding(row, now) || addingOne()) return;
  begin(key);
  if (phone()) {
    if (!sendNative({ t: 'offerAdd', key })) step(key, { at: 'failed', text: NOT_ADDED });
    return;
  }
  try {
    const answer = await rpc.call('companies.addHere', { key });
    if ('ask' in answer) await askToJoin(answer.code);
    step(key, 'ask' in answer ? { at: 'window' } : { at: 'in', id: answer.id });
  } catch (error) { step(key, { at: 'failed', text: errorText(error) }); }
  void lookForOffers();
}

/** "Open" beside a company that is in now. */
export async function openAdded(id: string): Promise<void> {
  if (phone()) switchCompany(id);
  else await rpc.call('companies.open', { id });
}

/** The line under a company's name. */
export function offerLine(row: OfferRow, now: OfferStep | undefined, where = here()): string {
  if (isAdding(row, now)) {
    if (!(now?.at === 'busy' && now.slow) && (row.adding ?? 0) < SLOW_MS) return `Adding it to this ${where}…`;
    return where === 'phone' ? 'Still adding it. It can take a few minutes.' : 'Still adding it. This device is busy, so it can take a few minutes.';
  }
  if (now?.at === 'asking') return `Press Accept on one of your devices that is in ${row.name}.`;
  if (now?.at === 'window') return 'Go on in the window that just opened. If you closed it, you can start again here.';
  if (now?.at === 'in') return `Added to this ${where}`;
  if (row.off) return `${row.on} is offline. Turn it on to add ${row.name}.`;
  if (now?.at === 'failed') return now.text;
  if (row.ask) return `This ${where} was removed from ${row.name}. Adding it again needs Accept on a device that is in it.`;
  return row.on ? `On ${row.on}` : row.again ? `You deleted it from this ${where}` : '';
}
