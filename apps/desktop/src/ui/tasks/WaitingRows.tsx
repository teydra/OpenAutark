// Tasks that have not reached the PC, one plain row each above the to-dos: the words, their files and "not sent yet". One
// that goes by itself has nothing to press; one that waits for the person is a tap that puts it into the field.
// Owns: these rows' markup. Never: the list (unsent-tasks.ts), the queue or sending (line-sync.ts).

import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { activeLineSync } from './line-sync.ts';
import { unsentTasks, type UnsentTask } from './unsent-tasks.ts';

function UnsentRow({ task, first }: { task: UnsentTask; first: boolean }) {
  const tap = !task.goes && !(task.onPc && rpc.status.value !== 'open');
  const words = (
    <>
      {task.text && <span class="todo-title">{task.text}</span>}
      <span class="todo-meta">
        {task.files.length > 0 && <span class="todo-only"><Icon name="paperclip" size={12} />{task.files.join(', ')}</span>}
        {/* read out once, not for every row */}
        <span role={first ? 'status' : undefined}>not sent yet</span>
      </span>
    </>
  );
  return (
    <li class="todo-row waiting" data-entry={task.id}>
      <span class="todo-wait"><Icon name="clock" size={16} /></span>
      {tap
        ? <button type="button" class="todo-open" title="Put into the field" onClick={() => { activeLineSync()?.recall(task.id).catch((error) => toastError(error, 'Could not open this task')); }}>{words}</button>
        : <div class="todo-open">{words}</div>}
    </li>
  );
}

export function WaitingRows() {
  const tasks = unsentTasks.value;
  if (!tasks.length) return null;
  return (
    <ul class="todo-rows" aria-label="Not sent yet">
      {tasks.map((task, at) => <UnsentRow key={task.id} task={task} first={!at} />)}
    </ul>
  );
}
