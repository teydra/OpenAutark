// The owner's one choice for incoming calls (off, only them, or an agent) and that agent, local to this PC. No replacement
// or delegation. An app set to an agent of its own in the settings has that one (rules.ts, agentId).
// Owns: kv 'appcalls.helper' and eligibility at the time of use. Never: decides which calls go to the agent (rules.ts).

import { WorkforceError } from '../../../shared/errors.ts';
import { HUMAN_ID } from '../../../shared/ids.ts';
import type { AppCallChoice } from '../../../shared/model/app-calls.ts';
import { isCeo } from '../../company/rules.ts';
import type { RuntimeServices } from '../../contracts.ts';
import { isSeat, selfId } from '../../devices/sync/home.ts';
import { KvRepo } from '../../store/kv.ts';
import { callDefault, knownApps, listRules, setCallDefault, startFresh } from './rules.ts';

const NS = 'appcalls.helper';

interface Choice { id: string; name: string }

export function helperChoices(s: RuntimeServices, personId: string): Choice[] | undefined {
  if (personId !== HUMAN_ID || !s.numbers) return undefined;
  const self = s.numbers.self();
  const users = s.numbers.users();
  const ceos = users.filter((user) => user.kind === 'human' && isCeo(user));
  const owner = ceos[0];
  if (!self || ceos.length !== 1 || !owner || owner.ref !== HUMAN_ID || owner.status !== 'active'
    || owner.n !== self.user || isSeat(s.db)) return undefined;

  const direct = new Set(users.filter((user) => user.kind === 'ai' && user.status === 'active' && user.manager === owner.n).map((user) => user.ref));
  const here = selfId(s.db);
  return s.org.list()
    .filter((agent) => direct.has(agent.id) && agent.status === 'idle' && agent.archivedAt === undefined
      && (agent.managerId === undefined || agent.managerId === HUMAN_ID)
      && (agent.deviceId === undefined || agent.deviceId === here))
    .map(({ id, name }) => ({ id, name }));
}

const stored = (s: RuntimeServices, personId: string) => new KvRepo(s.db).get<string>(NS, personId);

/** Recheck before each handoff or action: the agent may have moved, paused or changed managers. `app`: its own agent first. */
export function callHelper(s: RuntimeServices, personId: string, app?: string): string | undefined {
  const id = (app && knownApps(s, personId).find((rule) => rule.app === app)?.agentId) || stored(s, personId);
  return id && helperChoices(s, personId)?.some((agent) => agent.id === id) ? id : undefined;
}

/** A temporarily unavailable choice must still be possible to turn off. */
export function helperSettings(s: RuntimeServices, personId: string): { helpers?: Choice[]; helperId?: string; helperUnavailable?: true } {
  const helpers = helperChoices(s, personId);
  if (!helpers) return {};
  const helperId = stored(s, personId);
  if (!helperId) return { helpers };
  return helpers.some((agent) => agent.id === helperId) ? { helpers, helperId } : { helpers, helperUnavailable: true };
}

export function setHelper(s: RuntimeServices, personId: string, agentId: string): void {
  const choices = helperChoices(s, personId);
  if (!choices || (agentId !== '' && !choices.some((agent) => agent.id === agentId))) {
    throw new WorkforceError('forbidden', 'Choose an active agent on this computer who reports directly to you.');
  }
  const kv = new KvRepo(s.db);
  if (agentId === '') kv.delete(NS, personId);
  else kv.set(NS, personId, agentId, s.clock.now());
}

/** What stands now. Who set apps up one by one and never chose reads as 'me' while any of them is on. */
export function callChoice(s: RuntimeServices, personId: string): AppCallChoice {
  const chosen = callDefault(s, personId);
  if (chosen === 'off' || chosen === 'private') return chosen === 'off' ? 'off' : 'me';
  // Under 'rules' the agent has only what names it: that is no choice for all calls.
  const agent = chosen ? undefined : stored(s, personId);
  return agent ?? (listRules(s, personId).some((rule) => rule.mode !== 'off') ? 'me' : 'off');
}

/** The choice for every app without one of its own; the apps that have one keep theirs, and their agent. */
export function setOthers(s: RuntimeServices, personId: string, choice: 'off' | 'me'): void {
  startFresh(s, personId);
  setCallDefault(s, personId, choice === 'off' ? 'rules' : 'private');
}

export function othersChoice(s: RuntimeServices, personId: string): AppCallChoice {
  const chosen = callDefault(s, personId);
  return chosen === 'private' ? 'me' : chosen ? 'off' : stored(s, personId) ?? 'off';
}

/** The one choice. What is set per app and caller stays stored; 'off' overrides it all until another choice. */
export function setChoice(s: RuntimeServices, personId: string, choice: AppCallChoice): void {
  if (choice === 'off' || choice === 'me') {
    new KvRepo(s.db).delete(NS, personId);
    setCallDefault(s, personId, choice === 'off' ? 'off' : 'private');
    return;
  }
  setHelper(s, personId, choice);
  setCallDefault(s, personId, undefined);
}
