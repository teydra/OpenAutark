// Org data the team views need beyond the store: spaces (loaded on demand, again after every session answer – i.e.
// every reconnect – then kept fresh by 'space.upserted') and the people the team list shows.
// Owns: the spaces signal and teamPeople. Never: polls or keeps agent copies (agents come from store.agents).

import { computed, effect, signal } from '@preact/signals';
import type { Space } from '../../shared/model/org.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session } from '../lib/session.ts';
import { settings } from '../lib/store.ts';
import { people } from '../lib/people.ts';
import { withSelf } from '../lib/self-identity.ts';

/** Every space the session may see, archived ones too: their agents and person scopes keep the id. */
export const spaces = signal<Space[]>([]);
let wired = false;

/** The spaces a person still chooses from: an archived one leaves every list. */
export const activeSpaces = (): Space[] => spaces.value.filter((space) => space.archivedAt === undefined).sort((a, b) => a.sort - b.sort || a.createdAt - b.createdAt);

function load(): void {
  rpc.call('spaces.list', { includeArchived: true }).then((list) => { spaces.value = list; }).catch(() => undefined);
}

/** Loads spaces where allowed and keeps them fresh (idempotent). */
export function ensureSpaces(): void {
  if (wired) return;
  wired = true;
  rpc.on('space.upserted', (space) => {
    const list = spaces.peek();
    const index = list.findIndex((entry) => entry.id === space.id);
    if (index === -1) spaces.value = [...list, space];
    else { const next = list.slice(); next[index] = space; spaces.value = next; }
  });
  // Runs now and after every session answer (each (re)connect): the scope may have changed.
  effect(() => {
    void session.value;
    load();
  });
}

/** People shown in Team: the owner sees everyone (removed access included), others the active and invited. */
export const teamPeople = computed(() => {
  const admin = can('people.save');
  return withSelf(people.value.filter((person) => !person.nameOnly && (admin || person.status !== 'revoked')), settings.value?.profile);
});
