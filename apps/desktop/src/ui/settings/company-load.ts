// The menu's own-device notices and the words for a press. Names are for display,
// never for choosing who to ask. No grant or device secret reaches this view.
// Owns: what the window says about a load, before, during and after it. Never: decides who gets in.
import { signal } from '@preact/signals';
import type { MyId, MyLoad, MyLoadResult, MyLoads } from '../../shared/model/my-id.ts';
import { askMyId } from '../shell/my-id/door.ts';
import type { OfferRow, OfferStep } from './company-offers.ts';

export const NOT_ADDED = 'This company could not be added now. Try again in a moment.';
export const OTHER_USER = 'This company is already on this PC, with another user. One PC holds each company once for now. You can use it on another device.';
export const loadNews = signal<MyLoads>({ loads: [], waiting: [] });

/** "Office PC", "Office PC and Kitchen PC", "Office PC, Kitchen PC and S23"; 'or' where one of them is enough. */
export function holders({ on, also = [] }: Pick<OfferRow, 'on' | 'also'>, word: 'and' | 'or' = 'and'): string {
  const names = [on, ...also];
  return names.length < 2 ? on ?? '' : names.slice(0, -1).join(', ') + ' ' + word + ' ' + names.at(-1);
}

export const loadedText = (one: MyLoad): string => {
  const who = one.agent ? '. ' + one.agent + ' pressed it.' : '';
  if (one.unconfirmed) return one.name + ' was given ' + one.company + ' and has not confirmed it yet' + (who || '.');
  return one.name + ' loaded ' + one.company + who;
};
export const missedText = (one: MyLoad): string[] => one.silent.map((name) =>
  name + ' was off, so ' + one.on + ' could not ask it.');
export const olderText = (name: string): string => name + ' has an older Autark. Update it to see its companies here.';
export const warningText = (by: string, name: string): string => by + ' says that ' + name + ' was removed. Is ' + name + ' yours?';

/** Another window cannot answer on behalf of the speaker. */
export async function mine(state: MyId, key: string, by: string): Promise<void> {
  if (state.elsewhere || !state.devices.some((device) => device.key === key)) return;
  const result = await askMyId('myId.mine', { key, by });
  if (!result.ok) throw new Error('This question has changed. Look again.');
  loadNews.value = await askMyId('myId.loads');
}

/** The window that opened shows a code; the other device takes it typed (connect-incoming.tsx) and shows none itself. */
export const acceptText = (on: string): string => 'The window that just opened shows a code. Type it on ' + on + ', in Settings › Devices, and press Accept.';

type No = Exclude<MyLoadResult, { ok: true }>;
export function loadStep(name: string, no: No): OfferStep {
  if (no.reason === 'window') return { at: 'elsewhere', company: no.company };
  const { on, code } = no;
  const join = (text: string): OfferStep => ({ at: 'failed', text, blocked: true, ...(code ? { join: code } : {}) });
  switch (no.reason) {
    case 'removed': {
      const when = no.at === undefined ? '' : ' on ' + new Date(no.at).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
      return join('Removed' + when + '. Somebody in ' + name + ' has to let it in again.');
    }
    case 'below': {
      const above = no.above || 'Another device';
      return join(above + ' let this device in and was removed from ' + name + '. Press Remove for ' + above + ' on ' + on + ', or ask to join.');
    }
    case 'claim': return { at: 'failed', text: on + ' has a question about this device. Press "It is mine" there.', blocked: true };
    case 'rights': return join(on + ' may not add devices to ' + name + '.');
    case 'gone': return { at: 'failed', text: on + ' does not have ' + name + ' any more.' };
    case 'accept': if (code) return { at: 'window', on };
  }
  return { at: 'failed', text: NOT_ADDED };
}

export function ownLine(row: OfferRow, now: OfferStep | undefined, slow: boolean): string | undefined {
  const { name, on, off, load } = row;
  if (now?.at === 'in') return name + ' is on this device now.';
  if (now?.at === 'elsewhere') return 'Another window of Autark on this PC holds your My ID. Open it there.';
  if (now?.at === 'window' && now.on) return acceptText(now.on);
  if (now?.at === 'failed') return now.text;
  if (now?.at === 'asking') return; // a phone: its code waits to be typed
  if (load?.full) return 'There is not enough room on this device. Free 2 GB and it goes on by itself.';
  if (load?.stage === 'filling' || load?.stage === 'busy') return;
  if (now?.at === 'busy' || row.adding !== undefined) {
    if (!slow || !on) return 'Adding it to this device…';
    return `Still adding it. ${on} is opening ${name}. This can take a few minutes.`;
  }
  if (off && on) return row.also?.length ? holders(row) + ' are offline. Turn on one of them to add ' + name + '.'
    : on + ' is offline. Turn it on to add ' + name + '.';
  if (row.again) return 'You deleted it from this device';
  return;
}
