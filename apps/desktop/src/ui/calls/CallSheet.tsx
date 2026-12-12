// Calls rebuilt (DESIGN 07.12.2026 §2.1, owner 07.12.2026: "in a chat the call icon opens a call sheet: one more tap calls
// everyone in this chat, or switch to calling anyone from the whole system"): the call sheet. On a phone a bottom sheet
// whose main button sits at the bottom, where the thumb already is (calling stays two taps on the same spot); on a PC a
// 360 px popover under the call cell, Enter = the main button, Esc closes. Inside: the faces of whom it calls, the Luna
// line when more than one agent would hear it, the members as rows to pick (an agent's ⓘ says what it does now, a
// person's row says their devices ring), the Whole system switch with its search (agents first, then people), the audio
// line and the engine line (which voice, whether it costs), and the main button ("Call Ava", "Call everyone here",
// "Call 2", "Call everyone"). A private 1:1 has nothing to pick: only "Call <name>", the audio and engine lines and the
// main button. The same body without the main button is + Add in a running call (AddSheet.tsx).
// Owns: the sheet's frame (bottom sheet / popover), its body and what the main button starts. Never: the rules of who
// and which label (call-sheet-model.ts), the call's audio (the chat header's start).

import type { ComponentChildren } from 'preact';
import { createPortal } from 'preact/compat';
import { useEffect, useMemo, useRef, useState } from 'preact/hooks';
import type { VoiceEngineId, VoiceEngineOffer } from '../../shared/model/call-live.ts';
import type { ConversationSummary } from '../../shared/model/chat.ts';
import { addBackLayer } from '../lib/back-layers.ts';
import { chatPartner, chatTitle } from '../lib/chat-naming.ts';
import { colleagues, peopleMap } from '../lib/people.ts';
import { Popover } from '../lib/popover.tsx';
import { navigate } from '../lib/router.ts';
import { accounts, activity, agents, isMobile, knownAgentMap } from '../lib/store.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { AudioPicker } from './AudioPicker.tsx';
import { demo, liveInChat, loadEngines, pickedEngine, pickEngine, startScoped } from './call-live-store.ts';
import { chosenEngine, lunaLine, mainButtonLabel, namesLine, offeredMembers, privateChat, sheetEngines, startParams, type SheetMember } from './call-sheet-model.ts';
import { EngineLine } from './EngineLine.tsx';
import { Face } from './Roster.tsx';

// ------------------------------------------------------------------ the frame

/** A bottom sheet on a phone, a popover under `anchor` on a PC. */
export function SheetFrame(props: { open: boolean; onClose(): void; anchor: HTMLElement | null; label: string; children: ComponentChildren; onEnter?: () => void }) {
  const phone = isMobile.value;
  const close = useRef(props.onClose);
  close.current = props.onClose;
  useEffect(() => (props.open && phone ? addBackLayer({ open: () => true, close: () => close.current() }) : undefined), [props.open, phone]);
  useEffect(() => {
    if (!props.open || !props.onEnter) return;
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      if (event.key === 'Enter' && !event.shiftKey && !target?.closest('button, [role="menu"]')) { event.preventDefault(); props.onEnter?.(); }
      if (event.key === 'Escape' && phone) close.current();
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [props.open, props.onEnter, phone]);
  if (!props.open) return null;
  if (phone) {
    return createPortal(
      <div class="call-sheet-layer">
        <div class="call-sheet-backdrop" onClick={() => close.current()} />
        <section class="call-sheet phone" role="dialog" aria-modal="true" aria-label={props.label}>{props.children}</section>
      </div>,
      document.body,
    );
  }
  return (
    <Popover anchor={props.anchor} open={props.open} onClose={props.onClose} placement="bottom-end" label={props.label} width={360} class="call-sheet pc">
      {props.children}
    </Popover>
  );
}

// ------------------------------------------------------------------ members

/** What an agent does now, for its ⓘ: the live call's Digest line, else its running work. */
function busyOf(agentId: string, conversationId: string | undefined): string | undefined {
  const live = conversationId ? liveInChat(conversationId)?.agents.find((agent) => agent.agentId === agentId) : undefined;
  if (live?.doing) return `busy · ${live.doing}`;
  const run = activity.value.find((entry) => entry.agentId === agentId);
  return run ? `busy · ${run.step ?? run.note ?? 'working'}` : undefined;
}

function agentRow(agentId: string, conversationId?: string): SheetMember | undefined {
  const agent = knownAgentMap.value.get(agentId);
  if (!agent) return undefined;
  const busy = busyOf(agentId, conversationId);
  return { id: agentId, kind: 'agent', name: agent.name, role: agent.role, ...(busy ? { busy } : {}) };
}

function personRow(personId: string): SheetMember | undefined {
  const person = peopleMap.value.get(personId);
  return person ? { id: personId, kind: 'person', name: person.name, role: person.title, devices: 'their devices ring' } : undefined;
}

/** The chat's members other than the person using the sheet. */
export function chatMembers(chat: ConversationSummary | undefined): SheetMember[] {
  if (!chat) return [];
  return chat.members.filter((member) => !member.leftAt && member.memberId !== 'human')
    .map((member) => (member.kind === 'agent' ? agentRow(member.memberId, chat.id) : personRow(member.memberId)))
    .filter((row): row is SheetMember => !!row);
}

/** Every agent and person of the company. */
export function systemMembers(): SheetMember[] {
  return [
    ...agents.value.map((agent) => agentRow(agent.id)).filter((row): row is SheetMember => !!row),
    ...colleagues().map((person) => personRow(person.id)).filter((row): row is SheetMember => !!row),
  ];
}

/** One row: face, name, role (or what it does now), and the pick mark or an action. */
export function MemberRow(props: { member: SheetMember; picked?: boolean; onTap(): void; action?: string }) {
  const { member } = props;
  return (
    <li>
      <button type="button" class="call-member" role={props.action ? undefined : 'checkbox'} aria-checked={props.action ? undefined : !!props.picked} data-kind={member.kind} onClick={props.onTap}>
        {!props.action && <span class={`call-pick${props.picked ? ' on' : ''}`} aria-hidden="true">{props.picked && <Icon name="check" size={12} />}</span>}
        <Face agentId={member.id} name={member.name} size={30} />
        <span class="call-member-words">
          <span class="call-member-name">{member.name}{member.kind === 'person' && <span class="muted"> (person)</span>}</span>
          <span class="call-member-role muted">{member.role}{member.devices ? ` · ${member.devices}` : ''}</span>
        </span>
        {member.busy && <span class="call-member-busy" title={member.busy}><Icon name="info" size={14} /> {member.busy}</span>}
        {props.action && <span class="call-member-action">{props.action}</span>}
      </button>
    </li>
  );
}

/** The list with the Whole system switch and its search. */
export function MemberList(props: { chat: SheetMember[]; wholeSystem: boolean; onWholeSystem(on: boolean): void; children: (rows: SheetMember[]) => ComponentChildren; canSwitch?: boolean }) {
  const [query, setQuery] = useState('');
  const rows = offeredMembers({ chat: props.chat, system: props.wholeSystem ? systemMembers() : [], wholeSystem: props.wholeSystem, query });
  return (
    <>
      <div class="call-scope-row">
        {props.canSwitch !== false && (
          <button type="button" class="call-scope-switch" role="switch" aria-checked={props.wholeSystem} onClick={() => props.onWholeSystem(!props.wholeSystem)}>
            <span class="call-switch-track" aria-hidden="true"><span class="call-switch-knob" /></span> Whole system
          </button>
        )}
        {props.wholeSystem && <input class="call-search" type="search" placeholder="Search" aria-label="Search agents and people" value={query} onInput={(event) => setQuery((event.target as HTMLInputElement).value)} />}
      </div>
      <ul class="call-members" aria-label={props.wholeSystem ? 'Everyone in the company' : 'In this chat'}>
        {props.children(rows)}
        {!rows.length && <li class="muted call-members-empty">{props.wholeSystem ? 'Nobody matches.' : 'Nobody else is in this chat.'}</li>}
      </ul>
    </>
  );
}

// ------------------------------------------------------------------ the sheet

export interface CallSheetProps {
  open: boolean;
  onClose(): void;
  anchor: HTMLElement | null;
  /** The chat the sheet opened in; none: the Calls page (Whole system, nothing picked). */
  chat?: ConversationSummary;
  wholeSystem?: boolean;
  onStarted?: (chatId: string) => void;
}

export function CallSheet(props: CallSheetProps) {
  const { chat } = props;
  const [whole, setWhole] = useState(!!props.wholeSystem || !chat);
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [engines, setEngines] = useState<{ list: VoiceEngineOffer[]; auto?: VoiceEngineId; note?: string }>({ list: [] });
  const enginePick = pickedEngine(); // the setting voice.engine (Settings → Calls shows the same one)
  useEffect(() => {
    if (!props.open) return;
    setWhole(!!props.wholeSystem || !chat); setPicked([]);
    void loadEngines(chat?.id ?? '').then((answer) => setEngines({ list: answer.engines, auto: answer.auto, note: answer.note }));
  }, [props.open, chat?.id]);
  const members = useMemo(() => chatMembers(chat), [chat, knownAgentMap.value, activity.value]);
  const partner = chat ? chatPartner(chat) : undefined;
  const nameOf = (id: string) => knownAgentMap.value.get(id)?.name ?? peopleMap.value.get(id)?.name ?? id;
  const solo = privateChat(chat) && partner ? nameOf(partner.memberId) : undefined; // a private 1:1: nothing to pick
  const direct = solo ?? (partner?.kind === 'agent' ? knownAgentMap.value.get(partner.memberId)?.name : undefined);
  const label = mainButtonLabel({ direct, wholeSystem: whole, picked: picked.map(nameOf) });
  const agentsReached = whole ? agents.value.length : members.filter((member) => member.kind === 'agent').length;
  const luna = lunaLine({ agents: agentsReached, wholeSystem: whole, picked: picked.length });
  const faces = picked.length ? picked : (whole || solo ? [] : members.map((member) => member.id));
  const offers = sheetEngines(engines.list, accounts.value);
  const engine = chosenEngine(offers, engines.auto, enginePick);
  const toggle = (id: string) => setPicked(picked.includes(id) ? picked.filter((entry) => entry !== id) : [...picked, id]);
  const start = () => {
    if (busy) return;
    const params = startParams({ conversationId: chat?.id ?? '', wholeSystem: whole, picked });
    setBusy(true);
    void startScoped(params)
      .then((home) => { props.onClose(); if (home && props.onStarted) props.onStarted(home); else if (home && home !== chat?.id) navigate({ view: 'chat', id: home }); })
      .catch((error: unknown) => toastError(error, 'Call not started'))
      .finally(() => setBusy(false));
  };
  return (
    <SheetFrame open={props.open} onClose={props.onClose} anchor={props.anchor} label="Call" onEnter={start}>
      <header class="call-sheet-head">
        <strong>{solo ? label : <>Call{chat && !whole ? <span class="muted"> · {chatTitle(chat)}</span> : null}</>}</strong>
        <button type="button" class="icon-button small" aria-label="Close" onClick={props.onClose}><Icon name="x" size={16} /></button>
      </header>
      {faces.length > 0 && (
        <div class="call-sheet-faces">
          <span class="call-face-stack">{faces.slice(0, 5).map((id) => <Face key={id} agentId={id} name={nameOf(id)} size={36} />)}</span>
          <span class="call-faces-names">{namesLine(faces.map(nameOf))}</span>
        </div>
      )}
      {luna && <p class="call-luna-line"><Icon name="sparkle" size={14} /> {luna}</p>}
      {!solo && (
        <MemberList chat={members} wholeSystem={whole} onWholeSystem={(on) => { setWhole(on); setPicked([]); }}>
          {(rows) => rows.map((member) => <MemberRow key={member.id} member={member} picked={picked.includes(member.id)} onTap={() => toggle(member.id)} />)}
        </MemberList>
      )}
      <div class="call-sheet-lines">
        <AudioPicker />
        <EngineLine engines={offers} chosen={engine} auto={engines.auto} onPick={pickEngine} isAuto={!enginePick} />
        {engines.note && <p class="call-sheet-note muted" role="status">{engines.note}</p>}
      </div>
      <button type="button" class="button primary call-main" disabled={busy || (!whole && !members.length && !picked.length)} aria-busy={busy} data-scope={picked.length ? 'pick' : whole ? 'system' : 'chat'} onClick={start}>
        <Icon name="phone" size={18} /> {label}
      </button>
      {demo && <p class="muted call-demo-note">Demo call – nothing rings.</p>}
    </SheetFrame>
  );
}
