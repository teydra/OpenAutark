// The texts of running work. `doingText` is the one text for what a run does now – its step, else its note, "Folding its
// context", "Working", or "Waits for you: allow a step" – for the live bar, header, chat row, Team and Work page alike.
// The chat header's live line: who works in this chat and what (lib/working.ts runsIn; all running parts of an agent fold into
// one number), in three lengths picked by width only (full, narrow window, phone), so a starting call never changes the text.
// The line opens the chat's live bar (LiveBar.tsx); a run's model line ("Opus 5.5 · High", plus " · T 0.3" with a
// temperature, "T ≈0.3" when it is only the agent's stance) is the bar line's title. barStopRun picks which run a bar
// line's Stop ends; keptHeight keeps the bar's height for a click inside its open lines.
// Owns: the texts, those Stop rules and when the bar keeps its height. Never: markup, widths or a name or model the rows do not give.

import type { Effort } from '../../shared/model/providers.ts';
import { STANCE_MARK, shownTemperature } from '../../shared/model/runs.ts';
import { workNote } from '../lib/format.ts';
import { partLabel } from '../splits/split-text.ts';
import { isHeld, WAITS_FOR_YOU } from '../tasks/asks.ts';
import { shortModelName } from '../lib/model-fit.ts';

/** What the texts read of a run: its step, note, fold and task (a task whose permission ask is open, or a chat turn whose held step's card stands in its chat, waits for the person, tasks/asks.ts). */
type Doing = { runId?: string; chats?: readonly string[]; step?: string; plain?: string; note?: string; fold?: true; thinking?: true; taskId?: string; split?: object };
/** A running run as these texts read it (an AgentActivity): its agent, what it does, its split part (B-057). */
type LiveEntry = Doing & { agentId: string };
type NameOf = (id: string) => string | undefined;

/** What a context fold's line says instead of its step (22.11.2026: the fold belongs in the bar, with a status that says so). */
export const FOLD_TEXT = 'Folding its context';

/** What a thought's line says to a person who does not read English (11.12.2026, Sara's round 2 S7): the model's own reasoning
 *  headline is in a language nobody chose, so they see this plain word instead. UI words stay English everywhere (Vera, #614). */
export const THINKING_TEXT = 'Thinking';

/** Whether the person reads English (the device's language: none, "en", "en-US"): only then a thought's headline is shown as it is. */
export function readsEnglish(code: string | undefined): boolean {
  const base = (code ?? '').trim().toLowerCase().split(/[-_]/)[0];
  return base === '' || base === 'en';
}

/** What a live run does now: a fold says so, else its step, else its note. A thought's headline (the model's own words, 11.12.2026) reads as "Thinking" to a person who does not read English (`language`: the device's). */
export function doingOf(run: Doing, language?: string): string | undefined {
  if (run.fold) return FOLD_TEXT;
  return run.thinking && run.step && !readsEnglish(language) ? THINKING_TEXT : run.step ?? run.note;
}

/** A sentence's first letter in upper case ("running a command" → "Running a command"). */
export const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
/** After a name and a colon a step reads on in lower case ("Running npm test" → "running npm test"; "PDF…" stays). */
const onward = (text: string) => text.replace(/^[A-Z](?=[a-z])/, (letter) => letter.toLowerCase());
/** What a run does in words ('' while it says nothing yet). */
const doingWords = (run: Doing): string => {
  if (isHeld(run)) return WAITS_FOR_YOU; // 24.1.16: its step waits for the person's click on a card – not "Running …"
  const doing = doingOf(run, navigator.language);
  return doing?.trim() ? workNote(doing) : '';
};

/** The one text for what a running run does now: "Reading invoices.pdf", "Running a command", "Folding its context"; "Working" while it says nothing yet. */
export function doingText(run: Doing): string {
  return capital(doingWords(run) || 'Working');
}

/** What a live bar line says while no helper wrote one: the step in the person's own words, never a file, command or tool (28.12.2026). A linked PC of an older version sends none: "Working". */
export function plainText(run: Doing & { waiting?: true }): string {
  if (isHeld(run) || run.step === WAITS_FOR_YOU) return WAITS_FOR_YOU;
  if (run.fold) return FOLD_TEXT;
  return run.plain ?? (run.waiting ? 'Waiting for something to finish' : 'Working');
}

/** The exact step behind a live bar line, for its title (LiveBar.tsx): a part's label first, then what it does now (doingText). */
export function lineText(run: Doing & { split?: Parameters<typeof partLabel>[0] }): string {
  const doing = doingText(run);
  return run.split ? `${partLabel(run.split)} · ${doing}` : doing;
}

/** A chat's runs as its line reads them: one per run, and an agent's running parts as one number over all its groups, "9 parts working" (CEO 19.12.2026). */
function lines(runs: ReadonlyArray<LiveEntry>): Array<{ agentId: string; doing: string }> {
  const out: Array<{ agentId: string; doing: string }> = [];
  const parts = new Map<string, { line: { agentId: string; doing: string }; running: number }>();
  for (const run of runs) {
    if (!run.split) { out.push({ agentId: run.agentId, doing: doingWords(run) }); continue; }
    const known = parts.get(run.agentId);
    if (known) { known.line.doing = `${++known.running} parts working`; continue; }
    const line = { agentId: run.agentId, doing: '1 part working' };
    parts.set(run.agentId, { line, running: 1 });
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

/** An effort's word, '' for anything else (a row's value may be unknown). */
export const effortLabel = (value: unknown): string => (typeof value === 'string' && Object.hasOwn(EFFORT_LABEL, value) ? EFFORT_LABEL[value as Effort] : '');

/** "claude:claude-opus-5-5" → "claude-opus-5-5" (only when the run reports no display name). */
const bareId = (id: string) => id.slice(id.indexOf(':') + 1);

/**
 * What a live run runs on: "Opus 5.5 · High" from its live values (the runtime sets them at route time and after a
 * failover or rebuild); without them, its message's meta (model display name, effort); '' while it routes.
 */
export function modelLine(route: { model?: string; modelName?: string; effort?: string } | undefined, meta?: { model?: unknown; effort?: unknown }): string {
  const own = route?.modelName?.trim() || (route?.model ? bareId(route.model) : '');
  const name = own || (typeof meta?.model === 'string' ? meta.model.trim() : '');
  if (!name) return '';
  return [shortModelName(name), effortLabel(own ? route?.effort : meta?.effort)].filter(Boolean).join(' · ');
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

/** the split part a live bar line's Stop ends – only that part, never its agent or the parts beside it. Parts are kept on the PC they run on, so one of a linked PC has no Stop here. */
export function barStopPart(run: { deviceId?: string; split?: { id: string } }, mayStop: boolean): string | undefined {
  return mayStop && !run.deviceId ? run.split?.id : undefined;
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

// ---------------------------------------------------------------- how long (b1 G3)

/** How long since `from`: "<1 min", "4 min", "1 h 5 min". */
export function sinceText(from: number, now: number): string {
  const minutes = Math.floor(Math.max(0, now - from) / 60_000);
  if (minutes < 1) return '<1 min';
  if (minutes < 60) return `${minutes} min`;
  const rest = minutes % 60;
  return `${Math.floor(minutes / 60)} h${rest ? ` ${rest} min` : ''}`;
}

/** A step this long is named beside the run's whole time (shorter ones change too fast to read). */
export const STEP_SHOWN_MS = 60_000;

/**
 * b1 G3 (person: "dass du 19 Minuten den gleichen Kommand läuft", "Oder ist es nur die Zeit, wie lange er arbeitet
 * insgesamt?"): the live bar's time says which time it is. `text`: "12 min total", or – while one step runs a minute or
 * longer – "this step 9 min · 12 min total"; `title`: the same in a sentence. A split part's run is the part's own whole run.
 * 2.1.189: a step that waits says so from its first second – "waiting 17 min · 40 min total".
 */
export function runTimes(run: { startedAt: number; stepSince?: number; waiting?: true; split?: object }, now: number): { text: string; title: string } {
  const total = sinceText(run.startedAt, now);
  const whole = run.split ? 'this part in all' : 'in all';
  if (run.waiting && run.stepSince !== undefined) {
    const waited = sinceText(run.stepSince, now);
    return { text: `waiting ${waited} · ${total} total`, title: `Waiting for ${waited} · working ${total} ${whole}` };
  }
  const step = run.stepSince !== undefined && run.stepSince > run.startedAt && now - run.stepSince >= STEP_SHOWN_MS ? sinceText(run.stepSince, now) : '';
  if (!step) return { text: `${total} total`, title: `Working ${total} ${whole}` };
  return { text: `this step ${step} · ${total} total`, title: `The same step for ${step} · working ${total} ${whole}` };
}

/** 2.1.189: runTimes' text in the pieces the bar draws. `now` counts now ("waiting 17 min"), `total` is the whole run beside
 *  it (" · 40 min total"); a text that is only a total stays whole in `now`. `said` is the word "waiting " when the line's
 *  words before it (`line`) begin with it already. A narrow chat hides `said` and `total` (live-bar.css). */
export function timePieces(text: string, line: string): { said: string; now: string; total: string } {
  const at = text.indexOf(' · ');
  const now = at < 0 ? text : text.slice(0, at);
  const said = line.startsWith('Waiting ') && now.startsWith('waiting ') ? 'waiting ' : '';
  return { said, now: now.slice(said.length), total: at < 0 ? '' : text.slice(at) };
}
