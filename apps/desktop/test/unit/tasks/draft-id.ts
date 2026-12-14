// The task id a phone makes for its draft at the first keystroke (`task_` + 24 of a-z0-9) – tests name theirs by a short word.
// Owns: this one helper. Never: a rule about drafts (runtime/tasks/draft.ts, shared/model/task-rank.ts).
export const pid = (name: string): string => `task_${name.toLowerCase().replace(/[^a-z0-9]/g, '')}`.padEnd(29, 'x');
