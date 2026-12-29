// Reads Claude Code's screen: which question it asks before it is ready, what its input line holds, whether it records, and
// what its voice mode says went wrong. The sentences were read in Claude Code 2.1.358 and its documentation.
// Its messages stand in two places only, right above the input line and below it. Just those are searched: the rest of the
// screen can hold what a person said, and somebody may well dictate "no speech detected".
// Owns: these signs, the reasons an ear can fail for, and the sentence for each. Never: presses a key, or passes on what stands there.

import { WorkforceError } from '../../../shared/errors.ts';
import type { Screen } from './screen.ts';

/**
 * Why Claude Code gave no words. program: not here, or not ready to be used. unsupported: it cannot record on this PC at
 * all, however often it is tried. login: not signed in, or a plan without voice. microphone: no access, none there, or no
 * sound from it. silent: it did not start listening. stopped: it ended in the middle, or words may be missing.
 */
export type EarReason = 'program' | 'unsupported' | 'login' | 'microphone' | 'silent' | 'stopped';

const SAID: Record<EarReason, string> = {
  program: 'Claude Code is not ready on this PC. Install it in Settings › Models.',
  unsupported: 'Claude Code cannot record on this PC: a part it needs for sound is missing or was blocked. On Windows, Smart App Control can be the reason.',
  login: 'Claude Code cannot listen with this login. It needs a Claude subscription; sign in again in Settings › Models.',
  microphone: 'Claude Code gets no sound from the microphone. Allow microphone access for desktop apps and check which microphone is the default.',
  silent: 'Claude Code did not start listening. Try again.',
  stopped: 'Claude Code stopped listening, so words may be missing.',
};

/** A sentence a person can read; the reason also travels in `details.reason`. */
export class ClaudeEarError extends WorkforceError {
  readonly reason: EarReason;

  constructor(reason: EarReason, message: string = SAID[reason]) {
    super('unavailable', message, { details: { reason } });
    this.reason = reason;
  }
}

/** What it asks before its input line is there. question: one that says itself that Esc closes it; closed, it changes nothing. */
export type Question = 'trust' | 'login' | 'setup' | 'question';

export interface Look {
  question?: Question;
  /** What the input line holds ('' when only its faint example stands there); undefined while there is none. */
  input?: string;
  recording: boolean;
  /** The messages above and below the input line. */
  notes: string;
}

const RULE = /^─{20}/;
const PROMPT = /^\s*[>❯]/;
/** The foot of a dialog. It can have two long lines and a marked answer too, and Enter would choose that one. */
const DIALOG = /enter to confirm\s*·/i;
const RECORDING = /\bREC · tap|\blistening…/;

function questionOf(all: string): Question | undefined {
  if (/trust this folder/i.test(all)) return 'trust';
  if (/select login method|paste code here|sign in to continue/i.test(all)) return 'login';
  if (/let's get started|choose the text style/i.test(all)) return 'setup';
  if (/esc to (close|cancel)/i.test(all)) return 'question';
  return DIALOG.test(all) ? 'setup' : undefined;
}

export function lookAt(screen: Screen): Look {
  const lines = screen.lines();
  const rules = lines.flatMap((line, row) => (RULE.test(line) ? [row] : []));
  const top = rules.at(-2);
  const bottom = rules.at(-1);
  const all = lines.join('\n');
  if (top === undefined || bottom === undefined || !PROMPT.test(lines[top + 1] ?? '') || DIALOG.test(all)) {
    return { question: questionOf(all), recording: false, notes: '' };
  }
  const input = screen.firm().slice(top + 1, bottom).join(' ').replace(PROMPT, '').replace(/\s+/g, ' ').trim();
  const notes = [lines[top - 1] ?? '', ...lines.slice(bottom + 1)].map((line) => line.trim()).filter(Boolean).join('\n');
  return { input, notes, recording: RECORDING.test(notes) };
}

/** Whether "Yes, I trust this folder" is the marked answer. */
export const trustMarked = (screen: Screen): boolean => screen.lines().some((line) => /^\s*[>❯]\s*Yes, I trust/i.test(line));

const PROBLEMS: ReadonlyArray<readonly [RegExp, EarReason]> = [
  [/native audio module|native recording unavailable|no audio (recording )?tool|needs SoX|audio recorder/i, 'unsupported'],
  [/microphone access is denied|needs a microphone|no audio device|couldn't open one|lost the microphone|No audio detected/i, 'microphone'],
  [/needs a claude|claude\.ai (login|account|sign-in)|WebSocket upgrade rejected with HTTP 4|turned off by|disabled by your organi[sz]ation|not logged in|run \/login/i, 'login'],
  [/voice connection failed|voice stream error|dictation error|lost the connection|voice input is (failing|paused)|Recording failed|voice mode isn't available|lost focus|terminal detached/i, 'stopped'],
];

/** What voice mode says went wrong; undefined when it says nothing of the kind. */
export function problemIn(notes: string): EarReason | undefined {
  return PROBLEMS.find(([sign]) => sign.test(notes))?.[1];
}

/** It listened and there were no words. */
export const saysNoWords = (notes: string): boolean => /No speech detected|with no new words/i.test(notes);
