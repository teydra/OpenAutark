// Settings › Plugins, the words of the store: days, what an entry is made of, its counts, what a new version brings, why one
// was taken out, and what is said when the store does not answer. What a plugin can access is not worded here but in
// shared/model/plugin-access.ts, the same for every reader.
// Owns: these sentences, and the call that turns the store's refusals into them. Never: says that anybody looked a plugin
// through – nobody does –, or draws (PluginStore.tsx, PluginFromStore.tsx, store-question.tsx).

import type { PluginStoreInfo, StoreLook, StorePlugin } from '../../shared/api/methods-plugin-store.ts';
import { locale } from '../lib/format.ts';
import { bridge, os } from '../lib/platform.ts';
import { connectionFailure, RpcError } from '../lib/rpc-error.ts';
import { thePc } from './place.ts';

type Grew = NonNullable<StoreLook['update']>['grew'];
type Out = NonNullable<PluginStoreInfo['out']>;

export const STORE_HINT = 'Plugins other people made. A program lets them in by fixed rules, and no person reads their code. What you install goes onto the PC this company runs on. Each install and each star rating is added to a public list, without your name: the plugin, the time and a key that is the same for everything this Autark adds there.';
/** Of that, what a yes has to rest on: said again in the question, since in a search the explanation stands under what was found. */
export const NOT_READ = 'A program let it into the store by fixed rules. No person read its code.';
/** An update is not added (runtime/plugins/store/service.ts). `elsewhere`: it goes to other PCs too, and each adds with its own key. */
export const listedText = (elsewhere: boolean): string => `Each new install is added to a public list, without your name: the plugin, the time and a key${elsewhere ? '. Each PC has its own key, the same for everything its Autark adds there.' : ' that is the same for everything this Autark adds there.'}`;
export const FROM_STORE_HINT = 'If a plugin is taken out of the store, Autark switches it off here. Autark looks for this once a day while it runs. It cannot undo what a plugin did before.';
export const ENDED = 'No longer in the store. It keeps working here and gets no updates.';
/** The version moved between the two steps. */
export const MOVED = 'A new version came out in the meantime, so nothing was installed. Here is the new one.';
const LIMITED = 'GitHub is limiting downloads from this network. Try again in an hour.';
const UNREACHED = `The store can't be reached. Check that ${thePc} is online, then try again.`;
/** GitHub did answer, so this PC is online. */
const GITHUB = "GitHub has a problem just now, so the store can't be read. Try again in a few minutes.";

/** The PC's own window always has a bin; a phone or a browser may be on a runtime without one (runtime/plugins/copy.ts). */
export const BIN = !bridge ? 'the Recycle Bin, or to plugins/.removed on a computer without one' : os === 'windows' ? 'the Recycle Bin' : 'the Trash';

const DAY = 86_400_000;
const dayFormat = new Intl.DateTimeFormat(locale, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' });

/** "5 Jan 2027" for the store's 2027-01-05, the same day in every time zone. */
export function storeDay(day: string): string {
  const at = Date.parse(day);
  return Number.isNaN(at) ? day : dayFormat.format(at);
}

const many = (count: number, one: string, more: string): string => `${count.toLocaleString('en-US')} ${count === 1 ? one : more}`;

/** What an entry is made of, as far as it matters before a click; the whole of it is in the question. */
export function madeOf(plugin: Pick<StorePlugin, 'dashboard' | 'program' | 'internet'>): string {
  const online = plugin.internet ? ' that uses the internet' : '';
  if (plugin.program) return `Has a program that can do everything on ${thePc} that you can${plugin.dashboard ? `, and a dashboard${online}` : ''}`;
  return plugin.dashboard ? `Has a dashboard${online}` : '';
}

/** "12 installs, 4.3 of 5 stars from 3 people, not checked": keys anybody can make stand behind them, so the last words stay. */
export function counts(plugin: Pick<StorePlugin, 'installs' | 'stars' | 'votes'>): string {
  const said = [
    ...(plugin.installs ? [many(plugin.installs, 'install', 'installs')] : []),
    ...(plugin.stars !== undefined && plugin.votes ? [`${plugin.stars.toLocaleString('en-US')} of 5 stars from ${many(plugin.votes, 'person', 'people')}`] : []),
  ];
  return said.length ? [...said, 'not checked'].join(', ') : '';
}

/** Under the search field: how much there is, or that there is nothing. */
export function foundText(text: string, total: number, here: number): string {
  if (!total) return text ? 'Nothing found. Try other words.' : 'The store is still empty.';
  if (text) return total > here ? `The best ${here} of ${total.toLocaleString('en-US')} found` : `${total.toLocaleString('en-US')} found`;
  return total > here ? `The ${here} newest of ${total.toLocaleString('en-US')}` : `${many(total, 'plugin', 'plugins')}, newest first`;
}

/** Said when the list is more than three days old, else empty. */
export function oldList(at: string, now = Date.now()): string {
  return now - Date.parse(at) >= 4 * DAY ? `This list is from ${storeDay(at)}, so newer plugins may be missing.` : '';
}

const NEW_PART: Record<Grew[number], string> = { program: 'a program of its own', dashboard: 'a dashboard', internet: 'internet for its dashboard' };

/** What a new version has and the installed one had not. */
export const grewText = (grew: Grew): string => `New in this version: ${grew.map((part) => NEW_PART[part]).join(', ')}.`;

/** Files of the store that were changed here go with the old folder. */
export const changedText = (count: number): string => (count === 1
  ? `1 of its files was changed here. It goes to ${BIN}, with the old folder. Files added here stay.`
  : `${count} of its files were changed here. They go to ${BIN}, with the old folder. Files added here stay.`);

/** Said of an update of a plugin that had a program before; of a new program its own sentence says it already. */
export const NEW_CODE = `A new version is new code. It can do everything on ${thePc} that your own programs can.`;

const REASON: Record<Out, string> = { harmful: ' because it does harm', broken: ' because it does not work', name: ' because of its name', other: '' };

export const outReason = (out: Out): string => `Taken out of the store${REASON[out] ?? ''}.`;

/** A call to the store; what it refuses for a reason outside Autark is said so that the person can do something about it. */
export async function asked<T>(call: Promise<T>): Promise<T> {
  try {
    return await call;
  } catch (error) {
    if (!(error instanceof RpcError) || connectionFailure(error)) throw error; // this window's own connection: said as it is
    if (error.code === 'rate_limited') throw new Error(LIMITED);
    if (typeof error.data.details?.answered === 'number') throw new Error(GITHUB);
    if (error.code === 'unavailable' || error.code === 'timeout') throw new Error(UNREACHED);
    throw error;
  }
}
