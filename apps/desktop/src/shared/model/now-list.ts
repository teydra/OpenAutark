// What matters to the owner right now, in one list (C25, 19.12.2026): their due to-dos and the chats with lines they have not
// read, the most pressing first. The phone's bubble shows it, so a glance and one tap are enough.
// Owns: the list's shape and its call. Never: the rule or the order (runtime/tasks/now.ts).

export interface NowRow {
  kind: 'task' | 'chat';
  id: string; // the task, or the chat; a task's room has its task's id
  chatRef?: string;
  roomPublished?: string;
  taskCreatedAt?: number;
  title: string;
  words: string; // one short line under it: who asks or wrote, and what
  at?: number; // a to-do's time
  late?: true; // that time has passed
  unread?: number; // lines in its chat or room the owner has not read
  important?: true; // urgent, or an unread line marked important
  tick?: true; // a to-do that is simply done: it asks for no answer
  later?: true; // it can wait: the phone's first look leaves it out, its To-dos and Chats show it
  people?: true; // somebody besides the owner and their agents reads there: the phone adds no picture of its own accord
}

export interface NowList {
  rows: NowRow[];
  ranked: boolean; // the AI chose the top; false: the order is the rule's
}

declare module '../api/methods.ts' {
  interface Methods {
    /** `rank`: wait for the AI's order (some seconds); without it the list comes at once, in the AI's order when that is known.
     *  `all`: every open to-do, those planned for a later day too, in the rule's order. */
    'tasks.now': { params: { rank?: boolean; all?: boolean }; result: NowList };
  }
}
