// Does a call appear in Meetings, and who sees it: the person's one choice for every app they never set up (off, only them,
// or an agent), their word per app and per caller on top. Off until they switch it on; an app that is off leaves only its
// package and name behind. A caller's name comes from outside: it narrows on any app, and widens only where the phone
// takes it from the person's own contacts.
// Owns: the rules (kv 'appcalls.rules'), the choice 'off', 'only me' or only set-up apps (kv 'appcalls.default'), the named callers
// (kv 'appcalls.callers'), one row per person each, and when a phone's call watch last spoke (kv 'appcalls.watch').
// Never: keeps who called or when.

import { APP_CALL_MAX, type AppCallCaller, type AppCallChoice, type AppCallMode, type AppCallRule } from '../../../shared/model/app-calls.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import type { RuntimeServices } from '../../contracts.ts';

const NS = 'appcalls.rules';
const DEFAULT_NS = 'appcalls.default';
const CALLERS_NS = 'appcalls.callers';
const WATCH_NS = 'appcalls.watch';

/** The phone apps of Android and Samsung. */
export const DIALERS: ReadonlySet<string> = new Set(['com.android.dialer', 'com.google.android.dialer', 'com.samsung.android.dialer', 'com.android.server.telecom', 'com.android.incallui', 'com.samsung.android.incallui']);
/** Their call shows a saved contact's name, an unsaved caller as a number (WhatsApp may add their own name behind a ~).
 *  Every other app shows whatever name the caller gave themselves. */
const CONTACT_NAMES: ReadonlySet<string> = new Set([
  // Android's telecom service also shows other apps' calls, under whatever name the caller chose.
  ...[...DIALERS].filter((app) => app !== 'com.android.server.telecom'), 'com.whatsapp', 'com.whatsapp.w4b',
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
  if (chosen === 'private') return rule.discovered || (rule.mode === 'agent' && !helperId) ? { ...rule, mode: 'private' } : rule;
  if (!rule.discovered) return rule;
  if (helperId && !chosen) return { ...rule, mode: 'agent' };
  return { app: rule.app, label: rule.label, mode: 'off' };
}

/** Every app seen or set up, as stored; the usual ones also before their first call. */
export function knownApps(s: Deps, personId: string): AppCallRule[] {
  const rules = stored(s, personId);
  const unseen = USUAL.filter((usual) => !rules.some((rule) => rule.app === usual.app)).map((usual): AppCallRule => ({ ...usual, discovered: true }));
  return [...rules, ...unseen];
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
  const said = (mode: AppCallMode): AppCallMode => (mode === 'agent' && !helperId && choice === 'me' ? 'private' : mode);
  const lines = new Set<string>();
  for (const rule of stored(s, personId)) {
    if (!rule.discovered && said(rule.mode) !== usual) lines.add(`${rule.label}: ${SAID[said(rule.mode)]}`);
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