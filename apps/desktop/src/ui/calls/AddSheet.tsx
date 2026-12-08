// Calls rebuilt (DESIGN 07.12.2026 §2.4 "+ Add", owner: "in a call add people/agents by tapping them"): the call sheet's list
// in a running call, without its main button. A tap acts at once: an agent listening in the background comes in (Bring
// in), another agent is added (calls.invite – it joins the call), a person's devices ring; whoever is already in says so.
// This chat's members, or with Whole system everyone in the company. A call in a private 1:1 stays between the two (review
// 07.12.2026: the runtime refuses everyone else), so there is no Whole system there, only one line saying what to do instead.
// Owns: the + Add sheet. Never: decides whether an agent may join (the runtime).

import { useState } from 'preact/hooks';
import type { CallLiveState } from '../../shared/model/call-live.ts';
import { conversationMap } from '../lib/store.ts';
import { Icon } from '../lib/ui.tsx';
import { invite, setRole } from './call-live-store.ts';
import { addRow, privateChat, type SheetMember } from './call-sheet-model.ts';
import { chatMembers, MemberList, MemberRow, SheetFrame } from './CallSheet.tsx';

export function AddSheet(props: { state: CallLiveState; open: boolean; onClose(): void; anchor: HTMLElement | null }) {
  const [whole, setWhole] = useState(false);
  const chat = conversationMap.value.get(props.state.conversationId);
  const members = chatMembers(chat);
  const direct = privateChat(chat);
  const inChat = new Set((chat?.members ?? []).filter((member) => !member.leftAt).map((member) => member.memberId));
  const run = (member: SheetMember, tap: 'in' | 'invite') => {
    if (tap === 'in') setRole(props.state.callId, member.id, 'in');
    else invite(props.state.callId, member.kind === 'person' ? { people: [member.id] } : { agents: [member.id] });
  };
  return (
    <SheetFrame open={props.open} onClose={props.onClose} anchor={props.anchor} label="Add to the call">
      <header class="call-sheet-head">
        <strong>Add to the call</strong>
        <button type="button" class="icon-button small" aria-label="Close" onClick={props.onClose}><Icon name="x" size={16} /></button>
      </header>
      <MemberList chat={members} wholeSystem={whole && !direct} onWholeSystem={setWhole} canSwitch={!direct}>
        {(rows) => rows.map((member) => {
          const row = addRow(props.state, member, inChat);
          return <MemberRow key={member.id} member={member} action={row.label} onTap={() => { if (row.tap) run(member, row.tap); }} />;
        })}
      </MemberList>
      {direct && <p class="call-sheet-note">This is a private 1:1 call. To add others, start a group call.</p>}
      {!direct && whole && <p class="call-sheet-note">An agent you add also joins this chat. A person must be in the chat first.</p>}
    </SheetFrame>
  );
}
