// Calls rebuilt (DESIGN 07.12.2026 §2.4 "+ Add", owner: "in a call add people/agents by tapping them"): the call sheet's list
// in a running call, without its main button. A tap acts at once: an agent listening in the background comes in (Bring
// in), another agent is added (calls.invite – it joins the call), a person's devices ring; whoever is already in says so.
// This chat's members, or with Whole system everyone in the company.
// Owns: the + Add sheet. Never: decides whether an agent may join (the runtime).

import { useState } from 'preact/hooks';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { conversationMap } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { invite, setRole } from './call-live-store.ts';
import type { SheetMember } from './call-sheet-model.ts';
import { chatMembers, MemberList, MemberRow, SheetFrame } from './CallSheet.tsx';

/** What a tap on `member` does in this call, and the word on its row. */
function actionOf(state: CallLiveState, member: SheetMember): { label: string; run?: () => void } {
  if (member.kind === 'person') {
    const person = state.people.find((entry) => entry.id === member.id);
    if (person?.state === 'in') return { label: 'In the call' };
    if (person?.state === 'ringing') return { label: 'Ringing…' };
    return { label: 'Ring', run: () => invite(state.callId, { people: [member.id] }) };
  }
  const agent = state.agents.find((entry) => entry.agentId === member.id);
  if (agent?.role === 'in') return { label: 'In the call' };
  if (agent?.role === 'listening' || agent?.role === 'knocking') return { label: agent.role === 'knocking' ? 'Let in' : 'Bring in', run: () => setRole(state.callId, member.id, 'in') };
  return { label: 'Add', run: () => invite(state.callId, { agents: [member.id] }) };
}

export function AddSheet(props: { state: CallLiveState; open: boolean; onClose(): void; anchor: HTMLElement | null }) {
  const [whole, setWhole] = useState(false);
  const chat = conversationMap.value.get(props.state.conversationId);
  const members = chatMembers(chat);
  return (
    <SheetFrame open={props.open} onClose={props.onClose} anchor={props.anchor} label="Add to the call">
      <header class="call-sheet-head">
        <strong>Add to the call</strong>
        <button type="button" class="icon-button small" aria-label="Close" onClick={props.onClose}><Icon name="x" size={16} /></button>
      </header>
      <MemberList chat={members} wholeSystem={whole} onWholeSystem={setWhole}>
        {(rows) => rows.map((member) => {
          const action = actionOf(props.state, member);
          return <MemberRow key={member.id} member={member} action={action.label} onTap={() => action.run?.()} />;
        })}
      </MemberList>
    </SheetFrame>
  );
}
