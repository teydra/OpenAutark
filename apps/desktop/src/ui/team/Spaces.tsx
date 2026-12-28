// Settings › Team, above the list: the person's spaces (life areas) as small chips. A tap on one opens its name, to change
// or to archive it; "New space" makes one. Both happen in place, under the chips – no sheet. An agent is put into a space
// on its own page (Profile.tsx).
// Owns: this row and its two forms. Never: moves or archives an agent.

import { useEffect, useRef, useState } from 'preact/hooks';
import type { Space } from '../../shared/model/org.ts';
import { FormFoot, InlineForm, Row, Toggle, useSubmit } from '../settings/controls.tsx';
import { confirm } from '../lib/dialog.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { agents } from '../lib/store.ts';
import { Button, Icon } from '../lib/ui.tsx';
import { activeSpaces } from './org-state.ts';

const NEW = 'new';
/** What "private" does that the person notices – the switch of a new space and the form of a private one say it alike. */
const PRIVATE_HINT = 'Agents outside it can\'t search work from chats started in it, or from older chats where one of its agents is the only agent. Other older chats stay searchable. Which people can use it is set on each person\'s page.';

function NameField(props: { value: string; onInput: (value: string) => void; onEnter: () => void; focus?: boolean }) {
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => { if (props.focus) field.current?.focus(); }, []);
  return (
    <input ref={field} class="set-input" aria-label="Name of the space" placeholder="Name" maxLength={80} value={props.value}
      onInput={(event) => props.onInput(event.currentTarget.value)}
      onKeyDown={(event) => { if (event.key === 'Enter' && !event.isComposing) { event.preventDefault(); props.onEnter(); } }} />
  );
}

function NewSpace({ onClose }: { onClose: () => void }) {
  const form = useSubmit();
  const [name, setName] = useState('');
  const [own, setOwn] = useState(true);
  const create = () => {
    if (!name.trim()) return;
    void form.submit(async () => { await rpc.call('spaces.save', { name: name.trim(), kind: own ? 'private' : 'custom' }); onClose(); });
  };
  return (
    <InlineForm open onClose={onClose} title="New space">
      <NameField value={name} onInput={setName} onEnter={create} focus />
      <Row label="Private" hint={PRIVATE_HINT}><Toggle label="Private" checked={own} onChange={setOwn} /></Row>
      <FormFoot form={form} label="Create" disabled={!name.trim()} onSubmit={create} onCancel={onClose} />
    </InlineForm>
  );
}

function EditSpace({ space, onClose }: { space: Space; onClose: () => void }) {
  const form = useSubmit();
  const [name, setName] = useState(space.name);
  const own = space.kind === 'private';
  const inside = agents.value.filter((agent) => agent.spaceId === space.id && agent.archivedAt === undefined).map((agent) => agent.name);
  const save = () => {
    const next = name.trim();
    if (!next) return;
    if (next === space.name) { onClose(); return; }
    void form.submit(async () => { await rpc.call('spaces.save', { id: space.id, name: next }); onClose(); });
  };
  const archive = async () => {
    const stays = !inside.length ? '' : own ? 'Its agents keep working and stay private. ' : 'Its agents keep working, without a space. ';
    if (!(await confirm({ title: `Archive ${space.name}?`, body: `${stays}You can't bring the space back.`, confirmLabel: 'Archive', danger: true }))) return;
    void form.submit(async () => { await rpc.call('spaces.archive', { id: space.id }); onClose(); });
  };
  return (
    <InlineForm open onClose={onClose}>
      <NameField value={name} onInput={setName} onEnter={save} />
      <p class="team-space-note">{inside.length ? `In it: ${inside.join(', ')}` : 'No agent in it yet. Choose this space on an agent\'s page.'}</p>
      {own && <p class="team-space-note">Private. {PRIVATE_HINT}</p>}
      <FormFoot form={form} label="Save" disabled={!name.trim()} onSubmit={save} onCancel={onClose}>
        {can('spaces.archive') && <Button variant="ghost" class="team-space-archive" disabled={form.busy} onClick={() => void archive()}>Archive</Button>}
      </FormFoot>
    </InlineForm>
  );
}

export function Spaces({ query }: { query: string }) {
  const [open, setOpen] = useState<string>();
  if (!can('spaces.save')) return null;
  const list = activeSpaces();
  if (query && !'spaces'.includes(query) && !list.some((space) => space.name.toLowerCase().includes(query))) return null;
  const current = list.find((space) => space.id === open);
  const toggle = (id: string) => setOpen(open === id ? undefined : id);
  const close = () => setOpen(undefined);
  return (
    <section class="team-spaces" aria-label="Spaces">
      <h3 class="team-spaces-title">Spaces</h3>
      <div class="team-spaces-list">
        {list.map((space) => (
          <button key={space.id} type="button" class="chip team-space" aria-expanded={open === space.id} onClick={() => toggle(space.id)}>
            {space.kind === 'private' && <Icon name="lock-simple" size={13} title="Private" />}
            <span class="chip-label">{space.name}</span>
          </button>
        ))}
        <button type="button" class="chip team-space" aria-expanded={open === NEW} onClick={() => toggle(NEW)}>
          <Icon name="plus" size={13} />
          <span class="chip-label">New space</span>
        </button>
      </div>
      {open === NEW && <NewSpace onClose={close} />}
      {current && <EditSpace key={current.id} space={current} onClose={close} />}
    </section>
  );
}
