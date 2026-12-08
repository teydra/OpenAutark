// Owns: the shared SQL predicate for task completion news to its human giver.
// Never: sends a notification or changes a read position.
import { HUMAN_ID } from '../../shared/ids.ts';

export function taskDoneNewsSql(message: string, reader: string): string {
  return `(${reader} = '${HUMAN_ID}' AND json_extract(${message}.meta, '$.status.type') = 'task_done'
    AND EXISTS (SELECT 1 FROM tasks done_task WHERE done_task.id = ${message}.task_id
      AND (COALESCE(done_task.assigned_by, done_task.created_by) = '${HUMAN_ID}'
        OR EXISTS (SELECT 1 FROM json_each(done_task.ledger, '$.givers') WHERE value = '${HUMAN_ID}'))))`;
}
