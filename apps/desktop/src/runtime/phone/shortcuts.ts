// phone.shortcuts: what a phone can open in one step – its apps, its settings pages (also those about one app), its apps' own long-press
// shortcuts and a few places – read from that phone, found by a few words. Each entry has an id; phone.open takes it and opens only what
// this list holds, so nothing a model makes up reaches Android as an intent.
// An entry that calls somebody at once is left out: a call is the person's to start, as with a tel: link. Android does not tell which
// shortcut does, so its words decide, and one doubtful entry less is the right side to err on.
// Owns: the entries, their ids and the search. Never: reads the phone (entries.ts and the drivers) or opens anything itself.

import { WorkforceError } from '../../shared/errors.ts';
import { defineTool } from '../tools/builtin/util.ts';
import { failure, json, type ToolDef } from '../tools/types.ts';
import { isCall, words } from './adb-shortcuts.ts';
import type { PhoneDriver, PhoneEntries, PhoneEntry, PhoneOpenTarget, PhoneStepOptions } from './driver.ts';
import { refused } from './entries.ts';
import { IPHONE_LIMITS } from './iphone-entries.ts';
import { NEEDS_SHORTCUTS_APP, SHORTCUTS_SINCE } from './old-app.ts';
import { SETTINGS_PAGES } from './settings-pages.ts';
import { phone, phoneStep } from './step.ts';

export const KINDS = ['app', 'settings', 'shortcut', 'place'] as const;
type Kind = typeof KINDS[number];
const SHOWN = 40;
/** Names in one line of the overview. */
const NAMED = 300;

export interface Shortcut { id: string; title: string; kind: Kind; package?: string; needs?: 'package'; acts?: true }
/** `from`: the app that offers a shortcut; its `package` is the one it opens. */
interface Item extends Shortcut { target: PhoneOpenTarget; from?: string; title_: string[]; more: string[]; far: string[]; page?: PhoneEntries['settings'][number] }

const PLACES: Array<{ place: Extract<PhoneEntry, { kind: 'place' }>['place']; title: string; more: string[] }> = [
  { place: 'home', title: 'Home screen', more: ['launcher', 'startbildschirm', 'startseite'] },
  { place: 'notifications', title: 'Notifications', more: ['shade', 'benachrichtigungen', 'mitteilungen'] },
  { place: 'quick_settings', title: 'Quick settings', more: ['tiles', 'toggles', 'schnelleinstellungen'] },
];
/** Said in a question, not part of a name. */
const FILLERS = new Set(['of', 'the', 'a', 'an', 'in', 'on', 'for', 'to', 'my', 'open', 'page', 'von', 'der', 'die', 'das', 'den', 'dem', 'im', 'fur', 'zu', 'mein', 'meine', 'offne', 'offnen']);
/** Parts of a package name that say nothing about the app. */
const EVERYWHERE = new Set(['com', 'org', 'net', 'de', 'at', 'io', 'co', 'eu', 'android', 'app', 'apps', 'mobile']);
/** A shortcut with one of these does something when it opens. */
const ACTS = new Set(['record', 'recording', 'capture', 'start', 'stop', 'play', 'pause', 'resume', 'toggle', 'send', 'turn', 'enable', 'disable', 'shuffle', 'aufnehmen', 'aufnahme', 'starten', 'stoppen', 'abspielen', 'wiedergabe', 'senden', 'einschalten', 'ausschalten']);

const ofPackage = (pkg: string): string[] => words(pkg).filter((word) => !EVERYWHERE.has(word));

/** The phone's list as entries; pages about one app are made in the search, one per app that fits. */
export function itemsOf(entries: PhoneEntries): Item[] {
  if (entries.iphone) return entries.iphone.map(({ id, kind, title, package: pkg, words: more }): Item => ({
    id, title, kind, package: pkg, target: { iphone: id }, title_: words(title), more: words(more ?? ''), far: kind === 'app' ? ofPackage(pkg) : [],
  }));
  const icons = new Map<string, number>();
  for (const app of entries.apps) icons.set(app.package, (icons.get(app.package) ?? 0) + 1);
  const way = (item: { way?: 'adb' }) => (item.way ? { way: item.way } : {});
  const names = new Map<string, string>();
  for (const app of entries.apps) if (app.label && !names.has(app.package)) names.set(app.package, app.label);
  const pages = new Map(SETTINGS_PAGES.map((page) => [page.action, page]));
  return [
    ...entries.apps.map((app): Item => ({
      id: `app:${app.package}/${app.activity}`, title: app.label ?? app.package, kind: 'app', package: app.package,
      // With one icon the app is its package: that opens it in every version, and a second screen knows then whether it has one window only.
      target: icons.get(app.package) === 1 ? { package: app.package } : { shortcut: { kind: 'app', package: app.package, activity: app.activity, ...way(app) } },
      title_: app.label ? words(app.label) : ofPackage(app.package), more: [], far: ofPackage(app.package),
    })),
    ...entries.settings.flatMap((page): Item[] => {
      const known = pages.get(page.action);
      return known ? [{
        id: `settings:${page.action}`, title: known.title, kind: 'settings', package: page.package, page,
        ...(page.app === 'needs' ? { needs: 'package' as const } : {}), ...(known.acts ? { acts: true as const } : {}),
        target: { shortcut: { kind: 'settings', action: page.action, page: page.package, ...way(page) } },
        title_: words(known.title), more: (known.words ?? []).flatMap(words), far: words(page.label ?? ''),
      }] : [];
    }),
    ...entries.shortcuts.flatMap((item): Item[] => {
      if (isCall(item.id) || isCall(item.label)) return [];
      const app = names.get(item.package);
      return [{
        id: `shortcut:${item.package}/${item.id}`, title: `${item.label} (${app ?? item.package})`, kind: 'shortcut', package: item.opens ?? item.package, from: item.package,
        ...([...words(item.id), ...words(item.label)].some((word) => ACTS.has(word)) ? { acts: true as const } : {}),
        target: { shortcut: { kind: 'shortcut', package: item.package, id: item.id, ...(item.intent ? { intent: item.intent } : {}), ...way(item) } },
        title_: words(item.label), more: app ? words(app) : ofPackage(item.package), far: words(item.id),
      }];
    }),
    ...PLACES.map((place): Item => ({ id: `place:${place.place}`, title: place.title, kind: 'place', target: { shortcut: { kind: 'place', place: place.place } }, title_: words(place.title), more: place.more, far: [] })),
  ];
}

/** The page `item` about one app. */
const about = (item: Item, app: Item): Item => {
  const { needs: _, ...page } = item;
  return { ...page, id: `${item.id}?package=${app.package}`, title: `${item.title}: ${app.title}`, target: { shortcut: { ...(item.target.shortcut as Extract<PhoneEntry, { kind: 'settings' }>), package: app.package! } } };
};

/** How well one asked word fits: 0 to 3. */
function fits(word: string, list: string[]): number {
  let best = 0;
  for (const have of [...list, list.join('')]) { // "wifi" is "Wi-Fi" too
    if (have === word) return 3;
    if (word.length > 1 && have.startsWith(word)) best = Math.max(best, 2);
    else if (have.length > 3 && word.length - have.length <= 2 && word.startsWith(have)) best = Math.max(best, 2); // a plural
    else if (word.length > 2 && have.includes(word)) best = Math.max(best, 1);
  }
  return best;
}
const score = (word: string, item: Item): number => Math.max(fits(word, item.title_), fits(word, item.more) * 0.9, fits(word, item.far) * 0.6);

/** The entries for `find`, best first: those every word fits (`whole`), else those one of them does. */
function matches(items: Item[], find: string, kind?: Kind): { items: Item[]; whole: boolean } {
  const all = words(find);
  const named = all.filter((word) => !FILLERS.has(word));
  const asked = named.length ? named : all;
  if (!asked.length) return { items: [], whole: false };
  const hits: Array<{ item: Item; score: number; whole: boolean }> = [];
  const add = (item: Item, scores: number[], less = 0) => {
    const sum = scores.reduce((total, one) => total + one, 0) - less;
    if (scores.some(Boolean) && (!kind || item.kind === kind)) hits.push({ item, score: sum, whole: scores.every(Boolean) });
  };
  for (const item of items) add(item, asked.map((word) => score(word, item)));
  const pages = items.filter((item) => item.page?.app);
  const seen = new Set<string>();
  for (const app of items) {
    if (app.kind !== 'app' || seen.has(app.package!)) continue;
    const own = asked.map((word) => score(word, app));
    if (!own.some(Boolean)) continue;
    seen.add(app.package!);
    for (const page of pages) {
      const its = asked.map((word) => score(word, page));
      // Only the app was named: its pages come after the app and its own shortcuts.
      const alone = !its.some(Boolean);
      if (alone && page.page!.app !== 'needs') continue;
      const both = asked.map((_, at) => Math.max(own[at], its[at]));
      if (both.every(Boolean)) add(about(page, app), both, alone ? 2 : 0);
    }
  }
  const whole = hits.some((hit) => hit.whole);
  return { whole, items: hits.filter((hit) => hit.whole === whole)
    .sort((a, b) => b.score - a.score || KINDS.indexOf(a.item.kind) - KINDS.indexOf(b.item.kind) || a.item.title.length - b.item.title.length || a.item.title.localeCompare(b.item.title))
    .map((hit) => hit.item) };
}
export const search = (items: Item[], find: string, kind?: Kind): Item[] => matches(items, find, kind).items;

/** The entry of an id; undefined: this phone does not list it. */
export function byId(items: Item[], id: string): Item | undefined {
  const [, page, pkg] = /^(settings:[^?]+)\?package=(.+)$/.exec(id) ?? [];
  if (page === undefined) return items.find((item) => item.id === id);
  const item = items.find((one) => one.id === page && one.page?.app);
  const app = items.find((one) => one.kind === 'app' && one.package === pkg);
  return item && app ? about(item, app) : undefined;
}

const list = (names: string[]): string => `${[...new Set(names)].slice(0, NAMED).join(', ')}${new Set(names).size > NAMED ? ' …' : ''}`;

/** Without words to find: how much there is, and the names in one line. */
function overview(items: Item[], kind?: Kind): Record<string, unknown> {
  const of = (one: Kind) => items.filter((item) => item.kind === one);
  const show: Kind = kind ?? 'app';
  const names = show === 'shortcut'
    // Their own titles may name chats and people: which apps have some is enough here.
    ? { shortcutsIn: list(of('shortcut').map((item) => items.find((app) => app.kind === 'app' && app.package === item.from)?.title ?? item.from!)) }
    : { [show === 'app' ? 'apps' : show === 'settings' ? 'pages' : 'places']: list(of(show).map((item) => item.title)) };
  return { counts: Object.fromEntries(KINDS.map((one) => [one, of(one).length])), ...names, note: 'find gives the ids, e.g. "bluetooth" or "battery whatsapp".' };
}

const shown = ({ id, title, kind, package: pkg, needs, acts }: Item): Shortcut => ({ id, title, kind, ...(pkg ? { package: pkg } : {}), ...(needs ? { needs } : {}), ...(acts ? { acts } : {}) });

export interface PhoneShortcuts {
  tool: ToolDef;
  /** What an id opens on this phone now. An id it does not list is refused. */
  of(id: string, serial: string | undefined, step: PhoneStepOptions): Promise<Shortcut & { target: PhoneOpenTarget; serial?: string }>;
}

export function phoneShortcuts(adb: Pick<PhoneDriver, 'entries'>, now: () => number = Date.now): PhoneShortcuts {
  // A cached copy shares its apps array with exactly that reading. Keep only the last partial search on it, never a start target.
  const interruptedLists = new WeakSet<PhoneEntries['apps']>();
  const partial = new WeakMap<PhoneEntries['apps'], { query: string; at: number; answer: Record<string, unknown> }>();
  const read = async (serial: string | undefined, step: PhoneStepOptions, fresh = false) => {
    step.signal?.throwIfAborted();
    const entries = await adb.entries?.(serial, step, fresh);
    step.signal?.throwIfAborted();
    if (!entries) throw new WorkforceError('unavailable', NEEDS_SHORTCUTS_APP);
    return { ...entries, serial: entries.serial ?? serial, items: itemsOf(entries) };
  };
  return {
    async of(id, serial, step) {
      let list = await read(serial, step);
      let found = byId(list.items, id);
      if (list.cached && (!found || interruptedLists.has(list.apps))) {
        list = await read(list.serial, step, true);
        found = byId(list.items, id);
      }
      const { cut } = list;
      if (!found && cut) throw new WorkforceError('unavailable', 'The phone did not answer everything, and this entry is not in what it named; nothing was opened. Try once more after a pause. If the list is still incomplete, use the menus instead.');
      if (!found) throw new WorkforceError('not_found', 'This phone lists no such entry; nothing was opened. phone.shortcuts with find gives the ids it has.');
      if (found.needs) throw new WorkforceError('bad_request', `This page is about one app; nothing was opened. phone.shortcuts finds it with the app's name, or its id goes with ?package=<the app's package>.`);
      return { ...found, serial: list.serial };
    },
    tool: defineTool<{ find?: string; kind?: Kind; serial?: string }>({
      name: 'phone.shortcuts',
      description: 'Finds what this phone opens in one step: its apps, its settings pages (also those about one app, e.g. the battery of WhatsApp), its apps\' own shortcuts, the home screen, notifications and quick settings. phone.open goes there with the id as shortcut, so I tap through no menus. Without find it gives the counts and the apps. acts: opening it does something at once, e.g. starts a recording.',
      inputSchema: {
        type: 'object',
        properties: {
          find: { type: 'string', maxLength: 200, description: 'A few words, e.g. "bluetooth" or "notifications whatsapp".' },
          kind: { type: 'string', enum: [...KINDS] },
        },
        additionalProperties: false,
      },
      category: 'device', remote: true, onPhone: true,
      wire: (args) => ({ name: 'phone.shortcuts', args: { ...args }, since: SHORTCUTS_SINCE }),
      needs: { gate: 'phone', job: 'look' }, waitsOn: 'phone',
      describe: (args, ctx) => phone(args.find ? `Look for "${args.find.slice(0, 80)}" among what the phone can open` : 'List what the phone can open', ctx, true),
      async run(args, ctx) {
        if (args.kind !== undefined && !KINDS.includes(args.kind)) return failure(`kind is one of ${KINDS.join(', ')}.`);
        const find = args.find?.trim();
        const step = phoneStep(ctx);
        let list = await read(args.serial, step);
        let found = matches(list.items, find ?? '', args.kind);
        let earlier = false;
        // An app installed a moment ago may fit all the words where the others fit only some.
        const query = JSON.stringify([list.serial, args.kind, find]);
        if (find && list.cached && !found.whole) {
          const last = partial.get(list.apps);
          if (last?.query === query && now() - last.at < 15_000) return json(last.answer);
          const fresh = await read(list.serial, step, true).catch((error: unknown) => {
            const interrupted = error instanceof WorkforceError && (error.code === 'unavailable' || error.code === 'timeout');
            if (!interrupted || refused(error) || !found.items.length || list.iphone || step.signal?.aborted) throw error;
            // Earlier hits remain useful for display. Before opening one, ask the phone again.
            interruptedLists.add(list.apps);
            earlier = true;
            return { ...list, cut: true as const };
          });
          const next = earlier ? found : matches(fresh.items, find, args.kind);
          // When the refresh lost a side, keep its earlier hits for display only. A complete answer supersedes them.
          if (!earlier && fresh.cut && !next.whole && !list.iphone && list.serial === fresh.serial) {
            const current = new Set(fresh.items.map((item) => item.id));
            const missed = found.items.filter((item) => !current.has(item.id));
            earlier = missed.length > 0;
            next.items.push(...missed);
          }
          list = fresh;
          found = next;
        }
        const { items, cut, iphone } = list;
        const hits = found.items;
        const why = earlier ? 'The phone did not answer everything: matches from its earlier list may no longer open.' : 'The phone did not answer everything: some entries may be missing.';
        const cutLine = { ...(cut ? { cut: why } : {}), ...(iphone && !hits.length ? { iphone: IPHONE_LIMITS } : {}) };
        if (!find) return json({ ...overview(items, args.kind), ...cutLine });
        const answer = {
          entries: hits.slice(0, SHOWN).map(shown), ...(hits.length > SHOWN ? { more: hits.length - SHOWN } : {}), ...cutLine,
          ...(hits.length ? {} : { note: cut ? 'Nothing the phone named fits. Try once more after a pause. If the list is still incomplete, use the menus instead.' : 'Nothing on this phone fits. Fewer or other words may; without find I see its apps.' }),
        };
        if (!iphone && hits.length && !found.whole) partial.set(list.apps, { query, at: now(), answer });
        return json(answer);
      },
    }),
  };
}
