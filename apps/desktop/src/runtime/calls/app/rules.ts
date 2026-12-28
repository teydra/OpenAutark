// Per person and app: does a call of this app appear in Meetings. Off until the person switches it on; an app that is off
// leaves only its package and name behind, so the settings can offer its switch.
// Owns: the rules (kv 'appcalls.rules', one row per person). Never: keeps anything about a caller.

import { APP_CALL_MAX, type AppCallMode, type AppCallRule } from '../../../shared/model/app-calls.ts';
import { WorkforceError } from '../../../shared/errors.ts';
import { KvRepo } from '../../store/kv.ts';
import type { RuntimeServices } from '../../contracts.ts';

const NS = 'appcalls.rules';
/** Offered before their first call: their package is the same on every phone (a dialer's is not). */
const USUAL: readonly AppCallRule[] = [{ app: 'com.whatsapp', label: 'WhatsApp', mode: 'off' }, { app: 'com.discord', label: 'Discord', mode: 'off' }];

type Deps = Pick<RuntimeServices, 'db' | 'clock'>;

const stored = (s: Deps, personId: string): AppCallRule[] => new KvRepo(s.db).get<AppCallRule[]>(NS, personId) ?? [];

const save = (s: Deps, personId: string, rules: AppCallRule[]): void => { new KvRepo(s.db).set(NS, personId, rules, s.clock.now()); };

/** Only apps never configured follow the person's choice of a helper. */
function resolved(rule: AppCallRule, helperId?: string): AppCallRule {
  if (!rule.discovered) return rule;
  if (helperId) return { ...rule, mode: 'agent' };
  return { app: rule.app, label: rule.label, mode: 'off' };
}

export function listRules(s: Deps, personId: string, helperId?: string): AppCallRule[] {
  const rules = stored(s, personId);
  return [...rules.map((rule) => resolved(rule, helperId)), ...USUAL.filter((usual) => !rules.some((rule) => rule.app === usual.app)).map((rule) => resolved({ ...rule, discovered: true }, helperId))]
    .sort((a, b) => a.label.localeCompare(b.label));
}

/** The list with room for one more: the oldest app that was never set up goes; undefined when every one is set up. */
function room(rules: AppCallRule[]): AppCallRule[] | undefined {
  if (rules.length < APP_CALL_MAX.apps) return rules;
  const idle = rules.findIndex((rule) => rule.discovered && rule.mode === 'off' && !rule.title);
  return idle < 0 ? undefined : rules.toSpliced(idle, 1);
}

/** A call of `app` was reported: its rule; a new app is remembered, switched off. */
export function sawApp(s: Deps, personId: string, app: string, label: string, helperId?: string): AppCallRule {
  const rules = stored(s, personId);
  const known = rules.find((rule) => rule.app === app);
  if (known) return resolved(known, helperId);
  const added: AppCallRule = { app, label, mode: 'off', discovered: true };
  const kept = room(rules);
  if (!kept) return { app, label, mode: 'off' }; // no room to offer an Off switch
  save(s, personId, [...kept, added]);
  return resolved(added, helperId);
}

/** `title` absent keeps the stored one, '' removes it. */
export function setRule(s: Deps, personId: string, app: string, mode: AppCallMode, title: string | undefined): void {
  const rules = stored(s, personId);
  const known = rules.find((rule) => rule.app === app);
  const name = (title ?? known?.title ?? '').trim();
  const label = known?.label ?? USUAL.find((usual) => usual.app === app)?.label ?? app.slice(0, APP_CALL_MAX.label);
  const next: AppCallRule = { app, label, mode, ...(name ? { title: name } : {}) };
  if (known) {
    save(s, personId, rules.map((rule) => (rule.app === app ? next : rule)));
    return;
  }
  const kept = room(rules);
  if (!kept) throw new WorkforceError('bad_request', `At most ${APP_CALL_MAX.apps} apps can be set up.`);
  save(s, personId, [...kept, next]);
}
