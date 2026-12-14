// What the "Recording interrupted" card's three buttons do (12.12.2026, Vera's design B).
// Continue – on the PC: the draft's text and audio pieces go into the page's one field (page-state.ts lineOf), and the field's
// send then names the draft by its task id (draft-model.ts draftSendFields), so the runtime turns the SAME row into the normal line (it keeps
// its pieces; no second task, on whichever linked PC it is sent). On the phone app (the page runs in its WebView): the app opens the bubble on that draft –
// page → app {t:'draft.continue', clientId, taskId} over the port (pwa/native-port.ts), when the app's 'status' says draftContinue; an
// app without it, a browser or the PC take the PC way. `continueDraft` is the one place that decides phone or PC.
// Send – gives the draft as it stands (its text, its pieces) without opening it: tasks.addLine with its task id and clientId.
// Delete – asks first (it removes the audio too), then tasks.delete.
// Owns: these two actions. Never: draws the card (DraftCard.tsx) or decides which drafts show (draft-model.ts).

import type { Task } from '../../shared/model/tasks.ts';
import { rpc } from '../lib/rpc.ts';
import { dropTask } from '../lib/task-map.ts';
import { pushToast, toastError } from '../lib/toasts.ts';
import { nativeCan, sendNative } from '../pwa/native-port.ts';
import { NO_CHOICE } from '../../shared/model/task-line.ts';
import { draftContinue } from './draft-model.ts';
import { sendLine } from './page-actions.ts';
import { lineOf, type PageScope } from './page-state.ts';

/** The app's side of the one phone/PC decision (tests give their own). */
export interface NativeDraft { can: () => boolean; send: (draft: { clientId: string; taskId: string }) => boolean }
export const phoneApp: NativeDraft = { can: () => nativeCan('draftContinue'), send: (draft) => sendNative({ t: 'draft.continue', clientId: draft.clientId, taskId: draft.taskId }) };

/** Where Continue went: 'phone' (the app's bubble opens on the draft), 'pc' (the page's field holds it now) or 'blocked' (the field holds a line already, or the row has no writer id). */
export type ContinueWhere = 'phone' | 'pc' | 'blocked';

export function continueDraft(task: Task, scope: PageScope = 'main', native: NativeDraft = phoneApp): ContinueWhere {
  const draft = draftContinue(task);
  if (!draft) return 'blocked';
  if (native.can() && native.send({ clientId: draft.clientId, taskId: draft.id })) return 'phone';
  const line = lineOf(scope);
  if (line.text.peek().trim() || line.files.peek().length) {
    pushToast({ title: 'Send or clear the line first, then continue the recording.' }, 4000);
    return 'blocked';
  }
  line.text.value = draft.text;
  line.files.value = draft.files;
  line.continues.value = { id: draft.id, clientId: draft.clientId, pieces: draft.files.map((file) => file.fileId) };
  line.field.current?.focus();
  return 'pc';
}

/** Send on the card: the draft's words become the line as they stand (the row and its pieces are kept; one wake). True when it was sent (the failure shows its toast). */
export async function sendDraft(task: Task): Promise<boolean> {
  const draft = draftContinue(task);
  if (!draft) return false;
  const result = await sendLine(draft.text, NO_CHOICE, [], undefined, { id: draft.id, clientId: draft.clientId, pieces: draft.files.map((file) => file.fileId) });
  if (!result) return false; // sendLine shows a thrown refusal; keep this card and its row.
  if (result.failed.length || !result.tasks.length) {
    toastError(new Error(result.failed.length ? `Could not send: ${result.failed.join(', ')}` : 'The recording was not sent.'), 'Could not send recording');
    return false;
  }
  return true;
}

/** Deletes the draft (and its audio) after `ask` said yes (the card passes lib/dialog.tsx confirm). True when it is gone. */
export async function deleteDraft(task: Task, ask: () => Promise<boolean>): Promise<boolean> {
  if (!(await ask())) return false;
  try {
    await rpc.call('tasks.delete', { id: task.id });
    dropTask(task.id);
    return true;
  } catch (error) { toastError(error, 'Could not delete the recording'); return false; }
}
