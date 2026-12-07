// The quest column of the Tasks page (the sidebar on a computer; owner 19.11.2026: "dann wären das verschiedene To-dos
// drin gewesen"; rebuild tasks P5, 30.11.2026: "task" and "parts" on screen): its header – "Tasks" – then "With you": the open tasks with parts that hold the person's open
// parts, with their count; "Other": the person's tasks that are no part of another (a click narrows Needs you and Yours
// to them, again shows all); "AI only": tasks with parts where only agents or colleagues have open parts, with theirs.
// Each has its colour from its id; a click opens it (04.12.2026: its chat – jump.ts openTask; marked while it or one of its
// parts is open), a right-click its menu (task-menu.ts: Rename…, Give to…, Done, Drop, Delete). At the end the connected calendars (on/off each) and "Connect a calendar…" (the
// AI connects it). The header's "Tasks" has the page's title size (tasks-page.css .quest-nav-head).
// 04.12.2026: the owner removed the "+" and the "New task with parts" menu item; the receiver decides whether a line needs parts.
// Owns: this column. Never: the lists' rules (page-model.ts) or header markup (lib/header.tsx).

import { t } from '../lib/i18n.ts';
import { useEffect } from 'preact/hooks';
import type { CalendarSource } from '../../shared/model/calendar.ts';
import type { HeaderProps } from '../lib/header.tsx';
import { useContextMenu } from '../lib/context-menu.tsx';
import type { MenuSection } from '../lib/popover.tsx';
import { shownConversationId } from '../lib/store.ts';
import { Toggle } from '../settings/controls.tsx';
import { connectCalendarRequest, setUpWithAi } from '../team/set-up-with-ai.ts';
import { setSourceVisible, sources, watchSources } from './calendar-sources.ts';
import { openTask } from './jump.ts';
import { taskIndex } from './page-data.ts';
import { questLines, type QuestLine } from './page-model.ts';
import { otherOnly } from './page-state.ts';
import { taskMenu } from './task-menu.ts';
import { asView } from './work-model.ts';

/** The quest column's header data: "Tasks". */
export function questNavHeader(): HeaderProps {
  return { title: t('tasks.tasks'), class: 'quest-nav-head' };
}

const connect = () => void setUpWithAi(connectCalendarRequest());
const connectItem = () => ({ label: t('tasks.connectCalendar'), onSelect: connect });

function sourceMenu(source: CalendarSource): MenuSection[] {
  const needs = source.status === 'reconnect' || source.status === 'error';
  return [{ items: [...(needs ? [{ label: t('tasks.reconnect'), onSelect: () => void setUpWithAi(`Reconnect the calendar "${source.label}" to the Tasks page. `) }] : []), connectItem()] }];
}

const STATUS: Partial<Record<CalendarSource['status'], string>> = { get error() { return t('tasks.syncError'); }, get reconnect() { return t('tasks.newSignIn'); }, get syncing() { return t('tasks.syncing'); } };

function SourceRow(props: { source: CalendarSource }) {
  const { source } = props;
  const menu = useContextMenu(() => sourceMenu(source));
  return (
    <li class="quest-source" {...menu}>
      <span class="task-dot" style={source.color ? { background: source.color } : undefined} aria-hidden="true" />
      <span class="quest-source-text">{source.label}{STATUS[source.status] && <span class="quest-source-status">{STATUS[source.status]}</span>}</span>
      <Toggle checked={source.visible} label={`Show ${source.label}`} onChange={(visible) => void setSourceVisible(source, visible)} />
    </li>
  );
}

function QuestItem(props: { line: QuestLine; mine: boolean; open: boolean }) {
  const { line } = props;
  const menu = useContextMenu(() => taskMenu(asView(line.quest)));
  return (
    <button type="button" class={`quest-item${props.mine ? '' : ' ai'}`} aria-current={props.open ? 'page' : undefined}
      style={{ '--qc': `var(--wf-c${line.hue})` }} onClick={() => openTask(line.quest.id)} {...menu}>
      <span class="task-dot" aria-hidden="true" />
      <span class="quest-name">{line.quest.title}</span>
      <span class={`quest-count tabular${props.mine ? ' you' : ''}`}>{props.mine ? line.mine : line.open}</span>
    </button>
  );
}

export function QuestNav() {
  useEffect(() => watchSources(), []);
  const lists = questLines(taskIndex.value);
  const open = shownConversationId.value; // the open task's room: the quest itself or the task of an open part
  const menu = useContextMenu(() => [{ items: [connectItem()] }]);
  return (
    <div class="sidebar-section quest-nav" {...menu}>
      <h3 class="quest-label">{t('tasks.withYou')}</h3>
      {lists.withYou.map((line) => <QuestItem key={line.quest.id} line={line} mine open={open === line.quest.id} />)}
      <button type="button" class="quest-item" aria-pressed={otherOnly.value} onClick={() => { otherOnly.value = !otherOnly.value; }}>
        <span class="task-dot" aria-hidden="true" />
        <span class="quest-name">{t('tasks.other')}</span>
        <span class="quest-count tabular">{lists.other}</span>
      </button>
      {lists.aiOnly.length > 0 && <h3 class="quest-label">{t('tasks.aiOnly')}</h3>}
      {lists.aiOnly.map((line) => <QuestItem key={line.quest.id} line={line} mine={false} open={open === line.quest.id} />)}
      {sources.value.length > 0 && (
        <>
          <h3 class="quest-label">{t('tasks.calendars')}</h3>
          <ul class="quest-sources">{sources.value.map((source) => <SourceRow key={source.id} source={source} />)}</ul>
        </>
      )}
      <button type="button" class="sidebar-action" onClick={connect}>{t('tasks.connectCalendar')}</button>
    </div>
  );
}
