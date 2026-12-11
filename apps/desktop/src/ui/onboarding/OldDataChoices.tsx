// The Welcome card's old-data questions (11.12.2026, Sara's 0.3.52 Windows test): when Autark started fresh because it could
// not open the old data, the app asks the person whether to bring it back (runtime/old-data/consent.ts) – as to-dos on the
// Tasks page, which the first run takes the place of, so the choice could not be reached when it mattered. Here the same
// to-dos are drawn with the Tasks page's own tool (tasks/TodoWidget.tsx: same question, same buttons, same answer); an
// answered one is no longer open and goes. Nothing is drawn without such a to-do.
// Owns: this section. Never: its own answer path, or the choice itself (runtime/old-data).

import { taskViews } from '../lib/task-map.ts';
import { TodoWidget } from '../tasks/TodoWidget.tsx';
import { OLD_DATA_TITLE, oldDataChoices } from './first-run-model.ts';

export function OldDataChoices() {
  const asks = oldDataChoices(taskViews.value.values());
  if (!asks.length) return null;
  return (
    <section class="first-run-old" aria-label={OLD_DATA_TITLE}>
      <h3 class="first-run-old-title">{OLD_DATA_TITLE}</h3>
      {asks.map((task) => <TodoWidget key={task.id} task={task} now={Date.now()} />)}
    </section>
  );
}
