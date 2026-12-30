// Dictation through Claude Code on this PC, where the person chose it (the question of hear-choice.ts, or Settings › Models). It listens to the PC's
// own microphone, so it starts before the take's microphone opens and runs beside it (lib/live-ear.ts). It notices by itself when that does not work:
// then the question comes back with one sentence why, or, where something else hears, that hears the take. The recording is kept either way.
// Owns: when Claude is asked to listen, and what is said when it does not. Never: the yes (claude-yes.ts), the program (runtime/voice/claude) or the take.

import { DictationCancelled, type LiveEar } from '../lib/dictation-take.ts';
import { errorText } from '../lib/rpc-error.ts';
import { rpc } from '../lib/rpc.ts';
import { pushToast } from '../lib/toasts.ts';
import { claudeHears, hearAskOf, onlyRecords, openHearAsk, restClaude, stillHere } from './hear-choice.ts';
import { localModels } from './speech-models.ts';

/** Claude Code as the ear of the take `start` is about to record; undefined: it is not chosen here, or this take is to have no words. Asked in the start's first step. */
export function claudeLive(start: () => Promise<void>, keeps: boolean, field: string): LiveEar | undefined {
  if (!claudeHears() || (keeps && onlyRecords())) return undefined;
  const ask = hearAskOf(start, keeps, field);
  const take = crypto.randomUUID();
  let over = false;
  let why: string | undefined; // it ended by itself: its reason
  const nothingElse = () => localModels.peek()?.hears === 'missing';
  const askAgain = (why: string) => {
    if (stillHere(ask)) openHearAsk({ ...ask, why });
    else pushToast({ title: 'Claude Code heard nothing', body: why, tone: 'error' });
  };
  const cancel = () => {
    if (over) return;
    over = true;
    void rpc.call('voice.claudeCancel', { take }).catch(() => undefined);
  };
  return {
    async start() {
      try {
        await rpc.call('voice.claudeStart', { take, language: navigator.language });
        return true;
      } catch (error) {
        if (over) throw new DictationCancelled();
        cancel(); // it may still be starting there
        const reason = errorText(error);
        if (nothingElse()) { askAgain(reason); throw new DictationCancelled(); }
        restClaude(); // said once: until it is chosen again, this window goes straight to what hears
        pushToast({ title: 'Claude Code is not listening', body: `${reason} Your speech is turned into text another way for now.`, tone: 'info' });
        return false;
      }
    },
    async stop() {
      try { return (await rpc.call('voice.claudeStop', { take })).text; } catch (error) { why = errorText(error); throw error; }
    },
    cancel,
    missed(kept) { if (nothingElse()) askAgain(`${why ?? 'Claude Code heard no words.'}${kept ? ' Your recording is kept.' : ''}`); },
  };
}
