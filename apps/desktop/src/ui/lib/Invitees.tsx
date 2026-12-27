// Search and choose members for a chat or an invite-only meeting.
// Owns: the list and its filter. Never: changes membership (the form keeps the selection).
import { computed } from '@preact/signals';
import { useState } from 'preact/hooks';
import { colleagues } from './people.ts';
import { agents } from './store.ts';
import { AgentAvatar } from './ui.tsx';

const invitees = computed(() => [
  ...colleagues().filter((person) => person.status === 'active').map((person) => ({ id: person.id, agent: false, name: person.name, about: person.title || 'Person' })),
  ...agents.value.filter((agent) => !agent.archivedAt).map((agent) => ({ id: agent.id, agent: true, name: agent.name, about: agent.role || agent.team || 'Agent' }))
    .sort((a, b) => a.name.localeCompare(b.name)),
]);

// Resolve every pick against the same directory as the picker, never against the search results.
export function chatRecipients(picked: readonly string[]) {
  const agentIds: string[] = [];
  const people: string[] = [];
  for (const id of picked) {
    const row = invitees.value.find((entry) => entry.id === id);
    if (!row) return null;
    (row.agent ? agentIds : people).push(id);
  }
  return { agentIds, people };
}

/** Who is invited: the company's people and agents, found by name, each ticked or not. */
export function Invitees(props: { chat?: boolean; picked: readonly string[]; onToggle: (id: string) => void }) {
  const [query, setQuery] = useState('');
  const q = query.trim().toLowerCase();
  const rows = invitees.value;
  const shown = rows.filter((row) => !q || `${row.name} ${row.about}`.toLowerCase().includes(q));
  const names = rows.filter((row) => props.picked.includes(row.id)).map((row) => row.name);
  return (
    <div class="new-meeting-people">
      <input class="input" type="search" placeholder="Search people and agents" aria-label="Search people and agents" value={query}
        onInput={(event) => setQuery(event.currentTarget.value)}
        onKeyDown={(event) => {
          if (event.key !== 'Enter') return;
          event.preventDefault(); // Enter here picks; it never creates the chat or meeting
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
      <p class="muted new-meeting-invited" role="status">{names.length ? `${props.chat ? 'With' : 'Invited'}: ${names.join(', ')}` : props.chat ? 'Choose one or more people or agents.' : 'Nobody picked yet. You can add people later.'}</p>
    </div>
  );
}
