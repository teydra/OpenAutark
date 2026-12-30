// The companies the person has on their other devices and not here (Stanislaus 23.12.2026): what the tiles in the profile menu
// (shell/CompanyTiles.tsx) show, and what a tap does.
// They come as an offer; one tap adds one, without a code.
// - In the desktop window this PC's runtime finds and adds them (companies.offers, companies.addHere).
// - In the phone app the app itself does (native-port.ts OFFERS), because a new company gets a key of its own there.
// - With My ID, on both, the person's own devices tell what they have and give it at one tap (shell/my-id/door.ts).
//   A phone has a second way: what My ID could not bring, the same tap asks of the PC the app is linked to.
// - One this device was taken out of on another device needs an Accept there: the ordinary join, with the code filled in.
// Every text says "this device": a phone and a PC are equal here.
// Owns: the rows as they stand, when to look again, what each tap came to, and the sentences. Never: decides who may add
// (runtime/remote/company-offers.ts does), and never adds one by itself.

import { effect, signal } from '@preact/signals';
import { useEffect } from 'preact/hooks';
import type { Offer } from '../../shared/model/remote.ts';
import { MY_ID_ON, type MyCompany, type MyLoadResult } from '../../shared/model/my-id.ts';
import { codeLink, companyIdOf, newCompanyIdOf } from '../../shared/company/index.ts';
import { askMyId, awaitLoad, myIdHere } from '../shell/my-id/door.ts';
import { myId } from '../shell/my-id/state.ts';
import { acceptText, holders, loadNews, loadStep, NOT_ADDED, OTHER_USER, ownLine } from './company-load.ts';
import { knownUser } from '../../shared/model/companies.ts';
import { deviceList } from '../lib/devices.ts';
import { platform } from '../lib/platform.ts';
import { errorText, rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { nativeCan, onNative, sendNative } from '../pwa/native-port.ts';
import { phoneStatus, picture, switchCompany } from '../pwa/phone-companies.ts';

/** One company to add; `on`: the device that has it, `also`: more of the person's own that do, `off`: none of them is online, `ask`: needs an Accept, `again`: deleted from this device earlier, `adding`: this PC has been adding it for so many ms. */
export interface OfferRow { shifted?: true; own?: true; key: string; name: string; icon?: string; on?: string; also?: string[]; off?: boolean; ask?: boolean; again?: boolean; adding?: number; load?: Offer['load'] }
/** What the tap on a row came to: on its way (`slow`: for a while now), waiting until its code is typed on the other device (the phone app asked and shows the code itself; `digits`: the one of an app that does not), going on in the window that opened (a PC: it asks there), in (`id` opens it), or why not. */
export type OfferStep = { at: 'busy'; slow?: true } | { at: 'asking'; digits?: string } | { at: 'window'; on?: string } | { at: 'elsewhere'; company: string | null } | { at: 'in'; id: string } | { at: 'failed'; text: string; blocked?: true; join?: string };
type Steps = ReadonlyMap<string, OfferStep>;

/** The rows (undefined until the first answer), why the last look failed, and the taps. */
const legacyRows = signal<OfferRow[] | undefined>(undefined);
const ownRows = signal<MyCompany[]>([]);
/** What My ID listed last. It outlives the closed menu: "Type it on Office PC" belongs to the company, not to the open page. */
let listed: ReadonlySet<string> = new Set();
/** A new list from My ID; none: the menu closes. */
export function takeOwn(rows?: MyCompany[]): void {
  if (rows) listed = new Set(rows.map(({ key }) => key));
  ownRows.value = rows ? keepRows(ownRows.peek(), rows, offerSteps.peek()) : [];
}
const scanning = signal(false);

/** The menu alone shows the person line. The one company has one tile, even when it came both ways. `linked`: a phone, where the PC it is linked to can add one that My ID sees offline. */
export function menuRows(offers: OfferRow[] | undefined, own: MyCompany[], enabled: boolean, linked = false): OfferRow[] | undefined {
  if (!enabled) return offers;
  // A local person reservation never falls through to the legacy button, even for one frame.
  offers = offers?.filter((row) => !row.load?.person);
  // One that is still being added the older way keeps its row: nothing else can stop it.
  const older = new Set(offers?.filter((row) => row.load).map(({ key }) => key));
  own = own.filter(({ key }) => !older.has(key));
  if (!own.length) return offers;
  const keys = new Set(own.map(({ key }) => key));
  return [...own.map((row): OfferRow => {
    const old = offers?.find((offer) => offer.key === row.key);
    if (linked && row.off && old && !old.off && !old.ask && !old.again) return { ...old, ...(row.shifted ? { shifted: true } : {}) };
    return { ...row, own: true, ...(old?.again ? { again: true } : {}) };
  }), ...(offers ?? []).filter(({ key }) => !keys.has(key))];
}

export const offerRows = MY_ID_ON ? signal<OfferRow[] | undefined>(undefined) : legacyRows;
if (MY_ID_ON) effect(() => {
  const active = myIdHere() && myId.value?.is === 'in';
  const rows = menuRows(legacyRows.value, active ? ownRows.value : [], true, phone());
  offerRows.value = active && !rows?.length && scanning.value ? undefined : rows;
});
export const offersFailed = signal<string | null>(null);
export const offerSteps = signal<Steps>(new Map());

function phone(): boolean { return platform !== 'desktop'; }
/** Whether the phone app offers companies (its 'status' says offers:true; an older app shows none). */
export const phoneOffers = (): boolean => phoneStatus.value !== null && nativeCan('offers');
/** Whether this window may see and add them: the one condition for the tiles. A colleague's browser session has none. */
export const offersHere = (): boolean => (platform === 'desktop' ? can('companies.offers') : phoneOffers());

/** Without the companies whose tile still offers "Open": in the list above the tiles they would stand a second time. */
export function besideTiles<T extends { id: string | null; current: boolean }>(list: T[]): T[] {
  const open = new Set((offerRows.value ?? []).map(({ key }) => { const now = offerSteps.value.get(key); return now?.at === 'in' ? now.id : undefined; }));
  return list.filter(({ id, current }) => current || id === null || !open.has(id));
}

/** The rows hold still: what is shown keeps its place, and one just added stays with its "Open". */
export function keepRows<T extends OfferRow>(shown: T[], offers: T[], steps: Steps): T[] {
  const now = new Map(offers.map((offer) => [offer.key, offer]));
  const held = (key: string): boolean => ['busy', 'in'].includes(steps.get(key)?.at ?? '');
  const kept = shown.filter(({ key }) => now.has(key) || held(key)).map((row) => now.get(row.key) ?? row);
  const had = new Set(kept.map((row) => row.key));
  return [...kept, ...offers.filter((offer) => !had.has(offer.key))];
}

/** A new list: a company offered again is not in any more, and one that waited for an Accept and is gone has it. */
export function takeOffers(offers: OfferRow[]): void {
  const offered = new Set(offers.filter((row) => !row.load?.person).map((offer) => offer.key));
  for (const key of missed) if (!offered.has(key) && !listed.has(key)) missed.delete(key); // nothing is left to say of it
  const steps = new Map([...offerSteps.peek()].filter(([key, { at }]) => listed.has(key) || (at === 'in' ? !offered.has(key) : at === 'asking' || at === 'window' ? offered.has(key) : true)));
  legacyRows.value = keepRows(legacyRows.peek() ?? [], offers, steps);
  offerSteps.value = steps;
  offersFailed.value = null;
}

/** Whether the tiles are in sight, and the companies whose add met something the person has to know while they were not: the next opening says it. */
let inSight = false;
const missed = new Set<string>();
/** The first of them – it failed, waits for an Accept, or its device is offline: its strip stands open at the next opening. */
export const missedOffer = (): string | undefined => [...missed][0];
const tell = (key: string, needed: boolean): void => { if (needed && !inSight) missed.add(key); else missed.delete(key); };

function step(key: string, to: OfferStep | undefined): void {
  tell(key, to?.at === 'failed' || to?.at === 'asking' || to?.at === 'elsewhere' || (to?.at === 'window' && !!to.on));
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
const isAdding = (row: OfferRow, now: OfferStep | undefined): boolean => now?.at === 'busy' || (row.adding !== undefined && now?.at !== 'in' && now?.at !== 'failed');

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
    out.set(key, { key, name, ...(item.shifted === true ? { shifted: true } : {}), ...(icon ? { icon } : {}), ...(on ? { on } : {}), ...(item.off === true && on ? { off: true } : {}),
      ...(item.ask === true ? { ask: true } : {}), ...(item.again === true ? { again: true } : {}) });
  }
  return [...out.values()];
}


/** The app's word on a tap. */
export function takeAdded(msg: Record<string, unknown>): void {
  const key = text(msg.key, 64);
  if (!key) return;
  const on = text(msg.on, 80);
  if (msg.ok === true) step(key, { at: 'in', id: text(msg.id, 64) });
  else if (msg.asking === true) {
    const digits = text(msg.digits, 8); // only the app of 0.3.76-beta.8 says them
    step(key, { at: 'asking', ...(/^\d{4}$/.test(digits) ? { digits } : {}) });
  }
  else if (msg.off === true && on && !listed.has(key)) { // My ID's row does not show this: there it is a failure like any other
    step(key, undefined);
    tell(key, true);
    legacyRows.value = legacyRows.peek()?.map((row) => (row.key === key ? { ...row, on, off: true } : row));
  } else step(key, { at: 'failed', text: text(msg.error, 300) || NOT_ADDED });
}

let turn = 0;
let looking = false;
/** Looks again. The app answers with a message; on a PC the last look counts, so one that began before an add never brings the row back. */
export async function lookForOffers(periodic = false): Promise<void> {
  if (phone()) { sendNative({ t: 'offers' }); return; }
  // The timer can be faster than a silent PC's timeout. Only a real change supersedes a pending read.
  if (periodic && looking) return;
  looking = true;
  const mine = ++turn;
  try {
    const { offers } = await rpc.call('companies.offers');
    if (mine !== turn) return;
    const before = legacyRows.peek() ?? [];
    const through = before.filter((row) => row.load && !offers.some((offered) => offered.key === row.key));
    if (through.length) {
      // Gone from the list can mean stopped, too. Never offer Open without a finished company.
      const { companies } = await rpc.call('companies.list');
      if (mine !== turn) return;
      for (const { key, load } of through) {
        if (load && companies.some((entry) => entry.id === load.id && !entry.loading)) step(key, { at: 'in', id: load.id });
      }
      legacyRows.value = before.map((row) => through.includes(row) ? { ...row, load: undefined, adding: undefined } : row);
    }
    takeOffers(offers.map((offer) => {
      const was = offer.load && !offer.on && before.find((row) => row.key === offer.key);
      return was ? { ...offer, name: was.name, icon: was.icon } : offer;
    }));
  } catch (error) { if (mine === turn) offersFailed.value = errorText(error); }
  finally { if (mine === turn) looking = false; }
}

/** While they are shown it looks again this often: nothing tells this device what changes on another one. */
const LOOK_MS = 20_000;
/** … and this often while a company is on its way that was tapped before this page opened. */
const ADDING_LOOK_MS = 5_000;

/** Keeps the rows fresh while they are `shown`: it looks at once, when a device comes or goes, and by the timer. */
export function useOffers(shown: boolean): void {
  const person = MY_ID_ON && shown && myIdHere() && myId.value?.is === 'in';
  useEffect(() => {
    if (!person) { if (shown) listed = new Set(); return undefined; }
    scanning.value = true;
    const finish = setTimeout(() => { scanning.value = false; }, 6_000);
    let look = 0;
    const read = async () => {
      const now = ++look;
      try {
        const [rows, news] = await Promise.all([askMyId('myId.companies'), askMyId('myId.loads')]);
        if (now !== look) return;
        const before = ownRows.peek();
        const through = before.filter((row) => row.load && !rows.some((offer) => offer.key === row.key));
        if (through.length) {
          const { companies } = await rpc.call('companies.list');
          if (now !== look) return;
          for (const { key, load } of through) {
            if (load && companies.some((entry) => entry.id === load.id && !entry.loading)) step(key, { at: 'in', id: load.id });
          }
        }
        if (rows.length) scanning.value = false;
        loadNews.value = news;
        takeOwn(rows);
        if (phone()) for (const row of rows) void follow(row);
      } catch { /* a transient error must not route a tap over a company instead */ }
    };
    void read();
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void read(); }, 2_000);
    return () => { ++look; clearInterval(timer); clearTimeout(finish); scanning.value = false; takeOwn(); loadNews.value = { loads: [], waiting: [] }; };
  }, [person]);
  const online = shown ? deviceList.items.value.filter((device) => device.status === 'online').map((device) => device.id).join() : '';
  useEffect(() => {
    if (!shown) return undefined;
    startOffers();
    return leaveOffers;
  }, [shown]);
  useEffect(() => { if (shown) void lookForOffers(); }, [shown, online]);
  const adding = shown && (legacyRows.value?.some((row) => row.adding !== undefined || !!row.load) ?? false);
  useEffect(() => {
    if (!shown) return undefined;
    const timer = setInterval(() => { if (document.visibilityState === 'visible') void lookForOffers(true); }, adding ? ADDING_LOOK_MS : LOOK_MS);
    return () => clearInterval(timer);
  }, [shown, adding]);
}

let wired = false;
/** The page opens: the app's messages are heard from now on, and what an earlier visit left behind goes – but not a failure nobody saw. */
export function startOffers(): void {
  inSight = true;
  const steps = offerSteps.peek();
  legacyRows.value = legacyRows.peek()?.filter((row) => steps.get(row.key)?.at !== 'in');
  offerSteps.value = new Map([...steps].filter(([key, { at }]) => at === 'busy' || (at === 'asking' && phone()) || missed.has(key)));
  if (!phone() || wired) return;
  wired = true;
  onNative('offers', (msg) => takeOffers(parseOffers(msg)));
  onNative('offerAdded', takeAdded);
}

/** The page closes: what it showed counts as seen. */
export function leaveOffers(): void {
  inSight = false;
  missed.clear();
}

/** The phone app adds one company of an older offer at a time: while it does, the other buttons wait. My ID's own go side by side. */
export const addingOne = (): boolean => phone() && [...offerSteps.value].some(([key, { at }]) => at === 'busy' && !listed.has(key));

/** What an Accept takes on a PC: the join of shell/LocalProfile.tsx with the code filled in, for the user who is here (own). A window of its own opens and asks a device of the company. */
async function askToJoin(code: string, row: OfferRow): Promise<void> {
  if (phone()) { // the app asks and shows the code itself; it says 'asking' then
    if (!sendNative({ t: 'offerAdd', key: row.key, join: row.name, ...(row.shifted ? { shifted: true } : {}) })) throw new Error(NOT_ADDED);
    return;
  }
  const known = knownUser((await rpc.call('companies.list', { facts: true })).companies);
  await rpc.call('profiles.createCompany', { start: 'join', code, own: true, ...(known ? { profileId: known.id } : { name: settings.peek()?.profile.name || undefined }) });
}

/** Whether "Add to this device" stands beside a company: not while its device is offline, an Accept is awaited or it is in. */
export const oldOffer = (row: OfferRow): boolean => !row.own && !row.load && !phone() && myIdHere() && myId.value?.is === 'in';

export const canAdd = (row: OfferRow, now: OfferStep | undefined): boolean =>
  (!row.own || (myIdHere() && myId.value?.is === 'in')) && !(now?.at === 'failed' && now.blocked) && now?.at !== 'elsewhere' &&
  (!row.load || (row.load.stage === 'asking' && !row.load.retryHint)) && !isAdding(row, now) && !row.off && now?.at !== 'asking' && now?.at !== 'in';

/** The app adds it through the PC it is linked to; 'offerAdded' says how that ended. */
function overLink({ key, shifted }: OfferRow): void {
  if (!sendNative({ t: 'offerAdd', key, ...(shifted ? { shifted: true } : {}) })) step(key, { at: 'failed', text: NOT_ADDED });
}

/** What My ID said of a tap. */
async function own(row: OfferRow, result: MyLoadResult): Promise<void> {
  const { key } = row;
  if ('ok' in result) {
    if (result.loading) ownRows.value = ownRows.peek().map((item) => item.key !== key ? item :
      { ...item, adding: undefined, load: { id: result.id, person: true, stage: 'filling' } });
    step(key, result.loading ? undefined : { at: 'in', id: result.id });
    return;
  }
  const accept = result.reason === 'accept' && !!result.code;
  if (accept) await askToJoin(result.code!, row);
  if (accept && phone()) return;
  const end = loadStep(row.name, result);
  // Nobody said no, it only did not work: the same tap goes on the other way. A refusal stays one.
  if (phone() && end.at === 'failed' && end.text === NOT_ADDED) overLink(row);
  else step(key, end);
}

/** A phone's load that this page did not begin, or whose answer it lost: the page was drawn anew, the app started again. */
async function follow(row: MyCompany): Promise<void> {
  const was = offerSteps.peek().get(row.key);
  if (row.adding === undefined || (was && was.at !== 'failed')) return;
  begin(row.key);
  try { await own({ ...row, own: true }, await awaitLoad(row.key)); }
  catch { step(row.key, was ?? { at: 'failed', text: NOT_ADDED }); }
}

/** "Add to this device". */
export async function addOffer(row: OfferRow): Promise<void> {
  const { key } = row;
  const now = offerSteps.peek().get(key);
  if (!canAdd(row, now) || addingOne()) return;
  begin(key);
  if (phone() && !row.own) { overLink(row); return; }
  if (row.own || oldOffer(row)) {
    try {
      if (!row.own) {
        // A legacy offer gives the key. Request the ordinary Accept, never a silent admission.
        await askToJoin(codeLink(await (row.shifted ? newCompanyIdOf(key) : companyIdOf(key)), key), row);
        step(key, { at: 'window', on: row.on });
      } else await own(row, await askMyId('myId.load', { key }));
    } catch (error) {
      if (errorText(error) === OTHER_USER) step(key, { at: 'failed', text: OTHER_USER, blocked: true });
      else if (phone()) overLink(row);
      else step(key, { at: 'failed', text: NOT_ADDED });
    }
    void lookForOffers();
    return;
  }
  try {
    const answer = await rpc.call('companies.addHere', { key });
    if ('ask' in answer) await askToJoin(answer.code, row);
    if ('ok' in answer && answer.loading) {
      legacyRows.value = legacyRows.peek()?.map((shown) => shown.key !== key ? shown : { ...shown, load: { id: answer.id, stage: 'filling' } });
      step(key, undefined);
    } else step(key, 'ask' in answer ? { at: 'window' } : { at: 'in', id: answer.id });
  } catch (error) { step(key, { at: 'failed', text: errorText(error) }); }
  void lookForOffers();
}

/** A refusal offers the ordinary join, not another silent tap. */
export async function askForOffer(row: OfferRow): Promise<void> {
  const got = offerSteps.peek().get(row.key);
  if (!row.own || !myIdHere() || got?.at !== 'failed' || !got.join) return;
  begin(row.key);
  try { await askToJoin(got.join, row); if (!phone()) step(row.key, { at: 'window' }); }
  catch { step(row.key, got); }
}

/** Only desktop offers have a local load. The other window may have finished it since it was shown. */
export async function stopOffer({ key, load }: OfferRow): Promise<void> {
  if (phone() || !load?.operation) return;
  try {
    const params = { id: load.id, key, operation: load.operation };
    if (load.person) await askMyId('myId.stopLoad', params);
    else await rpc.call('myId.stopLoad', params);
    step(key, undefined);
  } finally { void lookForOffers(); }
}

/** "Open" beside a company that is in now. */
export async function openAdded(id: string | null): Promise<void> {
  if (phone()) { if (id) switchCompany(id); }
  else await rpc.call('companies.open', { id });
}

/** The line in the strip of a company's tile. */
export function offerLine(row: OfferRow, now: OfferStep | undefined): string {
  if (row.own) {
    const line = ownLine(row, now, !!(now?.at === 'busy' && now.slow) || (row.adding ?? 0) >= SLOW_MS);
    if (line) return line;
  }
  if (oldOffer(row) && row.on && !row.off && !now) return `Update Autark on ${row.on} to add ${row.name} with one tap.`;
  if (row.load && now?.at !== 'in' && !(row.own && now?.at === 'window')) {
    if (row.load.stage === 'busy') return 'This company is busy. Please try again in a moment.';
    if (row.load.stage === 'asking' && !isAdding(row, now)) {
      if (row.load.retryHint) return row.load.retryHint;
      if (row.off) return row.on ? `Turn on ${row.on} and try again.` : 'Turn on your other device and try again';
      return now?.at === 'failed' ? now.text : 'Adding this company stopped. You can try again.';
    }
    if (row.off && row.on) return `Loading waits. Turn on ${holders(row, 'or')} and it goes on by itself.`;
    return row.on ? `${row.name} is coming from ${row.on}. You can go on working.` : `${row.name} is still loading. You can go on working.`;
  }
  if (isAdding(row, now)) {
    if (!(now?.at === 'busy' && now.slow) && (row.adding ?? 0) < SLOW_MS) return 'Adding it to this device…';
    return phone() ? 'Still adding it. It can take a few minutes.' : 'Still adding it. This device is busy, so it can take a few minutes.';
  }
  if (now?.at === 'asking') return `Type ${now.digits ?? 'the code this phone shows'} on one of your devices that is in ${row.name}.`;
  if (now?.at === 'window') return now.on ? acceptText(now.on) : 'Go on in the window that just opened. If you closed it, you can start again here.';
  if (now?.at === 'in') return 'Added to this device';
  if (row.off) return `Offline now. Turn on ${row.on} to add ${row.name}.`;
  if (now?.at === 'failed') return now.text;
  if (row.ask) return `This device was removed from ${row.name}. Adding it again shows a code: type it on a device that is in the company.`;
  return row.on ? `On ${holders(row)}` : row.again ? 'You deleted it from this device' : '';
}
