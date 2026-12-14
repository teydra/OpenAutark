// Isolated view. The harness supplies a hosted session after pairing. No app boot or browser token.
import { createPersonalTodoProjection } from '../../../src/ui/lib/personal-todo-projection.ts';

export function mountPersonalTodos(list: HTMLUListElement) {
  const projection = createPersonalTodoProjection(() => {
    const items = projection.rows().map(({ title }) => {
      const item = list.ownerDocument.createElement('li');
      item.textContent = title;
      return item;
    });
    list.replaceChildren(...items);
  });
  projection.clear(); // first render, before any restore or connection
  return projection;
}
