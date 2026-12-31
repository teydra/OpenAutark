// The tasks that have not reached the PC, oldest first: this page's own (line-outbox.ts), with the line left on the PC from
// when page and phone bubble shared one (line-shared.ts). One of its own goes by itself once the PC is there; one the PC
// refused, a draft put aside and the PC's line wait for him: a tap puts them into the field.
// Owns: that list. Never: the queue, sending, or the rows' markup.

import { computed } from '@preact/signals';
import { idOfLine } from './line-base.ts';
import { lineOf, waitingLines } from './page-state.ts';

export interface UnsentTask {
  id: string;
  text: string;
  files: string[];
  at: number;
  /** It goes by itself; false: it waits for him. */
  goes: boolean;
  /** It stands on the PC only: taking it needs the link. */
  onPc?: true;
}

export const unsentTasks = computed<UnsentTask[]>(() => {
  const own = waitingLines.value.map((entry): UnsentTask => {
    const sounds = entry.sound.files.filter((file) => !entry.attachments.some((one) => one.fileId === file.fileId));
    return { id: entry.id, text: entry.text, at: entry.at, goes: !entry.refused, files: [...entry.attachments, ...sounds].map((file) => file.name || 'File') };
  });
  const left = lineOf('main').onPc.value;
  const id = left && idOfLine(left);
  if (left && id && !own.some((task) => task.id === id)) {
    own.push({ id, text: left.text, at: 0, goes: false, onPc: true, files: left.attachments.map((file) => file.name || 'File') });
  }
  return own.sort((a, b) => a.at - b.at);
});
