// A person's chat line that says only stop or pause ("Stopp", "Pausier dein Team", "Stop all work") pauses the agents it
// reaches and everyone under them at once, in the delivery itself: no agent turn has to read it first, so no queued wake
// and no usage-limit retry runs before it (audit 20.12.2026: "Pausier dein Team" took ~3 h, 17 wakes were deleted by
// hand). Their unclaimed wakes (retries among them) go and their running turns stop as the person's Stop; Resume is the
// person's, as after the Pause button. Owns: the word rule and that cascade. Never: a line with anything else in it.

import type { DeliveryDeps } from './delivery-route.ts';

const STOP = new Set(['stop', 'stopp', 'stoppe', 'stoppt', 'stopt', 'stoppen', 'pause', 'pausier', 'pausiere', 'pausiert', 'pausieren', 'anhalten']);
/** What may stand beside the stop word: whom it is for and fillers – any other word makes it an ordinary line ("Stop the build"). */
const AROUND = new Set(['bitte', 'please', 'jetzt', 'now', 'sofort', 'mal', 'alle', 'alles', 'all', 'everyone', 'everybody', 'everything',
  'dein', 'deine', 'euer', 'eure', 'your', 'the', 'das', 'die', 'team', 'arbeit', 'work', 'agents', 'agenten', 'ihr', 'du', 'und', 'and', 'nein', 'no']);

/** Edit distance, cut off past `max`. */
function distance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let row = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
}

/** Build list 6A3: dictation spells the pause word its own way ("Pauseier mal dein Team", "pausir"): a word of five letters
 *  or more starting with "paus" and at most two letters off one of them counts as that word. */
function isStopWord(word: string): boolean {
  if (STOP.has(word)) return true;
  if (word.length < 5 || !word.startsWith('paus')) return false; // a stop is short and heard right; "stopfen" is no stop
  for (const stop of STOP) if (stop.startsWith('paus') && distance(word, stop, 2) <= 2) return true;
  return false;
}

export function isPauseLine(text: string): boolean {
  if (text.includes('?')) return false;
  const words = text.toLowerCase().match(/\p{L}+/gu) ?? [];
  return words.length <= 6 && words.some(isStopWord) && words.every((word) => isStopWord(word) || AROUND.has(word));
}

/** Pauses `agentIds` and everyone under them; their names. */
export function pauseTeam(s: DeliveryDeps, agentIds: readonly string[]): string[] {
  const org = s.org;
  if (!org) return [];
  const all = org.list().filter((agent) => !agent.archivedAt);
  const team = new Set<string>();
  const add = (id: string) => { if (team.has(id)) return; team.add(id); for (const agent of all) if (agent.managerId === id) add(agent.id); };
  for (const id of agentIds) add(id);
  for (const id of team) {
    org.update(id, { status: 'paused' }); // what comes later waits for the Resume (dispatcher.pumpNow)
    s.wakes.cancel(id); // what waited goes, retries too
    s.dispatcher?.interrupt(id).catch((error) => s.log?.warn('pause line: turn not stopped', { agentId: id, error: String(error) }));
  }
  return [...team].map((id) => org.get(id)?.name ?? id);
}
