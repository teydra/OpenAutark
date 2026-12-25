// Tasks that have not reached the PC, one entry each above the to-dos: given without a connection, not taken by the PC, or
// waiting in the phone's bubble. Each has its own words to change, its files, Send and Delete. It goes when the PC has the
// task or the person deletes it, never by itself. On its way its words stay as they are.
// Owns: these entries' markup and words. Never: the list (unsent-tasks.ts), the queue or sending (line-engine.ts).

import { useEffect, useLayoutEffect, useRef, useState } from 'preact/hooks';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import { fitHeight } from '../lib/field/auto-height.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { activeLineSync } from './line-sync.ts';
import { UnsentEdit, unsentTasks, type UnsentTask } from './unsent-tasks.ts';

function why(task: UnsentTask): string {
  if (task.state === 'sending') return 'Sending…';
  if (task.note) return task.note;
  if (task.state === 'held') return 'Waiting for you to send it';
  return task.own && rpc.status.value === 'open' ? 'Sending…' : 'Waiting for a connection, then it goes out by itself';
}

function UnsentRow({ task, first }: { task: UnsentTask; first: boolean }) {
  const [edit] = useState(() => new UnsentEdit(task, activeLineSync()));
  const [mine, setMine] = useState<string>(); // what he wrote here, until the entry has it
  const writing = useRef(false);
  const field = useRef<HTMLTextAreaElement>(null);
  const text = mine ?? task.text;
  const fixed = task.state === 'sending' || task.state === 'tried';
  useLayoutEffect(() => { if (field.current) fitHeight(field.current, 160); }, [text]);
  useEffect(() => { if (!writing.current && mine === task.text) setMine(undefined); }, [mine, task.text]);
  useEffect(() => () => void edit.end(), [edit]);
  const failed = (error: unknown) => toastError(error, 'Could not save this task');
  const end = () => {
    writing.current = false;
    if (mine === task.text) setMine(undefined);
    void edit.end();
  };
  return (
    <li class="todo-row waiting" data-entry={task.id}>
      <span class="todo-wait"><Icon name="clock" size={16} /></span>
      <div class="todo-open">
        <textarea ref={field} class="todo-entry" rows={1} value={text} maxLength={LINE_TEXT_MAX} readOnly={fixed} aria-label="Unsent task"
          onFocus={() => { if (!fixed) { writing.current = true; edit.begin(); } }} onBlur={end}
          onInput={(event) => {
            const value = event.currentTarget.value;
            setMine(value);
            edit.write(value).catch(failed);
          }} />
        <span class="todo-meta">
          {task.files.length > 0 && <span class="todo-only"><Icon name="paperclip" size={12} />{task.files.join(', ')}</span>}
          {task.to && <span>{task.to}</span>}
          {/* read out once, not for every entry */}
          <span role={first ? 'status' : undefined}>{why(task)}</span>
        </span>
        {task.state !== 'sending' && (
          <div class="wcard-actions">
            {!fixed && <button type="button" class="wcard-btn primary" disabled={!text.trim() && !task.files.length} onClick={() => { edit.send().catch(failed); }}>Send</button>}
            <button type="button" class="wcard-btn" onClick={() => { edit.remove().catch((error) => toastError(error, 'Could not delete it')); }}>Delete</button>
          </div>
        )}
      </div>
    </li>
  );
}

export function WaitingRows() {
  const tasks = unsentTasks.value;
  if (!tasks.length) return null;
  return (
    <ul class="todo-rows" aria-label="Not sent yet">
      {tasks.map((task, at) => <UnsentRow key={`${task.own ? 'own' : 'bubble'}:${task.id}`} task={task} first={!at} />)}
    </ul>
  );
}
