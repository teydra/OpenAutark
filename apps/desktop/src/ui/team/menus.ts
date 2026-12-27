// The right-click menus of the team (lib/context-menu.tsx): one builder per object, used by the team list's rows and the
// agent page. Agent: Message · Context (beside its 1:1) · Browser · Open in side panel · Pause / Resume · Archive (archived: Restore). Person:
// Message · Remove access – for someone who never joined, or (2.1.83) whose access ended, "Remove" instead (people.remove:
// they leave for good). Its question names the devices that go (people-model.ts accessGoesText).
// Everything else about them is edited on their page.
// Owns: which items an agent or a person offers, and removing a person. Never: draws a menu.

import { signal } from '@preact/signals';
import type { Agent } from '../../shared/model/org.ts';
import { hasJoined, type Person } from '../../shared/model/people.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { confirm } from '../lib/dialog.tsx';
import { devices } from '../lib/devices.ts';
import { rpc } from '../lib/rpc.ts';
import { go, leaveGone, personRemoved, route, teamDirectory } from '../lib/router.ts';
import { can } from '../lib/session.ts';
import { allAgents, isMobile, upsertById } from '../lib/store.ts';
import { dropPerson, upsertPerson } from '../lib/people.ts';
import { toastError } from '../lib/toasts.ts';
import { directReachable, openContext, openDirect } from '../chat/direct.ts';
import { openAgentBrowser } from '../workspace/pages.ts';
import { accessGoesText } from './people-model.ts';

/** The agent whose own browser the agent page shows instead of its profile (set by "Browser"). */
export const agentBrowser = signal<string | null>(null);

async function archiveAgent(agent: Agent): Promise<void> {
  const ok = await confirm({ title: `Archive ${agent.name}?`, body: 'Its reports move up to its manager. Chats and history stay readable.', confirmLabel: 'Archive', danger: true });
  if (!ok) return;
  try {
    await rpc.call('agents.archive', { id: agent.id });
    upsertById(allAgents, { ...agent, archivedAt: Date.now() }); // archived at once; its 'agent.upserted' brings the PC's row
    const current = route.value;
    if (current.view === 'team' && current.agentId === agent.id) leaveGone(teamDirectory(), (at) => at.view === 'team' && at.agentId === agent.id);
  } catch (error) {
    toastError(error, 'Could not archive');
  }
}

async function restoreAgent(agent: Agent): Promise<void> {
  try { upsertById(allAgents, await rpc.call('agents.restore', { id: agent.id })); } catch (error) { toastError(error, 'Could not restore'); }
}

/** Pause / Resume: agents.update's status 'paused' / 'idle' – a paused agent starts no turn, its wakes wait until Resume. */
async function setPaused(agent: Agent, paused: boolean): Promise<void> {
  try { upsertById(allAgents, await rpc.call('agents.update', { id: agent.id, patch: { status: paused ? 'paused' : 'idle' } })); } catch (error) { toastError(error, paused ? 'Could not pause' : 'Could not resume'); }
}

export function agentMenu(agent: Agent): MenuSection[] {
  if (agent.archivedAt !== undefined) return [{ items: [{ label: 'Restore', onSelect: () => void restoreAgent(agent) }] }];
  const browserShown = agentBrowser.value === agent.id && route.value.view === 'team' && route.value.agentId === agent.id;
  return [
    { items: [
      ...(directReachable() ? [{ label: 'Message', onSelect: () => void openDirect(agent.id) }] : []),
      ...(can('agents.context') ? [{ label: 'Context', onSelect: () => openContext(agent.id) }] : []),
      { label: browserShown ? 'Profile' : 'Browser', onSelect: () => { agentBrowser.value = browserShown ? null : agent.id; if (!browserShown) go.agent(agent.id); } },
      ...(!isMobile.value ? [{ label: 'Open in side panel', onSelect: () => openAgentBrowser(agent.id) }] : []),
    ] },
    { items: [{ label: agent.status === 'paused' ? 'Resume' : 'Pause', onSelect: () => void setPaused(agent, agent.status !== 'paused') }] },
    { items: [{ label: 'Archive', danger: true, onSelect: () => void archiveAgent(agent) }] },
  ];
}

/** Whether removing is offered: never the owner, never a company colleague on an employee's PC. */
export function removable(person: Person): boolean {
  return can('people.save') && !person.owner && !person.fromEmployer;
}

/** "Remove access" for a member whose access holds; "Remove" for one who never joined or whose access ended. */
export const removeLabel = (person: Person): string => (hasJoined(person) && person.status !== 'revoked' ? 'Remove access' : 'Remove');

/** Someone who never joined leaves for good (F14); a member loses their access first and keeps their messages – 2.1.83:
 *  once it ended, they can go for good too (an empty or a second person of the same PC). */
export async function removePerson(person: Person): Promise<void> {
  const joined = hasJoined(person) && person.status !== 'revoked';
  const ended = hasJoined(person) && !joined;
  if (!(await confirm(joined
    ? { title: `Remove ${person.name}'s access?`, body: accessGoesText(person, devices.value), confirmLabel: 'Remove access', danger: true }
    : ended
      ? { title: `Remove ${person.name} for good?`, body: 'Their access ended already: they leave the team, and a device of theirs still in the devices list goes too. What they wrote stays, shown as from a former colleague.', confirmLabel: 'Remove', danger: true }
      : { title: `Remove ${person.name}?`, body: 'No device of theirs ever joined: they leave the team. Anyone who reported to them moves up.', confirmLabel: 'Remove', danger: true }))) return;
  try {
    if (joined) { upsertPerson(await rpc.call('people.revoke', { id: person.id })); return; }
    await rpc.call('people.remove', { id: person.id });
    dropPerson(person.id);
    personRemoved(person.id);
  } catch (error) {
    toastError(error, joined ? 'Could not remove the access' : 'Could not remove');
  }
}

export function personMenu(person: Person): MenuSection[] {
  return [
    { items: person.id !== 'human' && person.status === 'active' && !person.fromEmployer && directReachable() ? [{ label: 'Message', onSelect: () => void openDirect(person.id) }] : [] },
    { items: removable(person) ? [{ label: removeLabel(person), danger: true, onSelect: () => void removePerson(person) }] : [] },
  ];
}
