// Tasks → Watches and the task chat's details. Agent tasks are not the person's to-dos, so use the open tasks, not
// myLists. A watch on a part belongs to that part, not to the whole room. Nothing to watch: no extra heading.
// showWatches() opens them from anywhere (the line in "Who is working").
// Owns: disclosure and controls for one watch. Never: draws a hook token from the ledger or changes the task's state.

import { useEffect, useRef, useState } from 'preact/hooks';
import { isFinished, isPaused, type Task, type TaskWatch, type WatchSource } from '../../shared/model/tasks.ts';
import { navigate } from '../lib/router.ts';
import { rpc } from '../lib/rpc.ts';
import { blockedNote, can } from '../lib/session.ts';
import { agentName } from '../lib/store.ts';
import { taskViews } from '../lib/task-map.ts';
import { pushToast } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { openTask } from './jump.ts';
import { act, attempt } from './page-actions.ts';
import { oneColumn, watchesOpen, watchesWanted } from './page-state.ts';

function watchOf(task: Task) {
  return task.assigneeKind === 'agent' && task.assigneeId && !isFinished(task.status) ? task.ledger.watch : undefined;
}

const watchTasks = (): Task[] => [...taskViews.value.values()].filter(watchOf);
/** How many watches run now (reads the signal). */
export const watchCount = (): number => watchTasks().length;
/** Opens the Tasks page at its watches, unfolded. */
export function showWatches(): void {
  oneColumn.value = 'list';
  watchesOpen.value = true;
  watchesWanted.value = true;
  navigate({ view: 'tasks' });
}

function sourceName(on: WatchSource) {
  return 'page' in on ? 'Web page' : 'folder' in on ? 'Folder' : 'mail' in on ? 'Mail' : 'notification' in on ? 'Notification' : 'Webhook';
}

function summary(task: Task, on: WatchSource) {
  return [agentName(task.assigneeId!), sourceName(on), isPaused(task) && 'Paused'].filter(Boolean).join(' · ');
}

function sourceText(on: WatchSource) {
  if ('page' in on) {
    let site: string;
    try {
      const url = new URL(on.page);
      site = url.origin + url.pathname + (url.search ? '?…' : '');
    } catch { site = 'Web page'; }
    return (on.part ? 'When the value after “' + on.part + '” changes on ' : 'When the text changes on ') + site;
  }
  if ('folder' in on) return 'Files added or changed directly in ' + on.folder;
  if ('mail' in on) {
    const { from, subject } = on.mail;
    return 'New mail' + (from ? ' from “' + from + '”' : '') + (subject ? ' with “' + subject + '” in the subject' : '');
  }
  if ('notification' in on) {
    const { phone, app, from, text } = on.notification;
    return 'New notification' + (app ? ' in “' + app + '”' : '') + (from ? ' from “' + from + '”' : '')
      + (text ? ' containing “' + text + '”' : '') + (phone ? ' on ' + phone : ' on any connected phone');
  }
  return 'A program calls a private address. It only works on the PC running the watch.';
}

function Detail({ task, watch, inList }: { task: Task; watch: TaskWatch; inList?: boolean }) {
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [url, setUrl] = useState('');
  const ref = { id: task.id, rev: task.rev, since: watch.since };
  async function reveal() {
    if (url) return setUrl('');
    setBusy(true);
    const answer = await attempt(() => rpc.call('tasks.watchUrl', ref), 'Could not show the address');
    setUrl(answer?.url ?? '');
    setBusy(false);
  }
  async function stop() {
    setBusy(true);
    const stopped = await act(() => rpc.call('tasks.stopWatch', ref), 'Could not stop the watch');
    if (stopped) pushToast({ title: 'Watch stopped', tone: 'info' }, 3000);
    setBusy(false);
    setConfirm(false);
  }
  return (
    <div class="watch-detail">
      {!inList && <strong>Watch · {summary(task, watch.on)}</strong>}
      <p>{sourceText(watch.on)}</p>
      {url && <p class="watch-address" dir="ltr">{url}</p>}
      {confirm ? <>
        <p>Stop this watch? The task stays open.</p>
        <div class="watch-actions">
          <button type="button" class="facts-act" disabled={busy} onClick={() => setConfirm(false)}>Cancel</button>
          <button type="button" class="facts-act" disabled={busy} onClick={stop}>Yes, stop</button>
        </div>
      </> : <div class="watch-actions">
        {inList && <button type="button" class="facts-act" onClick={() => openTask(task.id)}>Open task</button>}
        {'hook' in watch.on && can('tasks.watchUrl') && <button type="button" class="facts-act" disabled={busy} onClick={reveal}>{url ? 'Hide address' : 'Show address'}</button>}
        {can('tasks.stopWatch') ? <button type="button" class="facts-act" disabled={busy} onClick={() => { setUrl(''); setConfirm(true); }}>Stop watch</button>
          : blockedNote('tasks.stopWatch')}
      </div>}
    </div>
  );
}

export function WatchDetail({ task, inList }: { task: Task; inList?: boolean }) {
  const watch = watchOf(task);
  return watch ? <Detail key={task.id + ':' + task.rev + ':' + watch.since} task={task} watch={watch} inList={inList} /> : null;
}

export function TaskWatches() {
  const open = watchesOpen.value;
  const wanted = watchesWanted.value;
  const head = useRef<HTMLButtonElement>(null);
  const [chosen, setChosen] = useState('');
  useEffect(() => {
    if (!wanted) return;
    watchesWanted.value = false;
    head.current?.scrollIntoView({ block: 'start' });
  }, [wanted]);
  const rows = watchTasks();
  if (!rows.length) return null;
  return <>
    <button type="button" class="tasks-sec toggle task-watches" ref={head} aria-expanded={open} onClick={() => { watchesOpen.value = !open; }}>
      <Icon name={open ? 'caret-down' : 'caret-right'} size={11} />Watches <span class="tabular">{rows.length}</span>
    </button>
    {open && <ul class="todo-rows" aria-label="Watches">{rows.map((task) => {
      const show = chosen === task.id;
      return <li key={task.id}>
        <button type="button" class="watch-row" aria-expanded={show} onClick={() => setChosen(show ? '' : task.id)}>
          <Icon name={show ? 'caret-down' : 'caret-right'} size={12} />
          <span class="watch-label">{task.title}<span>{summary(task, task.ledger.watch!.on)}</span></span>
        </button>
        {show && <WatchDetail task={task} inList />}
      </li>;
    })}</ul>}
  </>;
}
