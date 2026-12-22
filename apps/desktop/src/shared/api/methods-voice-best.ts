// RPC contract part (2.1.114): the hearing model's words for a take that stands in a text field. Handler:
// runtime/rpc/handlers/voice-best.ts. Merged into Methods by module augmentation. Owns: this method shape. Never: behaviour.

import type { TextMarks } from '../voice/marks.ts';
import type { SpokenFrom } from '../voice/spoken-from.ts';

declare module '../api/methods.ts' {
  interface Methods {
    /** 2.1.114: the hearing model's words for an uploaded take whose plain transcript (`text`) stands in a draft or a task's field;
     *  no `text` in the answer: the plain one stays. `missed`: nothing here could hear it now (no plan free, no network), so the
     *  person's phone may ask the plan by itself. `typed`: what the person typed around it. */
    'voice.best': {
      params: { fileId: string; text: string; chatId?: string; typed?: string; from?: SpokenFrom };
      result: { text?: string; marks?: TextMarks; missed?: true };
    };
  }
}

export {};
