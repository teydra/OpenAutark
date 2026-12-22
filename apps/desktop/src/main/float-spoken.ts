// The float bar's heard takes (2.1.114, owner 20.12.2026: the hearing model's text everywhere he speaks): the plain service's
// words stand in the bar at once; Send takes along the recording of every take whose words still stand there and says which
// words are its own (tasks.addLine `marks`), so the hearing model writes them anew and the to-do's title follows
// (runtime/voice/retake.ts). A take whose words were changed is typed text: its recording stays behind.
// Owns: which recordings those are, in memory. Never: uploads, sends or touches the bar's text.

import type { AddLineParams } from '../shared/model/task-center.ts';

/** The files one line takes (tasks.addLine). */
const FILES_MAX = 20;

export class SpokenTakes {
  private takes: Array<{ fileId: string; words: string }> = [];

  /** Remembers a heard take; its words. */
  add(fileId: string, words: string): string {
    if (words.trim()) this.takes = [...this.takes, { fileId, words: words.trim() }].slice(-FILES_MAX);
    return words;
  }

  /** `files` with the recordings of the words that stand in `text`; `held`: how many recordings are among them already (they are numbered on). */
  along(text: string, files: Array<{ fileId: string; name: string }>, held: number): Pick<AddLineParams, 'attachments' | 'marks'> {
    const dictated: Array<{ start: number; end: number; file: string }> = [];
    for (const { fileId, words } of [...this.takes].reverse()) { // the same words twice: the later take's, the earlier one may have been cancelled
      const start = text.indexOf(words);
      if (start >= 0 && !dictated.some((one) => start < one.end && one.start < start + words.length)) dictated.push({ start, end: start + words.length, file: fileId });
    }
    const spoken = dictated.sort((a, b) => a.start - b.start).slice(0, Math.max(0, FILES_MAX - files.length));
    return { attachments: [...files, ...spoken.map(({ file }, index) => ({ fileId: file, name: `dictation-${held + index + 1}.wav` }))], ...(spoken.length ? { marks: { dictated: spoken } } : {}) };
  }

  /** The line `text` went out: its takes are done. */
  sent(text: string): void { this.takes = this.takes.filter((take) => !text.includes(take.words)); }
}
