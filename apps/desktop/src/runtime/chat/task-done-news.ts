// Owns: the shared SQL predicate for task completion news to its human giver.
// Never: sends a notification or changes a read position.
export function taskDoneNewsSql(message: string, reader: string): string {
  return `(${reader} = 'human' AND json_extract(${message}.meta, '$.status.type') = 'task_done'
    AND EXISTS (SELECT 1 FROM tasks done_task WHERE done_task.id = ${message}.task_id
      AND (COALESCE(done_task.assigned_by, done_task.created_by) = 'human'
        OR EXISTS (SELECT 1 FROM json_each(done_task.ledger, '$.givers') WHERE value = 'human'))))`;
}
