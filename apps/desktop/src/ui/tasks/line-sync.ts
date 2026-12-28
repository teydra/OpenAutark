// The Tasks field's session lifetime. A cached identity can recover its own local line immediately;
// only the fresh answer on this link may take it to a PC.
// Owns: the shared field, its recording hooks and the active LineSync. Never: routing or retries.

import { batch, effect, untracked } from '@preact/signals';
import { newId } from '../../shared/ids.ts';
import type { Attachment } from '../../shared/model/chat.ts';
import { DRAFT_FILES_MAX, DRAFT_TEXT_MAX } from '../../shared/model/task-draft.ts';
import { keepTakes } from '../chat/composer/field-words.ts';
import { dayZone } from '../lib/day-store.ts';
import type { TakeFile } from '../lib/dictation.ts';
import { pickedScope } from '../lib/local-file-store.ts';
import { Outbox } from '../lib/outbox.ts';
import { rpc } from '../lib/rpc.ts';
import { can, session, sessionConfirmed } from '../lib/session.ts';
import { pushToast } from '../lib/toasts.ts';
import type { PhraseChoice } from '../../shared/model/task-line.ts';
import type { PendingLine } from './line-delivery.ts';
import { isKeptLine, LineDrafts, type KeptLine } from './line-drafts.ts';
import { LineSync } from './line-engine.ts';
import { LineOutbox } from './line-outbox.ts';
import { clearLineTakes, keepLineTake } from './line-takes.ts';
import { clearLine, lineOf, micKey, waitingLines, type Line } from './page-state.ts';
import { bubbleDropped, bubbleLines, sendingLine, startBubbleTasks, tellDropped, tellTook } from './unsent-tasks.ts';
import { joinSaid } from './when-text.ts';

export { isKeptLine, type KeptLine } from './line-drafts.ts';
export type { LineSyncDeps } from './line-device.ts';
export { LineSync } from './line-engine.ts';

let sync: LineSync | undefined;
export const activeLineSync = (): LineSync | undefined => sync;

/** Once, before the first connect: the field's recordings have their place, and the line finds its other side. */
export function startLineSync(): void {
  const line = lineOf('main'); // the pane's is the same one
  const keep = {
    add: (file: Attachment) => {
      const row = line.aside.peek(); // a recording of before, uploaded late: it belongs to the line it was spoken for
      if (row && !line.text.peek() && !line.files.peek().length) {
        if (!row.attachments.some((entry) => entry.fileId === file.fileId)) line.aside.value = { ...row, attachments: [...row.attachments, file] };
      } else if (!line.files.peek().some((entry) => entry.fileId === file.fileId)) line.files.value = [...line.files.peek(), file];
    },
    drop: (fileId: string) => {
      sync?.dropAsideFile(fileId);
      if (line.files.peek().some((entry) => entry.fileId === fileId)) line.files.value = line.files.peek().filter((entry) => entry.fileId !== fileId);
    },
    say: (words: string) => { line.text.value = joinSaid(line.text.peek(), words); },
    take: (sound: TakeFile, words: string) => keepLineTake(line, sound, words, (from, to) => sync?.heard(from, to)),
  };
  keepTakes(micKey('main'), keep);
  keepTakes(micKey('pane'), keep);
  startBubbleTasks(() => sync);
  rpc.on('task.draft', (event) => sync?.news(event));
  rpc.onOpen(() => sync?.news());
  effect(() => { if (rpc.status.value !== 'open') untracked(() => sync?.bubble()); }); // without the PC the two sides of the phone tell each other
  globalThis.document?.addEventListener('visibilitychange', () => { if (document.hidden) sync?.rest(); });
  let identity: string | undefined;
  effect(() => {
    const who = session.value;
    const allowed = (can('tasks.saveDraft') || can('tasks.addLine')) && (who?.kind !== 'person' || !!who.person);
    const scope = pickedScope();
    const localOnly = !can('tasks.saveDraft');
    const next = allowed ? `${scope}/${localOnly}` : undefined;
    if (identity !== next && sync) {
      sync.stop();
      sync = undefined;
      clearLineTakes();
      batch(() => { clearLine(line); line.aside.value = undefined; line.giving.value = false; waitingLines.value = []; sendingLine.value = undefined; });
    }
    identity = next;
    if (!allowed) return;
    sync ??= makeSync(line, scope, localOnly);
    void sync.begin();
  });
}

function makeSync(line: Line, scope: string, localOnly: boolean): LineSync {
  const box = (prefix: string) => new Outbox<KeptLine>({ prefix, key: (entry) => entry.key, at: (entry) => entry.at, valid: isKeptLine });
  const person = session.peek()?.person?.id;
  // Upgrade a pre-scope PWA draft only with the cached identity it belonged to, never on a new pairing.
  const legacy = !sessionConfirmed() ? box(person ? `taskdraft:${person}:` : 'taskdraft:') : undefined;
  // A late reading of the queue before a new pairing never shows in the new one.
  const seen = (entries: PendingLine[]) => {
    if (sync !== own || pickedScope() !== scope) return;
    if (entries.length || waitingLines.peek().length) waitingLines.value = entries;
  };
  const own: LineSync = new LineSync({
    line, localOnly, queue: new LineOutbox(scope, undefined, seen),
    box: new LineDrafts(`taskdraft:${encodeURIComponent(scope)}:`),
    ...(legacy ? { legacy } : {}),
    read: () => rpc.call('tasks.draft'),
    save: (draft) => rpc.call('tasks.saveDraft', draft),
    open: () => rpc.status.peek() === 'open' && sessionConfirmed() && pickedScope() === scope && can(localOnly ? 'tasks.addLine' : 'tasks.saveDraft'),
    id: () => newId('up'), zone: () => dayZone.peek(),
    took: tellTook, taken: bubbleLines, dropped: tellDropped, droppedThere: bubbleDropped,
    sending: (id) => { if (sync === own) sendingLine.value = id; },
    gone: (files) => pushToast({ title: 'No longer on your PC', body: files.map((file) => file.name || 'File').join(', '), tone: 'error' }, 10_000),
    tooBig: (what) => pushToast({ title: 'Not saved on your PC', body: what === 'words' ? `More than ${DRAFT_TEXT_MAX.toLocaleString('en')} characters` : `More than ${DRAFT_FILES_MAX} files`, tone: 'error' }, 10_000),
  });
  return own;
}

/** Main and pane share the same line. Giving a file must never depend on the field staying mounted. Words alone go straight to the PC (false)
 *  while the link is open; when that try gets no answer they come here with its `id`, so the PC adds them once. */
export async function queueLine(text: string, files: Attachment[], sound: PendingLine['sound'], choice?: PhraseChoice, id?: string): Promise<boolean> {
  const direct = id === undefined && !files.length && sessionConfirmed() && rpc.status.peek() === 'open';
  if (!sync || direct) return false;
  return sync.give(text, files, sound, choice, id);
}

/** Before a restart (boot/desktop.ts saveDraftsNow). */
export const saveLineNow = (): Promise<void> => sync?.settle() ?? Promise.resolve();
