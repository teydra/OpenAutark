// The texts of running work. `doingText` is the one text for what a running run does now – its step, else its note
// (a bare tool name reads as what the agent does, format.ts workNote), a fold's "Folding its context", "Working" while it
// says nothing yet, "Waits for you: allow a step" while its task's permission ask is open (24.1.16) – for the live bar,
// the header, the chat row, Team and the Work page alike. The chat header's live line
// (ChatHeader.tsx, LiveLine.tsx, the chat list row): who works in this chat and what, from the chat's running runs
// (lib/working.ts runsIn; a split part carries `split`, so a group folds into one entry), the same in every window and on
// the phone, in three lengths for the sub line's widths (chat.css) – the full line, a narrow window's line and a
// phone's line. A width picks the length, never a state, so a call starting never changes the text.
// 20.11.2026: the line opens the chat's live bar lines (LiveBar.tsx, the one place with steps, Stop and task); a live run's
// model line ("Opus 5.5 · High", modelLine – the short model name) is the bar line's title and the live block's byline.
// B-083: the turn's temperature follows it when it has one ("Opus 5.5 · High · T 0.3", withTemperature) – "T ≈0.3" with a
// title where the model samples at its own setting and the value is carried as the agent's stance.
// 22.11.2026: a context fold's run says "Folding its context" instead of its step (doingOf; its steps stay in the ▾ list).
// 11.12.2026 (23.1.108 D): a run on a local model that has said nothing for LOCAL_WAIT_MS says it still works, for how long
// and why (localWaitText) – a weak PC takes many minutes for a first answer, and a bare "Working" read as broken.
// F20/F21: which run a live bar line's Stop ends (barStopRun). 20.11.2026: the bar keeps its height for a click inside
// its open lines (keptHeight) – the bar grows upward from the composer, so whatever opened there moved the rows above it.
// Owns: the texts, those Stop rules and when the bar keeps its height. Never: markup, widths or a name or model the rows do not give.

import type { Effort } from '../../shared/model/providers.ts';
import { STANCE_MARK, shownTemperature } from '../../shared/model/runs.ts';
import { workNote } from '../lib/format.ts';
import { partLabel } from '../splits/split-text.ts';
import { askFor, waitsForYou } from '../tasks/asks.ts';
import { settings } from '../lib/store.ts';

/** A running run as these texts read it (an AgentActivity): its agent, what it does, its split part (B-057). */
export type LiveEntry = { agentId: string; step?: string; note?: string; fold?: true; thinking?: true; local?: true; startedAt?: number; taskId?: string; split?: { groupId: string; of: number } };
type NameOf = (id: string) => string | undefined;

/** How long a run on a local model says nothing before its line counts the wait (23.1.108 D). */
export const LOCAL_WAIT_MS = 3 * 60_000;

/** What a run on a local model says while it has said nothing for LOCAL_WAIT_MS: that it works, how long, and why (23.1.108 D). */
export function localWaitText(minutes: number): string {
  return `Still working · ${minutes} min – local models are slow`;
}

/** What a context fold's line says instead of its step (22.11.2026: the fold belongs in the bar, with a status that says so). */
export const FOLD_TEXT = 'Folding its context';

/** What a thought's line says to a person who does not read English (11.12.2026, Sara's round 2 S7): the model's own reasoning
 *  headline is in a language nobody chose, so they see this plain word instead. UI words stay English everywhere (Vera, #614). */
export const THINKING_TEXT = 'Thinking';

/** Whether the person reads English (settings.json profile.language: none, "en", "en-US"): only then a thought's headline is shown as it is. */
export function readsEnglish(code: string | undefined): boolean {
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return base === '' || base === 'en';
}

/** What a live run does now: a fold says so, else its step, else its note. A thought's headline (the model's own words, 11.12.2026) reads as "Thinking" to a person who does not read English (`language`: profile.language). */
export function doingOf(run: { step?: string; note?: string; fold?: true; thinking?: true }, language?: string): string | undefined {
  if (run.fold) return FOLD_TEXT;
  return run.thinking && run.step && !readsEnglish(language) ? THINKING_TEXT : run.step ?? run.note;
}

/** What the texts read of a run: its step, note, fold and task (a task whose permission ask is open waits for the person, tasks/asks.ts). */
type Doing = { step?: string; note?: string; fold?: true; thinking?: true; local?: true; startedAt?: number; taskId?: string };

/** A sentence's first letter in upper case ("running a command" → "Running a command"). */
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** After a name and a colon a step reads on in lower case ("Running npm test" → "running npm test"; "PDF…" stays). */
const onward = (text: string) => text.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
/** What a run does in words ('' while it says nothing yet). */
const doingWords = (run: Doing): string => {
  if (run.taskId && askFor(run.taskId)) return waitsForYou(); // 24.1.16: its step waits for the person's click on a card – not "Running …"
  const doing = doingOf(run, settings.value?.profile?.language);
  if (doing?.trim()) return workNote(doing);
  const waited = run.local && run.startedAt !== undefined ? Date.now() - run.startedAt : 0; // 23.1.108 D: a local model's long silence
  return waited >= LOCAL_WAIT_MS ? localWaitText(Math.floor(waited / 60_000)) : '';
};

/** The one text for what a running run does now: "Reading invoices.pdf", "Running a command", "Folding its context"; "Working" while it says nothing yet. */
export function doingText(run: Doing): string {
  return capital(doingWords(run) || 'Working');
}

/** What a live bar line (LiveBar.tsx) says after the name: a part's label first, then what it does now (doingText). */
export function lineText(run: Doing & { split?: Parameters<typeof partLabel>[0] }): string {
  const doing = doingText(run);
  return run.split ? `${partLabel(run.split)} · ${doing}` : doing;
}

/** B-057: a split group's running parts as one note, "3 of 5 parts working" (splits/split-text.ts says the same). */
export function partsWorking(running: number, total: number): string {
  return `${running} of ${total} ${total === 1 ? 'part' : 'parts'} working`;
}

/** A chat's runs as its line reads them: one per run, a split group's running parts as one (B-057: never one per split). */
function lines(runs: ReadonlyArray<LiveEntry>): Array<{ agentId: string; doing: string }> {
  const out: Array<{ agentId: string; doing: string }> = [];
  const groups = new Map<string, { line: { agentId: string; doing: string }; running: number }>();
  for (const run of runs) {
    if (!run.split) { out.push({ agentId: run.agentId, doing: doingWords(run) }); continue; }
    const known = groups.get(run.split.groupId);
    if (known) { known.running++; known.line.doing = partsWorking(known.running, run.split.of); continue; }
    const line = { agentId: run.agentId, doing: partsWorking(1, run.split.of) };
    groups.set(run.split.groupId, { line, running: 1 });
    out.push(line);
  }
  return out;
}
/** "Ava, Mira +1" */
const names = (ids: readonly string[], nameOf: NameOf) => {
  const list = ids.map((id) => nameOf(id) ?? 'Agent');
  return list.slice(0, 2).join(', ') + (list.length > 2 ? ` +${list.length - 2}` : '');
};

/**
 * The full line from the chat's running runs: "Mira: cutting intro, Ava: running a command +1" ('' when none). In a 1:1
 * the avatar and the name already say who: its agent's line is only what it does ("Running a command").
 */
export function liveStatus(solo: string | undefined, runs: ReadonlyArray<LiveEntry>, nameOf: NameOf): string {
  const said = lines(runs).map(({ agentId, doing }) => (agentId === solo ? capital(doing || 'Working') : `${nameOf(agentId) ?? 'Agent'}${doing ? `: ${onward(doing)}` : ''}`));
  return said.slice(0, 2).join(', ') + (said.length > 2 ? ` +${said.length - 2}` : '');
}

/** A narrow sub line (a small window): one agent at work keeps its line ("Manager: running a command"); more agents, their names ("Ava, Mira +1"). */
export function liveShort(solo: string | undefined, runs: ReadonlyArray<LiveEntry>, nameOf: NameOf): string {
  const ids = lines(runs).map((line) => line.agentId);
  return solo || ids.length < 2 ? liveStatus(solo, runs, nameOf) : names(ids, nameOf);
}

/** A phone's sub line: a group's "Manager is working" or "Ava, Mira +1"; a 1:1 keeps its line ("Running a command"). */
export function liveNames(solo: string | undefined, runs: ReadonlyArray<LiveEntry>, nameOf: NameOf): string {
  const ids = lines(runs).map((line) => line.agentId);
  if (solo || !ids.length) return liveStatus(solo, runs, nameOf);
  return ids.length === 1 ? `${nameOf(ids[0]) ?? 'Agent'} is working` : names(ids, nameOf);
}

// ---------------------------------------------------------------- the model line

/** Effort as the person reads it (the composer's model menu uses the same words). */
export const EFFORT_LABEL: Record<Effort, string> = { none: 'None', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Very high', max: 'Max' };

const isEffort = (value: unknown): value is Effort => typeof value === 'string' && Object.prototype.hasOwnProperty.call(EFFORT_LABEL, value);
const VENDOR = /^(?:Claude|Anthropic|OpenAI|Google)\s+(?=\S)/i;

/** A model's short name: its display name without the vendor word ("Claude Opus 5.5" → "Opus 5.5"). */
export function shortModelName(name: string): string {
  return name.trim().replace(VENDOR, '');
}

/** "claude:claude-opus-5-5" → "claude-opus-5-5" (only when the run reports no display name). */
const bareId = (id: string) => id.slice(id.indexOf(':') + 1);

/**
 * What a live run runs on: "Opus 5.5 · High" from its live values (the runtime sets them at route time and after a
 * failover or rebuild); without them, its message's meta (model display name, effort); '' while it routes.
 */
export function modelLine(route: { model?: string; modelName?: string; effort?: string } | undefined, meta?: { model?: unknown; effort?: unknown }): string {
  const own = route?.modelName?.trim() || (route?.model ? bareId(route.model) : '');
  const name = own || (typeof meta?.model === 'string' ? meta.model.trim() : '');
  const effort = own ? route?.effort : meta?.effort;
  if (!name) return '';
  const short = shortModelName(name);
  return isEffort(effort) ? `${short} · ${EFFORT_LABEL[effort]}` : short;
}

/** The shown form of a temperature (shared/model/runs.ts shownTemperature): "0.3", "≈0.3". */
const SHOWN = new RegExp(`^${STANCE_MARK}?\\d{1,2}(?:\\.\\d{1,2})?$`);

/** B-083: a turn's temperature as the chat writes it – "T 0.3", "T ≈0.3" (the model samples at its own setting); '' without one. */
export function temperatureTag(shown: unknown): string {
  return typeof shown === 'string' && SHOWN.test(shown) ? `T ${shown}` : '';
}

/** Its title: "Temperature 0.3", or – marked ≈ – that the value is carried as stance. '' without one. */
export function temperatureTitle(shown: unknown): string {
  if (typeof shown !== 'string' || !temperatureTag(shown)) return '';
  return shown.startsWith(STANCE_MARK) ? `Temperature ${shown.slice(STANCE_MARK.length)}, carried as stance – this model samples at its own setting` : `Temperature ${shown}`;
}

/** An activity entry's or a run's temperature in its shown form (undefined without one). */
export function shownOf(value: { temperature?: number; temperatureSent?: boolean } | undefined): string | undefined {
  return value?.temperature !== undefined ? shownTemperature(value.temperature, value.temperatureSent) : undefined;
}

/** A model line with the turn's temperature after it ("Opus 5.5 · High · T 0.3"); the line alone without one or without a model. */
export function withTemperature(line: string, shown: unknown): string {
  const tag = temperatureTag(shown);
  return line && tag ? `${line} · ${tag}` : line;
}

/** F20/F21: the run a live bar line's Stop ends (LiveBar.tsx) – that agent's own run; a split part has none. */
export function barStopRun(run: { runId: string; split?: { groupId: string } }, mayCancel: boolean): string | undefined {
  return mayCancel && !run.split && run.runId ? run.runId : undefined;
}

/** The live bar's height a click inside its open lines took, and which lines were open then (LiveBar.tsx). */
export type KeptBar = { lines: string; height: number };

/** Which of the bar's lines are open, as one key: the runs' ids in bar order. */
export function openLines(runs: ReadonlyArray<{ runId: string }>, open: ReadonlySet<string>): string {
  return runs.filter((run) => open.has(run.runId)).map((run) => run.runId).join(' ');
}

/** The bar's fixed height while the same lines stay open: what opens inside them (a part's steps, older steps) grows
 *  within it and scrolls there, so the rows above the click stay put. A line opening, closing or ending lets go. */
export function keptHeight(kept: KeptBar | undefined, lines: string): number | undefined {
  return kept && lines && kept.lines === lines ? kept.height : undefined;
}
