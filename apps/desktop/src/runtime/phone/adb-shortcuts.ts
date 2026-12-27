// What shortcuts.ts needs from a phone reached over ADB: which apps, settings pages and app shortcuts it has, read with Android's own
// commands, and the one command that starts an entry of that list – in front of the person or on a second screen.
// adb's user may start more than an app may, so an entry is only what any app could start: a settings page that is exported and asks for
// no permission (or one the catalogue names as `shell`), a shortcut only inside the app that made it and only when its target is open to
// others too (Android refuses adb the rest). A shortcut's data and extras are not printed whole, so one that has some is left out here (the
// Autark app reads those an app declares). App names are not told over ADB.
// Owns: those commands and what their answers say. Never: runs adb (adb.ts), or starts what the list did not hold.

import { WorkforceError } from '../../shared/errors.ts';
import { shQuote } from './adb-args.ts';
import type { PhoneEntries, PhoneEntry } from './driver.ts';
import { SETTINGS_PAGES } from './settings-pages.ts';

export const PACKAGE = /^[A-Za-z]\w*(\.[A-Za-z]\w*)+$/;
const COMPONENT = /^\s*([\w.]+)\/([\w.$]+)\s*$/;
const LAUNCHER = 'cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.LAUNCHER';
/** NEW_TASK, MULTIPLE_TASK, EXCLUDE_FROM_RECENTS: a task of its own, so none of the person's windows is pulled over (PhoneDisplay.java). */
const OWN_TASK = '0x18800000';
/** NEW_TASK, CLEAR_TASK: the page itself, not where somebody left the settings last. */
const FRESH_TASK = '0x10008000';
/** From Android 15 on a home screen comes up on the second screen it is started for. */
const HOME_SDK = 35;
/** Its place in front of a start command says which question an answer belongs to. */
const MARK = '@ ';

/** What the phone says about the activities that fit; `about` names the question. */
const query = (about: string, args: string): string => `echo ${shQuote(`${MARK}${about}`)}; cmd package query-activities ${args} | grep -E '^ *(ActivityInfo:|ApplicationInfo:|name=|packageName=|enabled=|permission=|No activities found)'`;
/** One settings action as the phone resolves it; `data`: with an app's package as its data. */
const ask = (action: string, data?: string): string => query(`${action}${data ? ' data' : ''}`, `-a ${shQuote(action)} -c android.intent.category.DEFAULT${data ? ` -d ${shQuote(`package:${data}`)}` : ''}`);

/** Each question is a command of its own, some hundred in all: this many shells share them. */
const SHELLS = 8;
const shared = (questions: string[]): string[] => {
  const each = Math.ceil(questions.length / SHELLS);
  return Array.from({ length: each && Math.ceil(questions.length / each) }, (_, shell) => [...questions.slice(shell * each, (shell + 1) * each), 'true'].join('\n'));
};

/** What one app says about its shortcuts: only the lines parseShortcuts and `answered` read, also the last one of a text of several lines. */
const dump = (pkg: string): string => `echo "${MARK}${pkg}"; cmd shortcut get-shortcuts ${pkg} 2>/dev/null | grep -E '^ *(ShortcutInfo \\{|shortLabel=|longLabel=|disabledMessage=|intents=|Success|Unknown command)|, resId=-?[0-9]+\\['`;

/** The questions behind the list. The commands of one array are asked side by side, and their answers joined in its order. */
export const LIST = {
  apps: `${LAUNCHER}; true`,
  settings: (): string[] => shared(SETTINGS_PAGES.flatMap(({ action, needs, takes }) => (needs || takes ? [ask(action, 'android'), ask(action)] : [ask(action)]))),
  shortcuts: (apps: PhoneEntries['apps']): string[] => shared([...new Set(apps.map((app) => app.package))].map(dump)),
  /** Where the shortcuts lead: is it open to others? */
  targets: (shortcuts: Array<Pick<Shortcut, 'target'>>): string[] => shared([...new Set(shortcuts.map((item) => item.target))].map((target) => query(target, `-n ${shQuote(target)}`))),
};

/** A line Android prints for every question it answers, also when it has nothing; before Android 11 it has no command for the shortcuts. */
const ANSWER = /^ *(ActivityInfo:|No activities found|Success|Unknown command)/;
/** Whether each question of these commands got its answer. One that failed leaves its MARK alone, and that is not the same as nothing there. */
export function answered(commands: string[], said: string): boolean {
  const asked = new Set(commands.join('\n').split('\n').flatMap((line) => /^echo (["'])(@ .+?)\1;/.exec(line)?.[2] ?? []));
  const waiting = new Set(asked);
  let at = '';
  for (const raw of said.split(/\r?\n/)) {
    if (asked.has(raw.trimEnd())) at = raw.trimEnd();
    else if (ANSWER.test(raw)) waiting.delete(at);
  }
  return !waiting.size;
}

export function parseApps(out: string): PhoneEntries['apps'] {
  const seen = new Map<string, PhoneEntries['apps'][number]>();
  for (const line of out.split(/\r?\n/)) {
    const [, pkg, activity] = COMPONENT.exec(line) ?? [];
    if (pkg && PACKAGE.test(pkg)) seen.set(`${pkg}/${full(pkg, activity)}`, { package: pkg, activity: full(pkg, activity) });
  }
  return [...seen.values()];
}

interface Page { action: string; data: boolean; package: string; activity: string }

/** The pages that ask for a permission adb's user has, and only show something. */
const GUARDED: ReadonlySet<string> = new Set(SETTINGS_PAGES.filter((page) => page.shell).map((page) => page.action));

/** The activity each action opens: the settings' own where several answer; none that asks for a permission, except for `guarded` actions. */
export function parsePages(out: string, guarded = GUARDED): Page[] {
  const pages = new Map<string, Page>();
  let at: { action: string; data: boolean } | undefined;
  let found: { name?: string; package?: string; open?: boolean; closed?: boolean } | undefined;
  const take = () => {
    const page = found?.name && found.package && found.open && at && (!found.closed || guarded.has(at.action)) ? { ...at, package: found.package, activity: found.name } : undefined;
    found = undefined;
    if (!page) return;
    const key = `${page.action} ${page.data}`;
    if (!pages.has(key) || (page.package === 'com.android.settings' && pages.get(key)!.package !== page.package)) pages.set(key, page);
  };
  for (const raw of out.split(/\r?\n/)) {
    const line = raw.trim();
    if (raw.startsWith(MARK)) {
      take();
      const [action, data] = raw.slice(MARK.length).trim().split(' ');
      at = { action, data: data === 'data' };
    } else if (line === 'ActivityInfo:') { take(); found = {}; }
    else if (line === 'ApplicationInfo:') take(); // the same words follow there about the whole app
    else if (found && line.startsWith('name=')) found.name = line.slice(5);
    else if (found && line.startsWith('packageName=')) found.package = line.slice(12);
    else if (found && /\bexported=true\b/.test(line)) found.open = true;
    else if (found && /^permission=(?!null$)/.test(line)) found.closed = true;
  }
  take();
  return [...pages.values()];
}

export function parseSettings(out: string): PhoneEntries['settings'] {
  const pages = parsePages(out);
  return SETTINGS_PAGES.flatMap(({ action, needs, takes }) => {
    const page = pages.find((item) => item.action === action && item.data) ?? pages.find((item) => item.action === action);
    return page ? [{ action, package: page.package, activity: page.activity, ...(needs ? { app: 'needs' as const } : takes && page.data ? { app: 'takes' as const } : {}) }] : [];
  });
}

/** `target`: the activity it opens; `start`: the words that start it. */
export interface Shortcut { package: string; id: string; label: string; target: string; start: string[] }

/** How Android ends each text of a shortcut: with the number and the name it has in the app. */
const TEXT_END = /, resId=-?\d+\[[^\]]*\]$/;

/** Enabled shortcuts whose last intent – the one that shows – stands in the answer whole. An app's text may have several lines; only its first is
 *  read, as the label, and the next entry begins after its end. */
export function parseShortcuts(out: string, incomplete?: () => void): Shortcut[] {
  const found: Shortcut[] = [];
  let pkg = '';
  let now: { id: string; off: boolean; label?: string } | undefined;
  let text = false;
  for (const raw of out.split(/\r?\n/)) {
    const app = raw.startsWith(MARK) ? raw.slice(MARK.length).trim() : '';
    if (PACKAGE.test(app)) { pkg = app; now = undefined; text = false; continue; }
    const line = raw.trim();
    if (text) { text = !TEXT_END.test(line); continue; }
    if (line.startsWith('ShortcutInfo {')) {
      const [, id, flags] = /^ShortcutInfo \{id=(.*), flags=0x[0-9a-f]+ \[(.*?)\]/s.exec(line) ?? [];
      now = id === undefined ? undefined : { id, off: /Dis/.test(flags) }; // Android writes the flags in one word: DisMan
      if (!now) { // an id of several lines: where it ends does not show, so the rest of this app is left out
        incomplete?.();
        pkg = '';
      }
      continue;
    }
    const [, name, words] = /^(shortLabel|longLabel|disabledMessage)=(.*)$/s.exec(line) ?? [];
    if (name !== undefined) {
      text = !TEXT_END.test(line);
      const label = words.replace(TEXT_END, '');
      if (now && name !== 'disabledMessage' && label && label !== 'null') now.label = label; // the long one comes second and says more
      continue;
    }
    if (!now || !line.startsWith('intents=')) continue;
    const start = startOfDump(line, pkg);
    if (start && !now.off) found.push({ package: pkg, id: now.id, label: now.label ?? now.id, ...start });
    now = undefined;
  }
  return found;
}

/** The last intent; undefined: it has data, an identifier or extras, calls, or leaves its app. */
function startOfDump(line: string, pkg: string): Pick<Shortcut, 'target' | 'start'> | undefined {
  const [, words] = /Intent \{ ([^{}]*) \}\/null\]$/.exec(line) ?? [];
  if (words === undefined || !PACKAGE.test(pkg) || /(^| )(dat|id)=|\(has /.test(words)) return undefined;
  const word = (name: string) => new RegExp(`(?:^| )${name}=(\\S+)`).exec(words)?.[1];
  const [, owner, activity] = COMPONENT.exec(word('cmp') ?? '') ?? [];
  const action = word('act');
  if (owner !== pkg || isCall(action ?? '') || isCall(lastOf(activity))) return undefined;
  const categories = /(?:^| )cat=\[([^\]]*)\]/.exec(words)?.[1].split(',').filter(Boolean) ?? [];
  const type = word('typ');
  const target = `${owner}/${activity}`;
  return {
    target, start: [
      ...(action === undefined ? [] : ['-a', shQuote(action)]), ...categories.flatMap((category) => ['-c', shQuote(category)]),
      ...(type === undefined ? [] : ['-t', shQuote(type)]), '-n', shQuote(target),
    ],
  };
}

/** Those whose activity is exported and asks for no permission, by what the phone said to LIST.targets: an app may start its own closed ones, adb not. */
export function openShortcuts<T extends Pick<Shortcut, 'target'>>(shortcuts: T[], said: string): T[] {
  const open = new Set(parsePages(said).map((page) => page.action));
  return shortcuts.filter((item) => open.has(item.target));
}

/** A name as an app gave it, in one line of a length a person reads; undefined: there is none. */
export const label = (value: unknown): string | undefined => (typeof value === 'string' ? value.replace(/\s+/g, ' ').trim().slice(0, 120).replace(/[\uD800-\uDBFF]$/, '') || undefined : undefined);
/** A shortcut's id is any text of its app; one with line breaks or without end is no use as an id here. */
export const isId = (value: unknown): value is string => typeof value === 'string' && value.length > 0 && value.length <= 300 && !/[\u0000-\u001f\u007f]/.test(value);

/** The answers as one list; not `whole`: a question got no answer. A shortcut's own start stays here: it is read again when it opens. */
export function listOf(apps: PhoneEntries['apps'], settings: string, shortcuts: Shortcut[], whole = true): PhoneEntries {
  return {
    apps, settings: parseSettings(settings), shortcuts: shortcuts.filter((item) => isId(item.id)).map((item) => ({ package: item.package, id: item.id, label: label(item.label) ?? label(item.id) ?? item.id })),
    ...(whole ? {} : { cut: true as const }),
  };
}

/** A name's words: also an id's in camelCase, without case and accents. */
export const words = (value: string): string[] => value.replace(/([\p{Ll}\d])(\p{Lu})/gu, '$1 $2').normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/ß/g, 'ss').split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const CALLS = new Set(['call', 'calls', 'calling', 'videocall', 'voicecall', 'phonecall', 'speeddial', 'redial', 'voip', 'anruf', 'anrufe', 'anrufen', 'videoanruf', 'sprachanruf', 'telefonieren', 'kurzwahl', 'llamar', 'llamada', 'appel', 'appeler', 'chiama', 'chiamata']);
/** The lists of calls, which only show. */
const LISTS = /\b(calls? (logs?|history|list|settings)|(recent|missed) calls|anruf (liste|verlauf)|(letzte|verpasste) anrufe)\b/g;
/** An action, or a shortcut's name, that may call somebody at once; a list of calls does not, and filling the dialer (DIAL) neither. */
export const isCall = (name: string): boolean => words(name).join(' ').replace(LISTS, '').split(' ').some((word) => CALLS.has(word));

const plain = (part: string): string => { try { return decodeURIComponent(part); } catch { return part; } };
/** The activity an intent names; '': none. */
const componentOf = (uri: string): string => plain(uri.slice(uri.lastIndexOf('#Intent;') + 8, -4).split(';').find((part) => part.startsWith('component='))?.slice(10) ?? '').trim();

/** A shortcut's intent as the Autark app read it, checked again: one that calls, or does not say which app it opens, is none. `uri`: without its
 *  flags; `package`: the app it opens. */
export function readIntent(uri: string): { uri: string; package: string } | undefined {
  const cut = uri.lastIndexOf('#Intent;');
  if (uri.length > 4000 || !uri.startsWith('intent:') || cut < 0 || cut !== uri.lastIndexOf('#') || !uri.endsWith(';end') || /[\r\n\0]/.test(uri)) return undefined;
  const parts = uri.slice(cut + 8, -4).split(';').filter((part) => part && !/^(launchFlags|sourceBounds)=/.test(part));
  const [, pkg, activity] = COMPONENT.exec(componentOf(uri)) ?? [];
  if (parts.includes('SEL') || !pkg || !PACKAGE.test(pkg) || parts.some((part) => /^scheme=(tel|sip|voicemail)$/i.test(part))) return undefined;
  // Its data and extras are the app's own words; one that speaks of a call may place it.
  if ([lastOf(activity), uri.slice(7, cut), ...parts.filter((part) => !/^(component|package)=/.test(part))].some((part) => isCall(plain(part)))) return undefined;
  return { uri: `${uri.slice(0, cut)}#Intent;${parts.join(';')};end`, package: pkg };
}

/** The same for a start over ADB: only inside its own app. */
export const ownIntent = (uri: string, pkg: string): string | undefined => { const read = readIntent(uri); return read?.package === pkg ? read.uri : undefined; };

/** What starts, and the app that shows it then. */
export interface EntryStart { command: string; package: string }

/** The command for one listed entry. What Android needs for it is asked again now: an app may have changed its shortcut since. `refused`: this phone has
 *  nothing for that on a second screen. */
export async function startOf(entry: PhoneEntry, run: (command: string) => Promise<string>, display?: number): Promise<EntryStart | { refused: string }> {
  const start = (args: string[], pkg: string, flags?: string): EntryStart => ({
    command: `am start ${[...(display === undefined ? flags ? ['-f', flags] : [] : ['--display', String(display), '-f', OWN_TASK]), ...args].join(' ')} 2>&1 || true`, package: pkg,
  });
  /** What the phone says now; one that gives no answer has not said that the entry is gone. */
  const sure = async (questions: string[]): Promise<string> => {
    const said = await run([...questions, 'true'].join('\n'));
    if (!answered(questions, said)) throw new WorkforceError('unavailable', 'The phone did not answer whether it still has this entry; nothing was opened. Try once more after a pause. If the phone still does not answer, use the menus instead.');
    return said;
  };
  const isOpen = async (item: Pick<Shortcut, 'target'>): Promise<boolean> => openShortcuts([item], await sure(LIST.targets([item]))).length > 0;
  if (entry.kind === 'place') {
    if (entry.place !== 'home') return display === undefined ? { command: `cmd statusbar ${entry.place === 'notifications' ? 'expand-notifications' : 'expand-settings'}`, package: 'com.android.systemui' } : { refused: ON_PHONE };
    if (display === undefined) return { command: 'input keyevent KEYCODE_HOME', package: '' };
    const [home, second, sdk] = (await run(`cmd package resolve-activity --brief -a android.intent.action.MAIN -c android.intent.category.HOME; echo "${MARK}"; cmd package query-activities --brief -a android.intent.action.MAIN -c android.intent.category.SECONDARY_HOME; echo "${MARK}"; getprop ro.build.version.sdk`)).split(MARK.trim());
    const own = parseApps(home ?? '')[0]?.package;
    const there = parseApps(second ?? '').find((item) => item.package === own); // Android's own bare one answers too, whatever the home screen is
    if (!there) return { refused: 'This phone\'s home screen has no version for a second screen.' };
    // Android 14 brings it up in front of the person, whichever screen it is started for.
    if (!(Number(sdk) >= HOME_SDK)) return { refused: 'Before Android 15 a home screen for the second screen comes up in front of the person.' };
    return start(['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.SECONDARY_HOME', '-n', shQuote(`${there.package}/${there.activity}`)], there.package);
  }
  if (entry.kind === 'app') return start(['-a', 'android.intent.action.MAIN', '-c', 'android.intent.category.LAUNCHER', '-n', shQuote(`${entry.package}/${entry.activity}`)], entry.package);
  if (entry.kind === 'settings') {
    const about = entry.package;
    const pages = parsePages(await sure([...(about === undefined ? [] : [ask(entry.action, about)]), ask(entry.action)]));
    const page = pages.find((item) => item.data) ?? pages[0];
    if (!page) throw new WorkforceError('not_found', `This phone has no settings page ${entry.action} any more.`);
    // A page either takes the app as its data or, without any, by name.
    const app = about === undefined ? [] : page.data ? ['-d', shQuote(`package:${about}`)] : ['--es', 'android.provider.extra.APP_PACKAGE', shQuote(about), '--es', 'android.intent.extra.PACKAGE_NAME', shQuote(about)];
    return start(['-a', shQuote(entry.action), ...app, '-n', shQuote(`${page.package}/${page.activity}`)], page.package, FRESH_TASK);
  }
  if (!PACKAGE.test(entry.package)) throw new WorkforceError('bad_request', 'This is no app package.');
  const told = entry.intent === undefined ? undefined : ownIntent(entry.intent, entry.package);
  if (told !== undefined && await isOpen({ target: componentOf(told) })) return start([shQuote(told)], entry.package);
  let incomplete = false;
  const now = parseShortcuts(await sure([dump(entry.package)]), () => { incomplete = true; }).find((item) => item.package === entry.package && item.id === entry.id);
  if (!now && incomplete) throw new WorkforceError('unavailable', 'The phone gave an incomplete list. This shortcut could not be checked; nothing was opened.');
  if (now && await isOpen(now)) return start(now.start, entry.package);
  if (display !== undefined && told === undefined) return { refused: 'Android tells ADB too little about this shortcut to start it on a second screen.' };
  throw new WorkforceError('not_found', 'The app no longer offers this shortcut. phone.shortcuts lists what it has now.');
}

const ON_PHONE = 'Notifications and quick settings belong to the phone\'s own screen.';

/** Android's words that only announce the reason; it stands in the line below. */
const ANNOUNCES = /^(Error type \d+|Exception occurred while .*)$/;
/** Why Android did not start it; undefined: it did. */
export function startError(said: string): string | undefined {
  const lines = said.split(/\r?\n/).map((line) => line.trim()).filter((line) => /^(Error\b|Exception\b|Security exception|[\w.$]+(Exception|Error)\b)/i.test(line));
  return (lines.find((line) => !ANNOUNCES.test(line)) ?? lines[0])?.replace(/Intent \{[^{}]*\}/g, 'it').slice(0, 200);
}

/** An activity's own name, without where it lies. */
const lastOf = (activity: string): string => activity.slice(activity.lastIndexOf('.') + 1);

/** An activity's whole name: Android shortens one inside its own package. */
const full = (pkg: string, activity: string): string => (activity.startsWith('.') ? `${pkg}${activity}` : activity);
