// The fields that name a new person – one form for both doors that make one: Team › Add person (PersonNew.tsx,
// people.save) and Accept of a device that entered the Company ID (settings/connect-incoming.tsx, remote.decide
// newPerson; identity-sync §3.4: "name the person and pick where they stand"). Name, title, the role (only the owner gives
// it – a member, or a CEO beside them, who sits at the top) and whom they report to: the Team page's org picker
// (people-model.ts managerOptions over the people, as the profile button names the caller, and the agents).
// Owns: these fields and their value shape. Never: saves anything or decides when a person is complete (newPersonOf).

import type { PersonRole } from '../../shared/model/people.ts';
import { people } from '../lib/people.ts';
import { withSelf } from '../lib/self-identity.ts';
import { isOwner } from '../lib/session.ts';
import { agents, settings } from '../lib/store.ts';
import { Select } from '../lib/ui.tsx';
import { managerOptions, ROLE_OPTIONS, roleHint } from './people-model.ts';

/** What the fields hold ("" for Reports to is the top of the organisation). */
export interface PersonForm { name: string; title: string; managerId: string; role: PersonRole }

/** A new person reports to the caller and is a member until the owner picks otherwise. */
export const NEW_PERSON_FORM: PersonForm = { name: '', title: '', managerId: 'human', role: 'member' };

const value = (event: Event) => (event.currentTarget as HTMLInputElement).value;

/**
 * `id`: the prefix of the fields' ids (`<id>-name`, `<id>-title`, `<id>-role`, `<id>-manager`). Placed inside the caller's
 * <form>: Enter in a field submits it.
 */
export function PersonFields(props: { id: string; value: PersonForm; onChange: (next: PersonForm) => void; autoFocus?: boolean }) {
  const form = props.value;
  const set = (patch: Partial<PersonForm>) => props.onChange({ ...form, ...patch });
  const pickRole = (role: PersonRole) => set(role === 'ceo' && form.role !== 'ceo' ? { role, managerId: '' } : { role }); // a CEO sits at the top
  return (
    <>
      <div class="agent-editor-grid">
        <div class="agent-field">
          <label class="field-label" for={`${props.id}-name`}>Name</label>
          <input id={`${props.id}-name`} class="input" type="text" value={form.name} maxLength={80} required autoFocus={props.autoFocus} autoComplete="off"
            onInput={(event) => set({ name: value(event) })} />
        </div>
        <div class="agent-field">
          <label class="field-label" for={`${props.id}-title`}>Title</label>
          <input id={`${props.id}-title`} class="input" type="text" value={form.title} maxLength={80} placeholder="Optional" autoComplete="off"
            onInput={(event) => set({ title: value(event) })} />
        </div>
      </div>
      {isOwner() && (
        <div class="agent-field">
          <label class="field-label" for={`${props.id}-role`}>Role</label>
          <Select id={`${props.id}-role`} class="person-manager" label="Role" value={form.role} onChange={pickRole} options={ROLE_OPTIONS} />
          <small class="person-role-hint">{roleHint(form.role)}</small>
        </div>
      )}
      <div class="agent-field">
        <label class="field-label" for={`${props.id}-manager`}>Reports to</label>
        <Select id={`${props.id}-manager`} class="person-manager" label="Reports to" value={form.managerId} onChange={(managerId) => set({ managerId })}
          options={managerOptions(undefined, withSelf(people.value, settings.value?.profile), agents.value)} />
      </div>
    </>
  );
}
