// Whom a new task goes to (B-078, owner 06.11.: "vielleicht noch eben beim Plus-Symbol … erweiterte Einstellungen"; rebuild
// tasks P5, plan §2.4, owner's answer Q1 30.11.2026): one chip in the one field's chip row says who gets it – by default the
// person's assistant (shared/model/assistant.ts, the runtime's rule: it does the job or splits and hands it on; "Only me"
// by default while Settings' "AI helps" is off; "You" while the line carries a time the person confirmed – it goes on their
// calendar, tasks/quick.ts). A click opens its menu: the assistant, "Only me" (the person's own to-do:
// they do it, the AI keeps it in view), then "Send to…" – the agents, the managers' branches and the teams
// (center-model.ts recipientGroups) and, in the owner's session, the active people of the organisation (F-52: never on a
// phone or a person's device). A second pick of the same one goes back to the default. A recipient that left (archived
// agent, emptied team, removed person) is no longer offered. recipientSections also builds the task menu's and the
// checklist's lists.
// Owns: the chip, its menu, the section builder and who may be offered. Never: posts or routes itself (the field sends).

import { useRef, useState } from 'preact/hooks';
import type { QuickTaskTarget } from '../../shared/model/task-center.ts';
import type { Person } from '../../shared/model/people.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { ownAssistant } from '../../shared/model/assistant.ts';
import { daySettingsOf } from '../../shared/model/day-settings.ts';
import type { MenuItem, MenuSection } from '../lib/ui.tsx';
import { Icon, Menu } from '../lib/ui.tsx';
import { agents, knownAgentMap, settings } from '../lib/store.ts';
import { people as peopleList } from '../lib/people.ts';
import { isOwner, session } from '../lib/session.ts';
import { lineReceiver, ME_TARGET, recipientGroups, sameTarget, targetLabel } from './center-model.ts';
import type { Recipient } from './center-model.ts';
import type { Line } from './page-state.ts';

const NO_PEOPLE: readonly Person[] = [];

/** The people a quick task may go to on this connection: the owner's own session only (tasks.quickCreate refuses it elsewhere). */
export function recipientPeople(offer: boolean | undefined): readonly Person[] {
  return offer && isOwner() ? peopleList.value : NO_PEOPLE;
}

/** The "Send to…" sections, built when the menu opens. */
export function recipientSections(input: { value: QuickTaskTarget | undefined; onPick: (target: QuickTaskTarget | undefined) => void; people?: boolean }): MenuSection[] {
  const humans = recipientPeople(input.people);
  const groups = recipientGroups(agents.peek(), humans);
  const chosen = input.value && targetLabel(input.value, agents.peek(), humans) !== undefined ? input.value : undefined;
  const item = (recipient: Recipient): MenuItem => ({
    label: recipient.label, hint: recipient.hint, checked: sameTarget(chosen, recipient.target),
    onSelect: () => input.onPick(sameTarget(chosen, recipient.target) ? undefined : recipient.target),
  });
  return [
    { title: 'Send to…', items: groups.agents.map(item) },
    ...(groups.branches.length ? [{ title: 'Manager branches', items: groups.branches.map(item) }] : []),
    ...(groups.teams.length ? [{ title: 'Teams', items: groups.teams.map(item) }] : []),
    ...(groups.people.length ? [{ title: 'People', items: groups.people.map(item) }] : []),
  ].filter((section) => section.items.length > 0);
}

/** The assistant of the person on this connection (the owner's, or a colleague's on their device), when the window knows one. */
export function myAssistant(): { id: string; name: string } | undefined {
  return ownAssistant([...knownAgentMap.value.values()], session.value?.person?.id ?? HUMAN_ID);
}

const aiHelps = (): boolean => daySettingsOf(settings.value ?? undefined).aiHelps;

/** What the field sends for its chip now: a target, or "Only me" (none of both: the assistant). */
export function receiverOf(line: Line): { target?: QuickTaskTarget; onlyMe: boolean } {
  return lineReceiver(line.receiver.value, aiHelps());
}

/**
 * The receiver chip: "→ Mia" (the assistant), "Only me", "→ Ida", "→ Marketing team" – a click opens whom it may go to.
 * `timed`: the line carries a time the person confirmed – nothing picked, it goes on their own calendar ("You").
 */
export function ReceiverChip(props: { line: Line; timed?: boolean }) {
  const { line } = props;
  const ref = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const picked = line.receiver.value;
  const helps = aiHelps();
  const now = lineReceiver(picked, helps);
  const assistant = myAssistant();
  const yours = !now.onlyMe && !now.target && props.timed === true; // the runtime's rule: a confirmed time keeps a line the person's (tasks/quick.ts)
  const unknown = session.value?.kind === 'person' ? 'You' : 'Assistant'; // no assistant of theirs: a colleague's line stays theirs, the owner's goes to the responsible manager
  const label = now.onlyMe ? 'Only me' : now.target ? targetLabel(now.target, agents.value, recipientPeople(true)) ?? unknown : yours ? 'You' : assistant?.name ?? unknown;
  const toAssistant = !now.onlyMe && !yours && (!now.target || (assistant !== undefined && sameTarget(now.target, { kind: 'agent', id: assistant.id })));
  const sections = (): MenuSection[] => [
    { items: [
      ...(assistant ? [{ label: assistant.name, hint: 'Your assistant', description: 'Does it or splits it and hands it on', checked: toAssistant,
        onSelect: () => { line.receiver.value = helps && !props.timed ? undefined : { kind: 'agent', id: assistant.id }; } }] : []),
      { label: 'Only me', icon: 'user' as const, description: 'I do this one; the AI keeps it in view', checked: now.onlyMe,
        onSelect: () => { line.receiver.value = helps ? ME_TARGET : undefined; } },
    ] },
    ...recipientSections({ value: now.target, people: true, onPick: (target) => { line.receiver.value = target; } }),
  ];
  return (
    <>
      <button ref={ref} type="button" class="task-chip to receiver" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}
        title={yours ? 'A line with a time goes on your calendar – pick someone to give it on' : 'Who gets it'}>
        <Icon name={now.onlyMe || yours ? 'user' : 'arrow-right'} size={12} /><span class="task-chip-text">{label}</span><Icon name="caret-down" size={10} />
      </button>
      <Menu anchor={ref.current} open={open} onClose={() => setOpen(false)} placement="bottom-start" width={270} label="Who gets it"
        sections={open ? sections() : []} />
    </>
  );
}
