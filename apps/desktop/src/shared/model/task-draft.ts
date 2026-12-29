// Owns: what is left of the owner's one shared unsent task line, and whose it is. From 19.12.2026 to 29.12.2026 the Tasks page's field and the phone's
// bubble kept one line together on the PC; whatever stood in the bubble showed up in Tasks. Owner, 29.12.2026: it lands there only
// when he sends it. Now each keeps its unsent text on its own device, and nothing is written to the shared line any more. A line
// that stood there on that day may be the only copy of what he dictated, so the PC keeps it until it is sent, deleted or taken
// back, and each side that shared it settles once, at its first contact, whose it is: handover.
// The phone's twin is apps/android …/phoneuse/DraftHandover.java, the same few lines.
// Also the shapes of the two calls (tasks.draft, tasks.saveDraft; runtime/tasks/draft.ts), joined to Methods by module augmentation.
// Never: storage, a call, or two texts put together.

import type { Attachment } from './chat.ts';

/** Which state of the line it is: `store` names the PC's line (a new one when its data was lost), `rev` counts its changes. */
export interface DraftState {
  store: string;
  rev: number;
}

export interface TaskDraft extends DraftState, DraftBody<Attachment> {
  /** The id of the save that made this state (SaveTaskDraft.save): a side whose answer got lost knows its own words again. */
  save?: string;
}

/** The line emptied, from the state it was read at. Words or files in it only come from a phone app of before 29.12.2026. */
export interface SaveTaskDraft extends DraftState {
  text: string;
  attachments: Array<{ fileId: string; name?: string; durationMs?: number }>;
  /** This save's own id. */
  save: string;
}

/** Saved, or the line changed since that state: then it is as it was, and comes back. */
export type SaveTaskDraftResult = (DraftState & { saved: true }) | (TaskDraft & { saved: false });

declare module '../api/methods.ts' {
  interface Methods {
    /** The line left from the time the Tasks page and the phone's bubble shared one. */
    'tasks.draft': { params: void; result: TaskDraft };
    /** Only empties it. Anything else is refused as not_found: a phone app of before 29.12.2026 then keeps its text to itself. */
    'tasks.saveDraft': { params: SaveTaskDraft; result: SaveTaskDraftResult };
  }
}

export interface DraftBody<F extends { fileId: string }> {
  text: string;
  attachments: F[];
}

/**
 * A device's own copy and the shared line, at their first contact since the line is shared no more:
 *   keep      both stay as they are – they are two texts, or the line is empty
 *   withdraw  the line is emptied, the device's own copy is the one that stays
 *   drop      the device's copy goes: the line has it, or it was sent, deleted or written on there since
 * `agreed`: the state both last had the same words at; `changed`: the device's words or files are others since;
 * `own`: what stands there came from this device (of two equal copies its own stays).
 */
export function handover(line: TaskDraft, agreed: DraftState | undefined, changed: boolean, own: boolean): 'keep' | 'withdraw' | 'drop' {
  if (!agreed || agreed.store !== line.store || agreed.rev > line.rev) return 'keep';
  if (agreed.rev < line.rev) return changed ? 'keep' : 'drop';
  if (!line.text.trim() && !line.attachments.length) return 'keep';
  return changed || own ? 'withdraw' : 'drop';
}
