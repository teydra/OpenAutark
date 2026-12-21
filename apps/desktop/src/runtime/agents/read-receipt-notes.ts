// Read receipts while my turn runs (Beta, CEO 21.12.2026: the receipt reaches the AI generally, not only at its next wake):
// when a chat changes ('conversation.upserted' – a person read it here, on a phone or on another PC of mine), each agent whose
// own turn runs now hears what of its lines in that chat a person read meanwhile, as an app note with its next tool result
// (agents/app-notes.ts) in the form of its live "## Read by" (context/read-receipts.ts), and is marked told then; a note its
// turn never got is taken back (`lost`), so its next wake tells it. An idle or queued agent hears it at its next wake only.
// Owns: that listener. Never: wakes an agent or starts a turn, cuts into a model call, tells a part (its origin is told), or tells one read twice.

import type { RuntimeServices } from '../contracts.ts';
import type { AgentActivity } from '../../shared/model/runs.ts';
import { receiptsNote, tellReceipts } from '../context/read-receipts.ts';
import { chatToolOn } from './chat-tool.ts';

type Services = Pick<RuntimeServices, 'db' | 'bus' | 'settings' | 'clock'> & Partial<Pick<RuntimeServices, 'org' | 'people' | 'numbers' | 'log'>>;

export interface ReceiptNotesDeps {
  /** The runs at work now (dispatcher.activity()). */
  runs: () => AgentActivity[];
  /** addAppNote: false when that run has no attempt open. */
  note: (runId: string, text: string, lost: () => void) => boolean;
}

/** Tells running turns of reads from now on; returns the off switch. */
export function startReceiptNotes(s: Services, deps: ReceiptNotesDeps): () => void {
  return s.bus.on('conversation.upserted', (summary) => {
    const chat = summary?.id;
    if (!chat || !chatToolOn(s)) return;
    try {
      const done = new Set<string>();
      for (const run of deps.runs()) {
        if (run.split || run.queued || done.has(run.agentId)) continue; // a part's origin hears it, once per agent
        const note = receiptsNote(s, run.agentId, chat);
        if (!note) { done.add(run.agentId); continue; }
        let undo = () => {};
        if (!deps.note(run.runId, note.text, () => undo())) continue; // no attempt open: its next run of mine, or its next wake
        undo = tellReceipts(s, run.agentId, note.marks);
        done.add(run.agentId);
      }
    } catch (error) { s.log?.debug('read receipts not noted', { error: String(error) }); }
  });
}
