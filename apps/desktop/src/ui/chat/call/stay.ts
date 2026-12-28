// 7.1.9: this page's stay in a call – from its Join to its hang-up, on whichever PC the page is meanwhile. Each Join gets an id
// of its own; the call's start, its spoken lines and its hang-up say it, so every PC can tell a leftover of the stay that is
// over from a person who came back (runtime/calls/stay.ts). A PC of an older Autark refuses the word: it is asked again without
// it and works as before. An app that starts again knows no stay, and its next Join makes a new one.
// Owns: the ids and what of them goes along. Never: starts, ends or repeats a call (realtime-call.ts, lost-pc.ts).

import type { SpeechMeta } from '../../../shared/model/chat.ts';
import type { rpc } from '../../lib/rpc.ts';
import { connectionFailure } from '../../lib/rpc-error.ts';

type Call = typeof rpc.call;
type Ask = (method: string, params: object, timeoutMs?: number) => Promise<unknown>;

/** `asked`: its start is on the way, `lost`: the connection lost the answer – the PC may have taken it, `left`: the person hung up – a late word of it still says this one. `nth`: which Join of this page it is. */
interface Stay { id: string; nth: number; state: 'asked' | 'lost' | 'in' | 'left'; before?: Stay }
/** One tap before the PC has given it a call id. Only its retries share this, never the chat's next tap. */
export interface StartAttempt { stay?: Stay }
let joins = 0;
const stays = new Map<string, Stay>();
/** Calls remembered at most, the oldest go first. */
const KEPT = 50;

const newStay = (state: Stay['state']): Stay => ({ id: [...crypto.getRandomValues(new Uint32Array(3))].map((part) => part.toString(36)).join(''), nth: ++joins, state });

/** The call's stay is this one now – unless the person pressed Join again since: an answer that comes late never takes the newer one's place. */
function keep(callId: string, stay: Stay): void {
  if ((stays.get(callId)?.nth ?? 0) > stay.nth) return;
  stays.delete(callId);
  stays.set(callId, stay);
  if (stays.size > KEPT) stays.delete(stays.keys().next().value!);
}

/** The person hangs up: what calls.end says, also when it is said again later. A Join after this is a new stay. */
export function leaving(callId: string): { callId: string; stay?: string } {
  const stay = stays.get(callId);
  if (!stay) return { callId };
  stay.state = 'left';
  return { callId, stay: stay.id };
}

/** What a leave says: the stay that is over, and whether nobody hung up (`dropped`: its start failed). */
interface Over { callId: string; stay?: string; dropped?: true }

/** Asks with the stay and `dropped`; a PC that does not know a word (it names it) is asked without it. */
async function ask(call: Ask, method: string, params: Partial<Over>, timeoutMs?: number): Promise<unknown> {
  try { return await call(method, params, timeoutMs); } catch (error) {
    const named = (error as { data?: { details?: { param?: unknown } } }).data?.details?.param;
    const word = (['stay', 'dropped'] as const).find((one) => params[one] !== undefined && named === `params.${one}`);
    if (!word) throw error;
    const { [word]: _word, ...known } = params;
    return ask(call, method, known, timeoutMs);
  }
}

/** A start whose answer the connection lost is the same Join when it is asked again; any other is a new one – also while the one before is on its way (hung up and pressed again). */
async function start(call: Ask, params: { callId?: string }, timeoutMs?: number, attempt?: StartAttempt): Promise<unknown> {
  const before = params.callId === undefined ? undefined : stays.get(params.callId);
  // Before the PC names the call, only this tap retries. A line can learn its call id meanwhile: a later explicit Join must not inherit 'lost'.
  const stay = params.callId === undefined && attempt ? (attempt.stay ??= newStay('asked'))
    : before?.state === 'lost' ? before : newStay('asked');
  if (stay.state === 'lost') stay.state = 'asked';
  else if (before && before.state !== 'left') stay.before = before; // until the PC has taken this one it may still have that one
  if (params.callId !== undefined) keep(params.callId, stay);
  try {
    const answer = await ask(call, 'calls.start', { ...params, stay: stay.id }, timeoutMs) as { callId: string };
    if (stay.state === 'asked') stay.state = 'in';
    delete stay.before;
    keep(answer.callId, stay);
    return answer;
  } catch (error) {
    if (stay.state === 'asked') stay.state = params.callId !== undefined && connectionFailure(error) ? 'lost' : 'in';
    throw error;
  }
}

/** A spoken line says its call's stay; one that no call was started for opens its own, and the end then says that. */
async function line(call: Ask, params: { speech: SpeechMeta }, timeoutMs?: number, attempt?: StartAttempt): Promise<unknown> {
  const { speech } = params;
  const stay = speech.call !== undefined ? stays.get(speech.call)
    : attempt?.stay && attempt.stay.state !== 'left' ? attempt.stay : newStay('in'); // a line can reach the PC before the answer to the quiet retry
  if (!stay) return call('messages.send', params, timeoutMs);
  const message = await call('messages.send', { ...params, speech: { ...speech, stay: stay.id } }, timeoutMs) as { meta?: { call?: { id?: string } } } | undefined;
  const callId = message?.meta?.call?.id;
  if (callId && callId !== speech.call && stay.state !== 'left') keep(callId, stay); // the PC opened a call for it
  return message;
}

/** The hang-up, for the stay it names and for those before it that the PC may still have because no newer start was answered. */
function end(call: Ask, over: Over, timeoutMs?: number): Promise<unknown> {
  const now = stays.get(over.callId);
  for (let one = now?.id === over.stay ? now?.before : undefined; one; one = one.before) void ask(call, 'calls.end', { ...over, stay: one.id }, timeoutMs).catch(() => undefined);
  return ask(call, 'calls.end', over, timeoutMs);
}

/** `call`, with the page's stay in what it says of a call. Every voice of the page asks through it. */
export function staying(call: Call, attempt?: StartAttempt): Call {
  const plain = call as unknown as Ask;
  return ((method: string, params: any, timeoutMs?: number) => {
    if (method === 'calls.start') return start(plain, params, timeoutMs, attempt);
    if (method === 'calls.end') return end(plain, params.stay === undefined ? { ...params, ...leaving(params.callId) } : params, timeoutMs);
    if (method === 'messages.send' && params?.speech?.live === true) return line(plain, params, timeoutMs, attempt);
    return plain(method, params, timeoutMs);
  }) as unknown as Call;
}
