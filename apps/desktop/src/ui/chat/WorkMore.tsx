// What an opened job of the work view shows under itself: its last steps as the activity log draws them (team/run-items.tsx – live,
// earlier ones on a tap), for a split part its group's parts, and the ways on: "Watch live" opens the agent's own area beside the
// chat, the task opens as a task, "…" is this one job's own menu. A run on another of the person's PCs keeps its steps there and says so.
// Owns: that box. Never: loads anything while closed, scrolls inside itself, or shows more than the run journaled.

import type { AgentActivity } from '../../shared/model/runs.ts';
import { Icon, Spinner } from '../lib/ui.tsx';
import { UNKNOWN_TASK, taskTitle } from '../lib/chat-naming.ts';
import { can } from '../lib/session.ts';
import { RunItemList, useRunItems } from '../team/run-items.tsx';
import { SplitGroupRows } from '../splits/SplitRows.tsx';
import { splitMenu } from '../splits/split-menu.ts';
import { openContextMenu } from '../lib/context-menu.tsx';
import { taskViews } from '../lib/task-map.ts';
import { menuOfTask } from '../tasks/task-menu.ts';
import { openTask } from '../tasks/jump.ts';
import { openAgentBrowser } from '../workspace/pages.ts';
import { useDevices } from '../lib/devices.ts';
import { pcLabel } from '../team/runs-on.ts';

/** The last steps it draws ("+N earlier steps" above them opens the rest). */
const WINDOW = 4;

export function WorkMore(props: { id: string; run: AgentActivity; name: string }) {
  const { run, name } = props;
  const here = !run.deviceId;
  useDevices(); // the note names the PC the run is on
  const task = run.taskId && can('tasks.get') ? run.taskId : undefined;
  const view = task ? taskViews.value.get(task) : undefined;
  const { split } = run;
  // what the person can do with this one job – a part's own menu (Write to it; on the PC it runs on), else its task's (Pause, Drop, Give to …)
  const menu = split && here && can('splits.get') ? () => splitMenu({ id: split.id, agentId: run.agentId, title: split.title, status: 'running' })
    : !split && view ? () => menuOfTask(view) : undefined;
  const { items, error } = useRunItems(run.runId, run.agentId, { enabled: here, live: true });
  return (
    <div class="work-more" id={props.id}>
      {!here ? <p class="work-note">This runs on {pcLabel(run.deviceId!)}; its steps are there.</p>
        : error ? <p class="work-note">{error}</p>
        : items === null ? <p class="work-note"><Spinner inline /></p>
        : items.length === 0 ? <p class="work-note">No steps yet.</p>
        : <RunItemList items={items} live window={WINDOW} />}
      {split && here && can('splits.list') && <div class="work-group"><SplitGroupRows groupId={split.groupId} /></div>}
      {(here || task) && (
        <div class="work-ways">
          {here && (
            <button type="button" class="work-way" onClick={() => openAgentBrowser(run.agentId)} title={`Open ${name}'s area: what it does, live`}>
              <Icon name="monitor" size={14} /><span>Watch live</span>
            </button>
          )}
          {task && (
            <button type="button" class="work-way task" onClick={() => openTask(task)}>
              <Icon name="list-checks" size={14} /><span>{taskTitle(task) ?? UNKNOWN_TASK}</span>
            </button>
          )}
          {menu && (
            <button type="button" class="work-way dots" aria-label={`More for ${split?.title ?? (task && taskTitle(task)) ?? name}`} aria-haspopup="menu" title="Only this job"
              onClick={(event) => { const box = event.currentTarget.getBoundingClientRect(); openContextMenu(box.left, box.bottom, menu(), event.currentTarget); }}>
              <Icon name="dots-three" size={14} />
            </button>
          )}
        </div>
      )}
    </div>
  );
}
