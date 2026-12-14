// Owns: the native owner's minimal to-do list and single completion receipt.
// Never: a task view, an assignee choice, a widget answer or checklist contents.

export interface OwnerTick {
  id: string;
  rev: number;
  occurrence: number | null;
  clientId: string;
}

export interface OwnerTodo extends OwnerTick { title: string }

declare module './methods.ts' {
  interface Methods {
    'todos.personal': { params: void; result: OwnerTodo[] };
    'todos.tick': { params: OwnerTick; result: OwnerTick & { confirmed: true } };
  }
}
