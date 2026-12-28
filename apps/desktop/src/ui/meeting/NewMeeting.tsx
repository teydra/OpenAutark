// "Create meeting" (calls/CallsPage.tsx, for the group whose New was tapped; RoomVisibility.tsx, with the name filled in): the meeting's name, who it is for – everyone in the company, or only the people
// and agents ticked here –, when it has one its start and length, and, when it is held elsewhere, its own Google Meet,
// Teams or Zoom link (CEO wish C35); then the new meeting's screen opens. Everything else is set inside the meeting.
// Owns: this form. Never: changes a meeting that is there (MeetingSettings.tsx).

import { signal } from '@preact/signals';
import { useLayoutEffect, useRef, useState } from 'preact/hooks';
import { OUTSIDE_LINK_HELP, outsideLinkOf } from '../../shared/model/meeting-addresses.ts';
import type { MeetingAccess } from '../../shared/model/meeting.ts';
import { Panel, PanelActions } from '../lib/panel.tsx';
import { colleagues } from '../lib/people.ts';
import { rpc } from '../lib/rpc.ts';
import { agents, upsertChat } from '../lib/store.ts';
import { AgentAvatar } from '../lib/ui.tsx';
import { DEFAULT_MINUTES, lengthOptions, whenFromInput } from './meeting-time.ts';
import { openMeeting } from './open-meeting.ts';

/** What the form was opened with: who the meeting is for, and a name it takes over. Set again while it is open, the form follows. False while closed. */
export const newMeeting = signal<false | { access: MeetingAccess; title?: string }>(false);

const WHO: ReadonlyArray<{ value: MeetingAccess; label: string; hint: string }> = [
  { value: 'company', label: 'Everyone in the company', hint: 'Any colleague or agent can join' },
  { value: 'restricted', label: 'Only invited', hint: 'Only the people and agents you pick can see it and join' },
];

/** Who is invited: the company's people and agents, found by name, each ticked or not. */
function Invitees(props: { picked: readonly string[]; onToggle: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const rows = [
    ...colleagues().filter((person) => person.status === 'active').map((person) => ({ id: person.id, name: person.name, about: person.title || 'Person' })),
    ...agents.value.filter((agent) => !agent.archivedAt).map((agent) => ({ id: agent.id, name: agent.name, about: agent.role || agent.team || 'Agent' }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  ];
  const shown = rows.filter((row) => !q || `${row.name} ${row.about}`.toLowerCase().includes(q));
  const names = rows.filter((row) => props.picked.includes(row.id)).map((row) => row.name);
  return (
    <div class="new-meeting-people">
      <input class="input" type="search" placeholder="Search people and agents" aria-label="Search people and agents" value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault(); // Enter here picks; it never creates the meeting
          if (q && shown[0]) { props.onToggle(shown[0].id); setQuery(''); }
        }} />
      <ul class="new-meeting-list" aria-label="People and agents">
        {shown.map((row) => (
          <li key={row.id}>
            <label class="menu-item">
              <AgentAvatar agentId={row.id} size={26} />
              <span class="menu-label"><span>{row.name}</span><small>{row.about}</small></span>
              <input type="checkbox" checked={props.picked.includes(row.id)} onChange={() => props.onToggle(row.id)} />
            </label>
          </li>
        ))}
        {!shown.length && <li class="empty-state">{q ? 'No matches' : 'Nobody to invite yet'}</li>}
      </ul>
      <p class="muted new-meeting-invited" role="status">{names.length ? `Invited: ${names.join(', ')}` : 'Nobody picked yet. You can add people later.'}</p>
    </div>
  );
}

export function NewMeeting() {
  const given = newMeeting.value || undefined;
  const [title, setTitle] = useState(given?.title ?? '');
  const [access, setAccess] = useState<MeetingAccess>(given?.access ?? 'company');
  useLayoutEffect(() => { // on a PC the list stays beside the open form: another New there changes who it is for, and what is typed stays
    if (!given) return;
    setAccess(given.access);
    if (given.title) setTitle(given.title);
  }, [given]);
  const [picked, setPicked] = useState<string[]>([]);
  const [typed, setTyped] = useState('');
  const [badLink, setBadLink] = useState(false);
  const [problem, setProblem] = useState('');
  const [busy, setBusy] = useState(false);
  const [start, setStart] = useState('');
  const [minutes, setMinutes] = useState(DEFAULT_MINUTES);
  const startField = useRef<HTMLInputElement>(null);
  const close = () => { newMeeting.value = false; };
  const toggle = (id: string) => setPicked((now) => (now.includes(id) ? now.filter((one) => one !== id) : [...now, id]));
  const create = async () => {
    if (!title.trim() || busy) return;
    const outsideLink = outsideLinkOf(typed);
    if (typed.trim() && !outsideLink) { setBadLink(true); return; }
    if (startField.current?.validity.badInput) { setProblem('Finish the start time or clear it'); return; } // half typed reads as empty
    const when = whenFromInput(start, minutes);
    setProblem('');
    setBusy(true);
    const agentIds = picked.filter((id) => agents.value.some((agent) => agent.id === id));
    const people = picked.filter((id) => !agentIds.includes(id));
    const who = access === 'company' ? { access, agentIds: [] } : { access, agentIds, ...(people.length ? { people } : {}) };
    try {
      const chat = await rpc.call('chats.create', { title: title.trim(), ...who, ...(outsideLink ? { outsideLink } : {}), ...(when ? { when } : {}) });
      const summary = await rpc.call('chats.get', { id: chat.id }).catch(() => null);
      if (summary) upsertChat(summary);
      close();
      openMeeting(chat.id);
    } catch (error) {
      setProblem(error instanceof Error ? error.message : 'Meeting could not be created');
      setBusy(false);
    }
  };
  return (
    <Panel open raiseOn={given} onClose={close} title="Create meeting">
      <form id="new-meeting" class="new-meeting-form" onSubmit={(event) => { event.preventDefault(); void create(); }}>
        <label class="field-label" for="new-meeting-name">Meeting name</label>
        <input id="new-meeting-name" class="input" maxLength={120} autoFocus value={title} onInput={(event) => setTitle(event.currentTarget.value)} />
        <span class="field-label" id="new-meeting-who">Who it is for</span>
        <div class="dialog-choices" role="radiogroup" aria-labelledby="new-meeting-who">
          {WHO.map((choice) => (
            <label key={choice.value} class={`dialog-choice${access === choice.value ? ' on' : ''}`}>
              <input type="radio" name="new-meeting-who" value={choice.value} checked={access === choice.value} onChange={() => setAccess(choice.value)} />
              <span class="dialog-choice-text"><span>{choice.label}</span><small>{choice.hint}</small></span>
            </label>
          ))}
        </div>
        {access === 'restricted' && <Invitees picked={picked} onToggle={toggle} />}
        <label class="field-label" for="new-meeting-start">Start (optional)</label>
        <input id="new-meeting-start" ref={startField} class="input" type="datetime-local" value={start} onInput={(event) => { setStart(event.currentTarget.value); setProblem(''); }} />
        {start && (
          <>
            <label class="field-label" for="new-meeting-length">Length</label>
            <select id="new-meeting-length" class="input" value={String(minutes)} onChange={(event) => setMinutes(Number(event.currentTarget.value))}>
              {lengthOptions(minutes).map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
            </select>
          </>
        )}
        <label class="field-label" for="new-meeting-link">Google Meet, Teams, Zoom or Riverside link (optional)</label>
        <input id="new-meeting-link" class="input" placeholder="Link, Meet code or Zoom number" value={typed} aria-invalid={badLink} onInput={(event) => { setTyped(event.currentTarget.value); setBadLink(false); }} />
        {badLink && <p class="new-meeting-problem" role="alert">{OUTSIDE_LINK_HELP}</p>}
        <PanelActions message={problem}>
          <button type="button" class="button secondary" onClick={close}>Cancel</button>
          <button form="new-meeting" type="submit" class="button primary" disabled={!title.trim() || busy}>Create</button>
        </PanelActions>
      </form>
    </Panel>
  );
}
