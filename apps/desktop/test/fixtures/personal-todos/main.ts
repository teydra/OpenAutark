// Isolated view. The harness supplies a hosted session after pairing. No app boot or browser token.
import type { TaskView } from '../../../src/shared/model/tasks.ts';
import { excerpt } from '../../../src/shared/text/chat-names.ts';
import { createPersonalTodoCheckoff } from '../../../src/ui/hosted/personal-todo-session.ts';

export function mountPersonalTodos(list: HTMLUListElement) {
  const doc = list.ownerDocument;
  const items = new Map<TaskView, HTMLLIElement>();
  const projection = createPersonalTodoCheckoff(() => {
    const rows = projection.rows();
    if (!rows.length) {
      items.clear();
      list.replaceChildren();
      return;
    }
    // Keep other checkboxes (including their focus and pending state) intact on success.
    for (const [row, item] of items) {
      if (rows.includes(row)) continue;
      item.remove();
      items.delete(row);
    }
    for (const row of rows) {
      if (items.has(row)) continue;
      const item = doc.createElement('li');
      const label = doc.createElement('label');
      const box = doc.createElement('input');
      const error = doc.createElement('span');
      box.type = 'checkbox';
      box.disabled = !projection.canFinish();
      error.setAttribute('role', 'alert');
      box.onchange = async () => {
        if (box.disabled || !box.checked) return;
        box.disabled = true;
        error.textContent = '';
        try {
          await projection.finish(row);
        } catch {
          if (!items.has(row)) return;
          box.checked = false;
          box.disabled = false;
          error.textContent = ' Could not mark done. Try again.';
        }
      };
      label.append(box, excerpt(row.title));
      item.append(label, error);
      items.set(row, item);
      list.append(item);
    }
  });
  projection.clear(); // first render, before any restore or connection
  return projection;
}
