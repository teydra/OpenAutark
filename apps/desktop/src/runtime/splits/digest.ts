// What a part did, for its origin (owner 13.11.2026: "dass das Unterbewusstsein sich so ein paar Dinge raussucht … dass es
// wirklich wieder verschmelzen kann"): the run journal of the runs the part worked in, oldest first – each tool call as
// agents.split_results {steps} shows it (results.ts stepLine; an engine's own shell call by its name only, as at every
// model boundary, engines/rebuild-text.ts legacyNativeShell), each closed reasoning block's headline and each working
// note between steps (note 'Update'). Its last words are not repeated here. Newest steps win when it is long. Nothing new
// is asked of a model.
// 08.12.2026: the journal, not the context ledger – a part's run is never captured there (agents/turn-attempt.ts), so a
// digest read from the ledger was always empty.
// The "Split results" block carries it under the part's last words (gather.ts pendingResults, results.ts DID_LEAD).
// Owns: that choice of lines and their bound. Never: writes anything, or reads a run that is not the part's.

import type { RunJournal } from '../contracts.ts';
import type { Run, RunItem } from '../../shared/model/runs.ts';
import type { Split } from '../../shared/model/splits.ts';
import { legacyNativeShell } from '../engines/rebuild-text.ts';
import { stepLine } from './results.ts';
import { runsBySplit } from './views.ts';

/** Characters a part's digest gets at most (its last words come on top). */
export const DIGEST_CHARS = 1_800;
const LINE_CHARS = 240;

const oneLine = (text: string) => {
  const flat = text.replace(/\s+/g, ' ').trim();
  return flat.length > LINE_CHARS ? `${flat.slice(0, LINE_CHARS - 1)}…` : flat;
};

const headline = (text: unknown) => (typeof text === 'string' ? text.trim().split('\n')[0] : '');

/** The lines of one run, in the order the journal has them. */
function runLines(items: readonly RunItem[], run: Pick<Run, 'engine'>): string[] {
  const failed = new Set(items.filter((item) => item.kind === 'tool_result' && item.data.ok === false).map((item) => String(item.data.callId)));
  return items.map((item) => {
    if (item.kind === 'tool_call') {
      const hidden = legacyNativeShell({ name: item.name ?? '', ...(item.data.managed === true ? { managed: true as const } : {}) }, run.engine);
      return stepLine(hidden ? { ...item, data: { callId: item.data.callId } } : item, failed);
    }
    if (item.kind === 'reasoning') return item.data.live === true ? '' : headline(item.data.summary);
    return item.kind === 'note' && item.data.commentary === true ? headline(item.data.text) : '';
  });
}

/** The part's digest as lines "- …", newest within DIGEST_CHARS; '' when its runs hold no step. */
export function partDigest(runs: RunJournal, split: Pick<Split, 'id'>, redact: (text: string) => string = (text) => text): string {
  const own = runsBySplit(runs, [split.id]).get(split.id) ?? [];
  const lines = own.flatMap((run) => runLines(runs.items(run.id), run))
    .map((line) => oneLine(redact(line)))
    .filter(Boolean)
    .map((line) => `- ${line}`);
  const kept: string[] = [];
  let size = 0;
  for (const line of lines.reverse()) {
    if (size + line.length + 1 > DIGEST_CHARS) { kept.push(`- … ${lines.length - kept.length} earlier steps (agents.split_results {steps})`); break; }
    kept.push(line);
    size += line.length + 1;
  }
  return kept.reverse().join('\n');
}
