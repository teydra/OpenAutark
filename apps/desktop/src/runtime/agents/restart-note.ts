// The one line a turn gets when it starts again after something went wrong (owner 29.11.2026, Einfach-Runde: "Wenn ein
// Timeout oder Fehler die KI neu startet, bekommt sie einen kurzen Text als Input – was schiefging, warum sie wieder läuft –,
// damit sie es selbst versteht"). Every restart builds it here and nowhere else: a failed turn's wake that goes back
// (agents/turn-finish.ts waitAfter, Einfach-Runde 2 point 3), a task's recovery after a restart (tasks/ownership.ts, system/install-record.ts), a failover to another
// account or engine inside the turn and a session renewal (turn.ts → interruption-context.ts), a stall cut (stall-watch.ts), a
// held split part starting again (splits/holds.ts).
//   "My last turn stopped: Codex gave no output for 10 minutes. I continue on Claude Code (Main) with the same context."
//   "My last turn hit the plan's limit at 14:05. I am running again after the limit reset."
// It is built from what is recorded (the error's code, message and details, the failed and the new account's names, the time) –
// one sentence for what went wrong, one for why it runs again, at most RESTART_MAX characters, no secret, no e-mail address,
// no token, no link, and no device ("the PC"): a device is named only where a caller passes its name.
// Owns: the wording and the cause of an error. Never: reads state, posts anything or decides whether to restart.

import { isDeclined } from '../engines/shared.ts';
import { PROVIDER_NAMES, type Account } from '../../shared/model/providers.ts';
import { isDefaultLabel } from '../../shared/model/plan-names.ts';
import { isPluginAuthor } from '../../shared/model/external-contacts.ts';
import type { Task } from '../../shared/model/tasks.ts';
import { excerpt } from '../../shared/text/chat-names.ts';
import { maskKeyShapes } from '../secrets/redact.ts';
import { CRASH_ERROR } from '../store/runs.ts';
import { CLOSED_ERROR } from '../runs/journal.ts';
import { PROGRAM_ENDED } from '../system/phone-programs.ts';
import { STALL_MESSAGE, SWITCHED_OFF_MESSAGE } from './stall-watch.ts';

/** The longest line. */
export const RESTART_MAX = 200;
/** The causes whose error message goes into the line (the others say all there is to say). */
export const DETAILED: ReadonlySet<string> = new Set(['unavailable', 'timeout', 'cut', 'error']);

export type RestartCause =
  | 'stall'        // the engine gave no output for a while (stall-watch.ts)
  | 'limit'        // a usage limit
  | 'declined'     // the model declined the request (agents/declined.ts)
  | 'unavailable'  // no model or account reachable
  | 'timeout'      // the model timed out
  | 'ended'        // Android ended the engine's program (system/phone-programs.ts)
  | 'switched_off' // the person switched the account off while the turn ran
  | 'session'      // the engine's session could not continue
  | 'restart'      // the app restarted or crashed
  | 'moved'        // its agent moved to another PC while it ran (a split part, splits/handover.ts)
  | 'cut'          // cut off by a stop or an interrupt
  | 'wait'         // a split part that waited for an account
  | 'error';       // anything else (its message follows)

export interface RestartInput {
  cause: RestartCause;
  /** The engine or account that failed ("Codex", "Claude Code (Main)"), see accountName. */
  engine?: string;
  /** How long the engine was silent (stall). */
  quietMs?: number;
  /** When it happened, as a clock text ("14:05"). */
  at?: string;
  /** Where the work goes on after a failover ("Claude Code (Main)"); absent: the same one, later. */
  to?: string;
  /** What it was working on, short (onTask). */
  on?: string;
  /** A split part's attempt, not a turn. */
  part?: boolean;
  /** The error's message, for cause 'error' (cleaned and cut here). */
  detail?: string;
}

/** How the line names a task: by its title, a plugin's by its id – its words and whose they are do not fit in this short line. */
export const onTask = (task: Pick<Task, 'id' | 'title' | 'createdBy'>): string => (isPluginAuthor(task.createdBy) ? task.id : excerpt(task.title, 60));

/** The members of an error the cause is read from (WorkforceErrorData fits). */
export interface ErrorLike { code?: string; message?: string; details?: Record<string, unknown> }

/** What an error says about why the turn stopped (message-only: a stored run's error text). */
export function causeOf(error: ErrorLike | string | undefined): RestartCause {
  const e: ErrorLike = typeof error === 'string' ? { message: error } : error ?? {};
  const message = e.message ?? '';
  if (e.details?.stalled === true || message === STALL_MESSAGE) return 'stall';
  if (e.details?.switchedOff === true || message === SWITCHED_OFF_MESSAGE) return 'switched_off';
  if (e.details?.androidEnded === true || message === PROGRAM_ENDED) return 'ended';
  if (e.details?.rebase === true) return 'session';
  if (isDeclined(e)) return 'declined';
  if (message === CRASH_ERROR || message === CLOSED_ERROR) return 'restart';
  if (e.code === 'rate_limited' || /usage limit|rate limit|limit reached|quota/i.test(message)) return 'limit';
  if (e.code === 'timeout') return 'timeout';
  if (e.code === 'unavailable') return 'unavailable';
  if (e.code === 'cancelled') return 'cut';
  return 'error';
}

/** "Codex", or "Claude Code (Main)" when the person named the account – never an e-mail address. */
export function accountName(account: Pick<Account, 'provider' | 'label'>): string {
  const base = PROVIDER_NAMES[account.provider] ?? String(account.provider);
  const label = account.label.trim();
  return !label || label.includes('@') || isDefaultLabel(label, base) ? base : `${base} (${excerpt(label, 30)})`;
}

/** Text that is safe to put in a line: no e-mail address, key shape, link or long opaque token; one line. */
function clean(text: string, max: number): string {
  const plain = maskKeyShapes(text)
    .replace(/\S*@\S*/g, '')
    .replace(/https?:\/\/\S+/gi, '')
    .replace(/secret:\/\/\S+/gi, '')
    .replace(/[A-Za-z0-9_\-+/=]{24,}/g, '')
    .replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const whole = plain.replace(/[.\s]+$/, '');
  return whole.length > max ? `${whole.slice(0, max - 1).trimEnd()}…` : whole;
}

function span(ms: number): string {
  const minutes = Math.round(ms / 60_000);
  if (minutes >= 1) return `${minutes} minute${minutes === 1 ? '' : 's'}`;
  const seconds = Math.max(1, Math.round(ms / 1000));
  return `${seconds} second${seconds === 1 ? '' : 's'}`;
}

/** What went wrong, as the end of "My last turn …". */
function what(input: RestartInput, detail: string): string {
  const who = input.engine ? clean(input.engine, 40) : '';
  const at = input.at ? ` at ${clean(input.at, 30)}` : '';
  const why = detail ? ` (${detail})` : '';
  switch (input.cause) {
    case 'stall': return `stopped: ${who || 'the engine'} gave no output${input.quietMs ? ` for ${span(input.quietMs)}` : ' for a long time'}`;
    case 'limit': return `hit the plan's limit${at}`;
    case 'declined': return `stopped: ${who ? `the model on ${who}` : 'the model'} declined the request`;
    case 'unavailable': return `stopped: ${who ? `${who} was not reachable` : 'no model or account was reachable'}${at}${why}`;
    case 'timeout': return `stopped: ${who || 'the model'} timed out${at}${why}`;
    case 'ended': return `was cut off${at}: Android probably ended ${who || 'its program'} (a phone allows few side by side)`;
    case 'switched_off': return `stopped: ${who ? `${who} was` : 'its account was'} switched off`;
    case 'session': return 'stopped: its session could not continue';
    case 'restart': return `was cut off${at} (the app restarted)`;
    case 'moved': return `was cut off${at} (my agent moved to another PC)`;
    case 'cut': return `was cut off${at} (${detail || 'a restart or a stop'})`;
    case 'wait': return 'did not start: no account could run it (a usage limit or an outage)';
    default: return `stopped${at} with an error${detail ? `: ${detail}` : ''}`;
  }
}

/** Why it runs again, and where. */
function next(input: RestartInput): string {
  const to = input.to ? clean(input.to, 60) : '';
  if (to) return `I continue on ${to} with the same context.`;
  switch (input.cause) {
    case 'limit': return 'I am running again after the limit reset.';
    case 'restart':
    case 'ended':
    case 'moved':
    case 'cut': return input.part ? 'I do the part again; its reads and checks are safe to repeat.' : 'I check what it already did, then continue.';
    case 'wait': return input.part ? 'I start again now that an account can run it.' : 'I run again now that an account can.';
    default: return 'I run again with the same context.';
  }
}

/** The one restart line (see the header); at most RESTART_MAX characters. */
export function restartNote(input: RestartInput): string {
  const unit = input.part ? 'attempt on this part' : 'turn';
  const on = !input.part && input.on ? ` on "${clean(input.on, 60)}"` : '';
  const head = `My last ${unit}${on} `;
  const tail = ` ${next(input)}`;
  const base = `${head}${what(input, '')}.${tail}`;
  const room = RESTART_MAX - base.length - 3; // ": " or " (…)" around the detail
  const detail = DETAILED.has(input.cause) && input.detail && room > 8 ? clean(input.detail, room) : '';
  const line = `${head}${what(input, detail)}.${tail}`;
  return line.length > RESTART_MAX ? `${line.slice(0, RESTART_MAX - 1).trimEnd()}…` : line;
}

/** Whether a note is a restart line (a wake note that says what the turn's own cut-off note says is dropped). */
export function isRestartNote(text: string): boolean {
  return text.length <= RESTART_MAX && /^My last (?:turn|attempt on this part)\b/.test(text) && /[.…] I (?:continue|am running|run|check|start)\b/.test(text);
}
