// Settings › Scheduled (owner 21.11.2026: "ein Bereich in den Einstellungen, wo man alle automatischen Chatnachrichten
// verwalten kann – die immer wiederkommen oder einmal kommen – ändern, Texte umschreiben, alles bearbeiten, löschen und neue
// hinzufügen. Da wählt man den Chat aus."). The person's own scheduled messages, one group per chat
// (tasks/schedule-edit.ts); what an agent set up for itself stands on that agent's page (team/AgentDetails.tsx), where the
// person can step in with the same editor. A row: the text, then the rule in words when it repeats, the next run or its
// state (tasks/schedule-state.ts) and the level; on the right a switch (on = it runs, off = paused), Edit and Delete in
// fixed cells – the same three in the row's right-click menu, which alone also has "Duplicate…" (a new message filled from
// this one; messages only). Edit, Duplicate and "New message" open ScheduleDialog.tsx. The list is
// the shared schedules signal (tasks/schedules.ts), kept fresh by schedule.upserted / schedule.removed, so a change from a
// chat or another PC shows here. `rowHint` is shared with the agent page.
// Owns: this page. Never: builds specs or holds its own copy of the schedules.

import { useEffect, useState } from 'preact/hooks';
import type { Schedule } from '../../shared/model/tasks.ts';
import { HUMAN_ID } from '../../shared/ids.ts';
import { ScheduleTiming } from '../tasks/ScheduleTiming.tsx';
import { localZone } from '../chat/composer/schedule-mode.ts';
import { repeats, ruleLine } from '../chat/composer/schedule-rule.ts';
import { chatTitle } from '../lib/chat-naming.ts';
import { plainPreview } from '../lib/format.ts';
import type { MenuSection } from '../lib/popover.tsx';
import { rpc } from '../lib/rpc.ts';
import { can } from '../lib/session.ts';
import { conversations } from '../lib/store.ts';
import { confirm } from '../lib/ui.tsx';
import { groupByChat, levelOf, scheduleText } from '../tasks/schedule-edit.ts';
import { ensureSchedules, schedules, schedulesLoaded } from '../tasks/schedules.ts';
import { act, Group, Row, Toggle } from './controls.tsx';
import { ScheduleDialog, type ScheduleTarget } from './ScheduleDialog.tsx';

const LEVEL_TEXT = { normal: '', important: 'Important', silent: 'Silent' } as const;

function chatName(conversationId: string | undefined): string {
  const chat = conversationId ? conversations.value.find((entry) => entry.id === conversationId) : undefined;
  return chat ? chatTitle(chat) : 'Other chat';
}

/** Row details shared with the agent page: where, the rule, the level and the run times. */
export function rowHint(schedule: Schedule, where: boolean) {
  const description = [
    where && (schedule.kind === 'reminder' ? 'Reminder' : `In ${chatName(schedule.conversationId)}`),
    (repeats(schedule.spec) || schedule.spec.watch) && ruleLine(schedule.spec, { tz: schedule.spec.tz || localZone() }),
    schedule.kind === 'message' && LEVEL_TEXT[levelOf(schedule)],
  ].filter(Boolean).join(' · ');
  return <>{description && <div>{description}</div>}<ScheduleTiming schedule={schedule} /></>;
}

function ScheduleRow(props: { schedule: Schedule; onEdit: () => void; onDuplicate: () => void }) {
  const { schedule } = props;
  const setActive = (active: boolean) => void act(() => rpc.call('schedules.update', { id: schedule.id, active }), active ? 'Could not resume' : 'Could not pause');
  const remove = async () => {
    if (!await confirm({ title: 'Delete schedule?', body: plainPreview(scheduleText(schedule), 120), confirmLabel: 'Delete', danger: true })) return;
    await act(() => rpc.call('schedules.delete', { id: schedule.id }), 'Could not delete');
  };
  const menu = (): MenuSection[] => [{ items: [
    ...(can('schedules.update') ? [{ label: schedule.active ? 'Pause' : 'Resume', onSelect: () => setActive(!schedule.active) }, { label: 'Edit', onSelect: props.onEdit }] : []),
    ...(can('messages.schedule') && schedule.kind === 'message' ? [{ label: 'Duplicate…', onSelect: props.onDuplicate }] : []),
    ...(can('schedules.delete') ? [{ label: 'Delete', danger: true, onSelect: () => void remove() }] : []),
  ] }];
  return (
    <Row label={plainPreview(scheduleText(schedule), 120)} hint={rowHint(schedule, false)} menu={menu} class={schedule.active ? undefined : 'scheduled-off'}>
      <Toggle checked={schedule.active} label={schedule.active ? 'Pause' : 'Resume'} disabled={!can('schedules.update')} onChange={setActive} />
      {can('schedules.update') && <button type="button" class="button ghost small" aria-haspopup="dialog" onClick={props.onEdit}>Edit</button>}
      {can('schedules.delete') && <button type="button" class="button ghost small" onClick={() => void remove()}>Delete</button>}
    </Row>
  );
}

export function ScheduledPage() {
  useEffect(() => ensureSchedules(), []);
  const [editing, setEditing] = useState<ScheduleTarget | null>(null);
  const groups = groupByChat(schedules.value.filter((schedule) => schedule.ownerId === HUMAN_ID));
  return (
    <>
      <Group title="Yours" id="settings-scheduled" hint="Messages you set to go out later – once or on repeat – by chat"
        actions={can('messages.schedule') && <button type="button" class="button ghost small" aria-haspopup="dialog" onClick={() => setEditing('new')}>New message</button>}>
        {!schedulesLoaded.value && <Row label="Loading…" reserve />}
        {schedulesLoaded.value && !groups.length && <Row label="Nothing scheduled" hint="New message sets one up – or Schedule… in a chat's composer" reserve />}
      </Group>
      {groups.map((group) => (
        <Group key={group.conversationId ?? 'none'} title={chatName(group.conversationId)}>
          {group.schedules.map((schedule) => <ScheduleRow key={schedule.id} schedule={schedule} onEdit={() => setEditing(schedule)} onDuplicate={() => setEditing({ copyOf: schedule })} />)}
        </Group>
      ))}
      <ScheduleDialog target={editing} onClose={() => setEditing(null)} />
    </>
  );
}
