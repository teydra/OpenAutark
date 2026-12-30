// One dictation at Claude Code's input line: Space starts it, Space ends it, and the words come back through the hook.
// Claude Code stops by itself after a minute without words and after ten minutes. While the take still runs, the words so
// far are gathered and it listens again. Where somebody was speaking at that moment, words are missing, and the take fails
// instead of giving a part as if it were all: whoever asked has the recording and can hear it another way.
// Owns: the keys of a dictation, when its words are complete, an empty line for the next one, closing the microphone again.
// Never: starts the program (voice/claude/hidden.ts), or logs a word.

import type { HiddenClaude } from './hidden.ts';
import { ClaudeEarError, problemIn, saysNoWords, type EarReason } from './look.ts';

const SPACE = ' ';
const ENTER = '\r';
const ESC = '\x1b';
/** Ctrl+U: deletes from the cursor, which stands at the end, to the start of the row. */
const CLEAR_ROW = '\x15';
/** How often the end of a recording is looked at. */
const STEP = 40;

/** Takes the text of a blocked prompt out of the input line again. False when it stays there. */
export async function clear(program: HiddenClaude, signal?: AbortSignal): Promise<boolean> {
  if (!program.leftover) return true;
  const { times } = program;
  await program.until(() => (program.look().input ? true : undefined), times.back, signal); // it takes a moment to come back
  for (const end = Date.now() + times.listen; Date.now() < end;) {
    const { input } = program.look();
    if (input === '') { program.leftover = false; return true; }
    if (input) program.press(CLEAR_ROW);
    await program.until(() => (program.look().input === input ? undefined : true), times.settle, signal);
  }
  return false;
}

/** Taps and resolves once it shows that it records. `unclear` is the reason when it does not say why it doesn't. */
export async function listen(program: HiddenClaude, signal: AbortSignal, unclear: EarReason): Promise<void> {
  const { times } = program;
  const free = () => { const look = program.look(); return look.input === '' && !look.recording ? true : undefined; };
  // Space only starts a recording on an empty line
  if (!(await clear(program, signal)) || !(await program.until(free, times.settle, signal))) throw new ClaudeEarError(unclear);
  const before = program.look().notes; // a message of the last take can still stand there
  program.tapped = true;
  program.press(SPACE);
  const seen = await program.until(() => {
    const look = program.look();
    if (look.recording) return 'recording';
    return look.notes === before ? undefined : problemIn(look.notes);
  }, times.listen, signal);
  if (seen === 'recording') return;
  const reason = seen ?? problemIn(program.look().notes);
  throw new ClaudeEarError(!reason || reason === 'stopped' ? unclear : reason);
}

/** Follows a recording that runs until `asked` says stop, and gives all its words. */
export async function hear(program: HiddenClaude, asked: () => boolean, signal: AbortSignal): Promise<string> {
  const { times } = program;
  const parts: string[] = [];
  let spoke = Date.now();
  for (let again = false; ; again = true) {
    const from = program.heard.length;
    const shown = await follow(program, from, asked, signal);
    const stop = asked();
    if (!stop && shown.last && Date.now() - shown.last < times.talking) throw new ClaudeEarError('stopped');
    if (again && shown.first && shown.first - shown.since < times.early) throw new ClaudeEarError('stopped');
    const words = (await gather(program, from, shown.text, stop, signal)).trim();
    program.tapped = false;
    if (words) { parts.push(words); spoke = Date.now(); }
    if (stop || asked()) return parts.join(' ');
    if (Date.now() - spoke > times.silence) throw new ClaudeEarError('stopped', 'Claude Code stopped listening, because nobody said anything for a while.');
    await listen(program, signal, 'stopped');
  }
}

/** What the input line showed while it recorded, with the times of the first and the last change. */
interface Shown { text: string; since: number; first?: number; last?: number }

/** Resolves when the recording is over or `asked` says stop. */
async function follow(program: HiddenClaude, from: number, asked: () => boolean, signal: AbortSignal): Promise<Shown> {
  const { times } = program;
  const shown: Shown = { text: '', since: Date.now() };
  const over = () => asked() || program.heard.length > from;
  const end = shown.since + times.round;
  for (;;) {
    const seen = await program.until(() => {
      const look = program.look();
      if (look.recording && look.input && look.input !== shown.text) {
        shown.text = look.input;
        shown.last = Date.now();
        shown.first ??= shown.last;
      }
      return over() || !look.recording ? true : undefined;
    }, Math.max(0, end - Date.now()), signal);
    if (!seen) throw new ClaudeEarError('stopped');
    if (over()) return shown;
    // the sign is gone for a moment while the screen is painted: only one that stays away counts
    const back = await program.until(() => (over() || program.look().recording ? true : undefined), Math.min(150, times.settle), signal);
    if (!back || over()) return shown;
  }
}

/** The words of a recording that is over, or that `stop` ends now. '' only when Claude Code says there were none. */
async function gather(program: HiddenClaude, from: number, shown: string, stop: boolean, signal: AbortSignal): Promise<string> {
  const { times } = program;
  const end = Date.now() + times.words;
  let tapped = !stop;
  let entered = false;
  let line = '';
  let since = 0;
  let none = 0;
  for (; Date.now() < end; await program.rest(STEP, signal)) {
    if (program.heard.length > from) return program.heard.slice(from).join(' ');
    const look = program.look();
    if (look.recording) {
      if (!tapped) { program.press(SPACE); tapped = true; }
      continue;
    }
    const seen = line || shown || look.input;
    const problem = problemIn(look.notes);
    if (problem) throw new ClaudeEarError(seen ? 'stopped' : problem);
    if (look.input && look.input !== line) { line = look.input; since = Date.now(); }
    else if (look.input && !entered && Date.now() - since >= times.still) {
      program.press(ENTER); // one or two words, or those it kept when it stopped by itself, wait for it
      entered = true;
    } else if (!look.input && !seen && saysNoWords(look.notes)) {
      none ||= Date.now(); // the message of an earlier recording can show for a moment
      if (Date.now() - none >= times.settle) return '';
    } else none = 0;
  }
  throw new ClaudeEarError('stopped');
}

/** After a take that was thrown away: the microphone is closed, or the program is ended. */
export async function hush(program: HiddenClaude): Promise<void> {
  if (!program.tapped || program.ended) return;
  try {
    // the tap may just have been pressed: its recording is waited for, then thrown away
    if (await program.until(() => program.look().recording || undefined, Math.min(1000, program.times.listen))) {
      program.press(ESC);
      const closed = () => { const look = program.look(); return !look.recording && look.input === '' ? true : undefined; };
      if (await program.until(closed, 2000)) { program.tapped = false; return; }
    }
  } catch { /* it ended meanwhile */ }
  await program.end();
}
