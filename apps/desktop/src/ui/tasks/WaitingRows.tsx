// Tasks that have not reached the PC, one plain row each above the to-dos: the words, their files and "not sent yet". One
// that goes by itself has nothing to press; one that waits for him is a tap that puts it into the field. Below them the row
// of what was left in the field.
// Owns: these rows' markup. Never: the list (unsent-tasks.ts), the queue or sending (line-engine.ts).

import { useLayoutEffect, useRef } from 'preact/hooks';
import { LINE_TEXT_MAX } from '../../shared/model/task-center.ts';
import { fitHeight } from '../lib/field/auto-height.ts';
import { rpc } from '../lib/rpc.ts';
import { toastError } from '../lib/toasts.ts';
import { Icon } from '../lib/ui.tsx';
import { FileChip } from './LineExtras.tsx';
import { lineOf, type AsideLine } from './page-state.ts';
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

/** What was left in the field: the unsent line itself until he writes in the new field. */
function DraftRow({ row }: { row: AsideLine }) {
  const field = useRef<HTMLTextAreaElement>(null);
  const sync = activeLineSync();
  const busy = !sync || sync.moving.value;
  useLayoutEffect(() => { if (field.current) fitHeight(field.current, 160); }, [row.text]);
  const send = async () => {
    if (!sync || sync !== activeLineSync() || row !== lineOf('main').aside.peek()) return;
    try {
      await sync.sendAside(async () => await row.sounds?.(row.text, true) ?? { files: [] });
    } catch (error) { toastError(error, 'Could not send this draft'); }
  };
  return (
    <li class="todo-row waiting" data-entry="draft">
      <span class="todo-wait"><Icon name="clock" size={16} /></span>
      <div class="todo-open">
        <textarea ref={field} class="todo-entry" rows={1} value={row.text} maxLength={LINE_TEXT_MAX} readOnly={busy} aria-label="Unsent task"
          onInput={(event) => sync?.editAside(event.currentTarget.value)} onBlur={() => sync?.doneAside()} />
        <div class="task-input-chips">
          {row.attachments.map((file) => <FileChip key={file.fileId} file={file} disabled={busy} onRemove={() => sync?.dropAsideFile(file.fileId)} />)}
        </div>
        <div class="wcard-actions">
          <button type="button" class="wcard-btn primary" disabled={busy || (!row.text.trim() && !row.attachments.length)} onClick={() => void send()}>Send</button>
          <button type="button" class="wcard-btn" aria-label="Delete unsent task" title="Delete" disabled={busy}
            onClick={() => { if (sync && !sync.moving.peek()) { sync.removeAside(); } }}><Icon name="x" size={16} /></button>
        </div>
      </div>
    </li>
  );
}

export function WaitingRows() {
  const row = lineOf('main').aside.value;
  const tasks = unsentTasks.value;
  if (!tasks.length && !row) return null;
  return (
    <ul class="todo-rows" aria-label="Not sent yet">
      {tasks.map((task, at) => <UnsentRow key={task.id} task={task} first={!at} />)}
      {row && <DraftRow key="draft" row={row} />}
    </ul>
  );
}
