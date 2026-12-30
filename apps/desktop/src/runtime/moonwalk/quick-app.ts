// Another app as the next step of a phone job: "Settings, battery", said while a chat is open. Two kinds of yes-or-no questions go along with
// the ones about the screen (quick.ts), only for apps the order names, so the list of what is installed never goes to a model.
// Asked about 79 orders on pretend screens, with the phone in German and in English (30.12.2026): 43 of 56 opened the right app, none of the
// other 102 opened one.
// Owns: which apps are asked about, the questions, and what their answers count as. Never: sends anything or opens an app.

import { namedApps } from './app-said.ts';
import type { QuickSaid } from './quick.ts';
import type { MoonNow } from './types.ts';

/** From here on an app opens, and from there on something on this screen comes first: "copy the address and look it up in Maps". */
const SURE = 0.8;
const BEFORE = 0.5;

/** The apps every phone has, as its icons call them in German and in English: "Einstellungen, Akku" on a phone set to English. */
const SAME = [['settings', 'einstellungen'], ['clock', 'uhr'], ['calendar', 'kalender'], ['camera', 'kamera'], ['gallery', 'galerie'], ['phone', 'telefon'],
  ['messages', 'nachrichten'], ['contacts', 'kontakte'], ['calculator', 'rechner'], ['weather', 'wetter'], ['files', 'dateien']];

const plain = (text: string): string => ` ${text.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;

/**
 * The apps the order names that could be opened now. Not the one in front, and none whose name stands on this screen: there the press on
 * it is the question, an icon as well as a row in the list of apps. One is opened for an order; what follows is the worker's to judge.
 */
export function openable({ job, look, page, did, last }: Pick<MoonNow, 'job' | 'look' | 'page' | 'did' | 'last'>, apps: readonly string[]): string[] {
  if (!page.apps || page.pc || did.slice(last?.did ?? 0).some((one) => one.startsWith('went to "'))) return [];
  const here = [look.head, ...page.order.map((n) => page.names[n] ?? '')].map(plain);
  const words = last?.words ?? job;
  const other = SAME.filter((names) => names.some((name) => plain(words).includes(plain(name)))).flat();
  return namedApps(apps, [...other, words].join(' '), 1).filter((app) => !here.some((text) => text.includes(plain(app))));
}

export const appQuestions = (apps: readonly string[]): Record<string, unknown>[] => (apps.length ? [
  { type: 'predicate', name: 'before', instructions: 'The JOB has a part that is done on this screen before any other app is opened: something here is copied, looked up, answered, written or sent first.' },
  ...apps.map((app, i) => ({ type: 'predicate', name: `app_${i}`, instructions: `The person asks to open the app ${app} now, or for something that is done inside of ${app}, and nothing else comes before it.` })),
] : []);

/** The app its answers are sure of; two at once are none. `answers`: those to `appQuestions`, in their order. */
export function appSure(answers: readonly unknown[], apps: readonly string[]): QuickSaid | null {
  const [before, ...each] = answers.map((one) => (one as { probability?: unknown } | null)?.probability);
  if (!apps.length || each.length !== apps.length || typeof before !== 'number' || !(before < BEFORE)) return null;
  const sure = apps.map((app, i) => ({ app, sure: each[i] })).filter((one): one is { app: string; sure: number } => typeof one.sure === 'number' && one.sure >= SURE && one.sure <= 1);
  return sure.length === 1 ? sure[0]! : null;
}
