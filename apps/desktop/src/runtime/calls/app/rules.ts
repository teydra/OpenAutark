// Does a call appear in Meetings, and who sees it: the person's one choice for every app they never set up (off, only them,
// or an agent), their word per app and per caller on top. Off until they switch it on; an app that is off leaves only its
// package and name behind. A caller's name comes from outside: it narrows on any app, and widens only where the phone
// takes it from the person's own contacts.
// An app whose rule names an agent (agentId) is one the person switched on for it in the settings: its calls are answered.
// Owns: the rules (kv 'appcalls.rules'), the choice 'off', 'only me' or only set-up apps (kv 'appcalls.default'), the named callers
// (kv 'appcalls.callers'), one row per person each, when a phone's call watch last spoke (kv 'appcalls.watch'),
// that a phone told its calling apps (kv 'appcalls.installed'), whether an app's sound was ever heard (kv 'appcalls.sound') and
// the Android build on which a phone kept the sound of its ordinary calls to itself (kv 'appcalls.deaf', by phone).
// Never: keeps who called or when.

import { APP_CALL_MAX, type AppCallCaller, type AppCallChoice, type AppCallMode, type AppCallRule } from '../../../shared/model/app-calls.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import type { RuntimeServices } from '../../contracts.ts';

const NS = 'appcalls.rules';
const DEFAULT_NS = 'appcalls.default';
const CALLERS_NS = 'appcalls.callers';
const WATCH_NS = 'appcalls.watch';
const INSTALLED_NS = 'appcalls.installed';
const SOUND_NS = 'appcalls.sound';
const DEAF_NS = 'appcalls.deaf';

/** The phone apps of Android and Samsung. */
export const DIALERS: ReadonlySet<string> = new Set(['com.android.dialer', 'com.google.android.dialer', 'com.samsung.android.dialer', 'com.android.server.telecom', 'com.android.incallui', 'com.samsung.android.incallui']);
/** An ordinary phone call. Android's telecom service shows other apps' calls too, so nothing of its counts as one. */
export const ordinary = (app: string): boolean => DIALERS.has(app) && app !== 'com.android.server.telecom';
/** Their call shows a saved contact's name, an unsaved caller as a number (WhatsApp may add their own name behind a ~).
 *  Every other app shows whatever name the caller gave themselves. */
const CONTACT_NAMES: ReadonlySet<string> = new Set([
  // Android's telecom service also shows other apps' calls, under whatever name the caller chose.
  ...[...DIALERS].filter(ordinary), 'com.whatsapp', 'com.whatsapp.w4b',
]);
/** Offered before their first call: their package is the same on every phone (a dialer's is not). */
const USUAL: readonly AppCallRule[] = [{ app: 'com.whatsapp', label: 'WhatsApp', mode: 'off' }, { app: 'com.discord', label: 'Discord', mode: 'off' }];

type Deps = Pick<RuntimeServices, 'db' | 'clock'>;
/**
 * The stored choice. Absent: the person never chose 'off' or 'only me', so apps never set up follow their agent, else are
 * off. 'rules': they stay off although there is an agent, which was named for single apps or callers only.
 */
export type CallDefault = 'off' | 'private' | 'rules' | undefined;

const stored = (s: Deps, personId: string): AppCallRule[] => new KvRepo(s.db).get<AppCallRule[]>(NS, personId) ?? [];

const save = (s: Deps, personId: string, rules: AppCallRule[]): void => { new KvRepo(s.db).set(NS, personId, rules, s.clock.now()); };

export const callDefault = (s: Deps, personId: string): CallDefault => new KvRepo(s.db).get<CallDefault>(DEFAULT_NS, personId);

export function setCallDefault(s: Deps, personId: string, value: CallDefault): void {
  const kv = new KvRepo(s.db);
  if (value) kv.set(DEFAULT_NS, personId, value, s.clock.now());
  else kv.delete(DEFAULT_NS, personId);
}

/** 'Off' beats everything stored; only apps never set up follow the one choice. */
function resolved(rule: AppCallRule, helperId: string | undefined, chosen: CallDefault): AppCallRule {
  if (chosen === 'off') return { ...rule, mode: 'off' };
  // Under 'only me' an app given to an agent that is gone stays with the person.
  if (chosen === 'private') return rule.discovered || (rule.mode === 'agent' && !rule.agentId && !helperId) ? { ...rule, mode: 'private' } : rule;
  if (!rule.discovered) return rule;
  if (helperId && !chosen) return { ...rule, mode: 'agent' };
  return { app: rule.app, label: rule.label, mode: 'off' };
}

/** Every app seen or set up, as stored; the usual ones also before their first call, until a phone said what it has. */
export function knownApps(s: Deps, personId: string): AppCallRule[] {
  const rules = stored(s, personId);
  if (new KvRepo(s.db).get<boolean>(INSTALLED_NS, personId)) return rules;
  const unseen = USUAL.filter((usual) => !rules.some((rule) => rule.app === usual.app)).map((usual): AppCallRule => ({ ...usual, discovered: true }));
  return [...rules, ...unseen];
}

/** The app whose rule holds for a call of `app`: a phone shows ordinary calls through its phone app or a call screen of its
 *  own, and the person's word about one of them counts for all. */
export function ruledBy(s: Deps, personId: string, app: string): string {
  if (!ordinary(app)) return app;
  const set = stored(s, personId).filter((rule) => ordinary(rule.app) && !rule.discovered);
  return (set.find((rule) => rule.app === app) ?? set[0])?.app ?? app;
}

/** The same for the settings: a phone's screens that were only seen need no row beside the one set up, or beside the phone app. */
export function oneForPhone(rules: AppCallRule[]): AppCallRule[] {
  const phones = rules.filter((rule) => ordinary(rule.app));
  const shown = phones.find((rule) => !rule.discovered) ?? phones.find((rule) => !rule.app.endsWith('.incallui')) ?? phones[0];
  return rules.filter((rule) => !ordinary(rule.app) || rule === shown || !rule.discovered);
}

/** `chosen`: the rules as they would read under another choice. */
export function listRules(s: Deps, personId: string, helperId?: string, chosen: CallDefault = callDefault(s, personId)): AppCallRule[] {
  return knownApps(s, personId).map((rule) => resolved(rule, helperId, chosen)).sort((a, b) => a.label.localeCompare(b.label));
}

/** The list with room for one more: the oldest app that was never set up goes; undefined when every one is set up. */
function room(rules: AppCallRule[]): AppCallRule[] | undefined {
  if (rules.length < APP_CALL_MAX.apps) return rules;
  const idle = rules.findIndex((rule) => rule.discovered && rule.mode === 'off' && !rule.title);
  return idle < 0 ? undefined : rules.toSpliced(idle, 1);
}

/** A call of `app` was reported: its rule; a new app is remembered, never set up. */
export function sawApp(s: Deps, personId: string, app: string, label: string, helperId?: string): AppCallRule {
  const rules = stored(s, personId);
  const chosen = callDefault(s, personId);
  const known = rules.find((rule) => rule.app === app);
  if (known) return resolved(known, helperId, chosen);
  const added: AppCallRule = { app, label, mode: 'off', discovered: true };
  const kept = room(rules);
  if (!kept) return { app, label, mode: 'off' }; // no room to offer an Off switch
  save(s, personId, [...kept, added]);
  return resolved(added, helperId, chosen);
}

/** The calling apps on the person's phone, told by the phone: offered in the settings, never set up by this. */
export function sawInstalled(s: Deps, personId: string, apps: ReadonlyArray<{ app: string; label: string }>): void {
  if (!apps.length) return;
  for (const { app, label } of apps) if (!stored(s, personId).some((rule) => rule.app === app)) sawApp(s, personId, app, label);
  new KvRepo(s.db).set(INSTALLED_NS, personId, true, s.clock.now());
}

/** Everything was off: what was set up before that does not come back with the first app or caller switched on. */
export function startFresh(s: Deps, personId: string): void {
  if (callDefault(s, personId) !== 'off') return;
  for (const rule of stored(s, personId)) resetRule(s, personId, rule.app);
  setCallDefault(s, personId, 'rules');
}

/** The person's choice for one app in the settings: what they see there afterwards is what holds. */
export function switchApp(s: Deps, personId: string, app: string, mode: AppCallMode, title?: string, agent?: { agentId: string; company: boolean }): void {
  if (mode !== 'off') startFresh(s, personId);
  setRule(s, personId, app, mode, title);
  if (ordinary(app)) for (const rule of stored(s, personId)) if (rule.app !== app && ordinary(rule.app) && !rule.discovered) resetRule(s, personId, rule.app);
  if (!agent) return;
  save(s, personId, stored(s, personId).map((rule) => (rule.app === app ? { ...rule, agentId: agent.agentId, ...(agent.company ? { company: true as const } : {}) } : rule)));
  if (appSound(s, personId, app) === false) new KvRepo(s.db).delete(SOUND_NS, `${personId}/${app}`); // they want it tried again
  if (ordinary(app)) for (const { key } of new KvRepo(s.db).list<string>(DEAF_NS)) setDeafBuild(s, key, undefined);
}

export const deafBuild = (s: Pick<Deps, 'db'>, deviceId: string): string | undefined => new KvRepo(s.db).get<string>(DEAF_NS, deviceId);

export const anyDeaf = (s: Pick<Deps, 'db'>): boolean => new KvRepo(s.db).list<string>(DEAF_NS).length > 0;

export function setDeafBuild(s: Deps, deviceId: string, build: string | undefined): void {
  if (build === undefined) new KvRepo(s.db).delete(DEAF_NS, deviceId);
  else new KvRepo(s.db).set(DEAF_NS, deviceId, build, s.clock.now());
}

/** Whether the app's sound ever reached the AI: false after a call that was silent from its first second, undefined untried. */
export const appSound = (s: Deps, personId: string, app: string): boolean | undefined => new KvRepo(s.db).get<boolean>(SOUND_NS, `${personId}/${app}`);

export function setAppSound(s: Deps, personId: string, app: string, heard: boolean): void {
  if (appSound(s, personId, app) !== heard) new KvRepo(s.db).set(SOUND_NS, `${personId}/${app}`, heard, s.clock.now());
}

/** `title` absent keeps the stored one, '' removes it. `appName`: the label of an app no call was seen from. */
export function setRule(s: Deps, personId: string, app: string, mode: AppCallMode, title: string | undefined, appName?: string): void {
  const rules = stored(s, personId);
  const known = rules.find((rule) => rule.app === app);
  const name = (title ?? known?.title ?? '').trim();
  const label = known?.label ?? USUAL.find((usual) => usual.app === app)?.label ?? appName ?? app.slice(0, APP_CALL_MAX.label);
  const next: AppCallRule = { app, label, mode, ...(name ? { title: name } : {}) };
  if (known) {
    save(s, personId, rules.map((rule) => (rule.app === app ? next : rule)));
    return;
  }
  const kept = room(rules);
  if (!kept) throw new WorkforceError('bad_request', `At most ${APP_CALL_MAX.apps} apps can be set up.`);
  save(s, personId, [...kept, next]);
}

/** Back to following the one choice; the person's own meeting name stays. */
export function resetRule(s: Deps, personId: string, app: string): void {
  save(s, personId, stored(s, personId).map((rule): AppCallRule => (rule.app === app
    ? { app, label: rule.label, mode: 'off', discovered: true, ...(rule.title ? { title: rule.title } : {}) } : rule)));
}

const spaced = (name: string): string => name.trim().replace(/\s+/g, ' ');
const same = (a: string, b: string): boolean => spaced(a).toLocaleLowerCase() === spaced(b).toLocaleLowerCase();

export const listCallers = (s: Deps, personId: string): AppCallCaller[] => new KvRepo(s.db).get<AppCallCaller[]>(CALLERS_NS, personId) ?? [];

/** `mode` absent forgets the caller. */
export function setCaller(s: Deps, personId: string, name: string, mode: AppCallMode | undefined): void {
  const clean = spaced(name);
  if (!clean || clean.length > APP_CALL_MAX.caller) throw new WorkforceError('bad_request', `Give the caller's name as the phone shows it, at most ${APP_CALL_MAX.caller} characters.`);
  const others = listCallers(s, personId).filter((caller) => !same(caller.name, clean));
  if (mode && others.length >= APP_CALL_MAX.callers) throw new WorkforceError('bad_request', `At most ${APP_CALL_MAX.callers} callers can be named.`);
  new KvRepo(s.db).set(CALLERS_NS, personId, mode ? [...others, { name: clean, mode }] : others, s.clock.now());
}

const WIDTH: Record<AppCallMode, number> = { off: 0, private: 1, agent: 2, company: 3 };

/** The mode of one call: its app's, unless the person named this caller. An app that is off stays off. */
export function callerMode(s: Deps, personId: string, app: string, mode: AppCallMode, caller: string | undefined, helperId: string | undefined): AppCallMode {
  if (mode === 'off' || !caller) return mode;
  const found = listCallers(s, personId).find((entry) => same(entry.name, caller));
  if (!found || (WIDTH[found.mode] > WIDTH[mode] && !CONTACT_NAMES.has(app))) return mode;
  // A caller left to an agent that is not there stays with the person, also on an app the company sees.
  if (found.mode === 'agent' && !helperId) return mode === 'company' ? 'private' : mode;
  return found.mode;
}

const SAID: Record<AppCallMode, string> = { off: 'off', private: 'only me', company: 'company', agent: 'agent' };

/** What differs from the one choice, one line each, so a wider reach than it says never stays unseen. */
export function callExceptions(s: Deps, personId: string, choice: AppCallChoice, helperId: string | undefined): string[] {
  const usual: AppCallMode = choice === 'off' ? 'off' : choice === 'me' ? 'private' : 'agent';
  const said = (mode: AppCallMode, own?: string): AppCallMode => (mode === 'agent' && !own && !helperId && choice === 'me' ? 'private' : mode);
  const lines = new Set<string>();
  for (const rule of stored(s, personId)) {
    const mode = said(rule.mode, rule.agentId);
    if (!rule.discovered && mode !== usual) lines.add(`${rule.label}: ${SAID[mode]}`);
    if (rule.title) lines.add(`${rule.label} calls are named “${rule.title}”`);
  }
  for (const caller of listCallers(s, personId)) lines.add(`${caller.name}: ${SAID[said(caller.mode)]}`);
  // Set up app by app before there was a choice: apps nobody set up stay off.
  const chosen = callDefault(s, personId);
  if (choice === 'me' && (chosen === undefined || chosen === 'rules')) lines.add('Other apps: off');
  return [...lines];
}

/** A phone's call watch only speaks while Android's notification access is on. */
export const sawWatch = (s: Deps, deviceId: string): void => { new KvRepo(s.db).set(WATCH_NS, deviceId, s.clock.now(), s.clock.now()); };

export const watchSeen = (s: Deps, deviceId: string): number | undefined => new KvRepo(s.db).get<number>(WATCH_NS, deviceId);

/** The person's own meeting name for an app ('' removes it); how the app's calls are shown stays as it was. */
export function setTitle(s: Deps, personId: string, app: string, title: string, appName: string): void {
  const rules = stored(s, personId);
  const name = title.trim();
  if (name.length > APP_CALL_MAX.title) throw new WorkforceError('bad_request', `A meeting name has at most ${APP_CALL_MAX.title} characters.`);
  const known = rules.find((rule) => rule.app === app);
  const usual = USUAL.find((entry) => entry.app === app);
  const { title: _old, ...rest } = known ?? { app, label: usual?.label ?? appName, mode: 'off' as const, discovered: true as const };
  const next: AppCallRule = { ...rest, ...(name ? { title: name } : {}) };
  if (known) { save(s, personId, rules.map((rule) => (rule.app === app ? next : rule))); return; }
  const kept = room(rules);
  if (!kept) throw new WorkforceError('bad_request', `At most ${APP_CALL_MAX.apps} apps can be set up.`);
  save(s, personId, [...kept, next]);
}