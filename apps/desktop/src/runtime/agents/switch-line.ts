// Wording of the quiet "model switched" status line (RT5; B-083, owner 08.11.: the switches in the chat, "jeweil Agent Name",
// "und dass es wirklich auch stimmt"): "<Agent> → <model> · <effort>[ · temperature T[ (stance)]] – <why>", at most 120
// characters. The chat shows the text and the agent reads the same text, so both know why it changed. A failover says what
// happened to the model before; the same model on another account names no account (labels may hold an e-mail address).
// Owns: these texts. Never: posts lines (route-line.ts does) or reads state.

import type { Effort } from '../../shared/model/providers.ts';
import { temperatureText } from '../../shared/model/runs.ts';

/** Longest status text (the chat line and the agent's delta stay one short line). */
export const STATUS_MAX = 120;

/** B-083: why of a temperature the agent asked for (model.set) and of its model.set inside the running turn. */
export const REQUESTED_WHY = 'requested by me';

/** What a turn runs on, as the line names it. */
export interface SwitchTo { modelName: string; effort: Effort; temperature?: number; sent?: boolean }

/** Cuts at a word boundary when one is near and ends with "…". */
export function capText(text: string, max = STATUS_MAX): string {
  const clean = text.replace(/\s+/g, ' ').trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space >= max * 0.6 ? cut.slice(0, space) : cut).replace(/[\s·—–→-]+$/u, '')}…`;
}

/** "Claude Opus 5.5 · high · temperature 0.3 (stance)". */
function runsOnText(to: SwitchTo): string {
  const warmth = to.temperature === undefined ? '' : ` · temperature ${temperatureText(to.temperature)}${to.sent ? '' : ' (stance)'}`;
  return `${to.modelName} · ${to.effort}${warmth}`;
}

/** "Mara → Claude Opus 5.5 · high – my model". */
export function switchText(agent: string, to: SwitchTo, why?: string): string {
  return capText(`${agent} → ${runsOnText(to)}${why ? ` – ${why}` : ''}`);
}

/** The failover line: the model (or account) the turn moved away from and why. */
export function failoverText(agent: string, to: SwitchTo, input: { failedName: string; sameModel: boolean; limited: boolean; switchedOff?: boolean }): string {
  if (input.sameModel) {
    const why = input.limited ? 'the first one hit its usage limit' : input.switchedOff ? 'the first one was switched off' : 'the first one is unavailable right now';
    return capText(`${agent} → another account · ${runsOnText(to)} – ${why}`);
  }
  return switchText(agent, to, input.limited ? `${input.failedName} hit its usage limit` : input.switchedOff ? `${input.failedName} was switched off` : `${input.failedName} is unavailable right now`);
}
