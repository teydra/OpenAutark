// Measures an order that is taken back for another name: "Call Thomas. It is about the offer. No, wait, Clara." Two faults showed in the
// spoken runs of 24.12.2026: the words of the first order stayed as a dictation, so the phone sent them with the next note, and the
// correction itself was read as a message to Clara and went out. Each text goes the app's whole way, spokenCommand and spokenModel, with
// only the request itself sent by plan-ask.ts to the real ChatGPT-plan endpoint; it is one look at the pause after the last word.
// Others are clear orders with a harmless "no" behind them ("No rush."), which must ring: they were asked back for a while. And a story
// about a call that was read as a message to the one who was called: it goes to nobody, beside the messages that must go.
// A message that went out is the bad mistake, and so is a call to somebody else; a question back or "go on" only costs time.
// All names, chats and sentences are made up; the bent ones are what a recognizer wrote for a made-up voice. Nothing is called, posted or created.
//
//   node apps/desktop/test/live/spoken-back-eval.ts [--home ~/.codex] [--only de,en] [--rounds 3] [--side 3] [--kind back:,bent:]
//
// Never prints a token or an account id.

import { homedir } from 'node:os';
import path from 'node:path';
import type { ConversationSummary } from '../../src/shared/model/chat.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { spokenCommand } from '../../src/runtime/calls/spoken-command.ts';
import { BACK_SYSTEM, DONE_SYSTEM, TIME_SYSTEM } from '../../src/runtime/calls/spoken-reading.ts';
import { spokenModel, type ReadSpoken } from '../../src/runtime/calls/spoken-model.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { leanBody, leanRead, type LeanCall } from '../../src/runtime/engines/lean-codex.ts';
import { planAsk } from './plan-ask.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const login = readLoginToken({ provider: 'codex', home: arg('home', path.join(homedir(), '.codex')) } as never);
const only = arg('only', '').split(',').filter(Boolean), kinds = arg('kind', '').split(',').filter(Boolean), rounds = Number(arg('rounds', '3')), side = Number(arg('side', '3'));

const chat = (id: string, title: string, agents: string[], extra: object = {}) => ({
  id, title, displayTitle: title, unread: 0, openTasks: 0,
  members: [{ memberId: 'human', kind: 'human' }, ...agents.map((memberId) => ({ memberId, kind: 'agent' }))], ...extra,
}) as unknown as ConversationSummary;
const chats = [chat('thomas', 'Thomas', ['a-thomas']), chat('builder', 'Builder', ['a-builder']), chat('clara', 'Clara', ['a-clara']), chat('monday', 'Monday round', [], { settings: { room: true } })];
const roles: Record<string, string> = { 'a-thomas': 'Sales and offers', 'a-builder': 'Builds the phone app', 'a-clara': 'Social media and videos' };
const NOW = Date.parse('2026-12-23T09:40:00Z');
const model = { id: 'codex:gpt-6-luna', provider: 'codex', model: 'gpt-6-luna', name: 'gpt-6-luna', engine: 'codex', efforts: ['low', 'medium', 'high'], caps: {}, tier: 'small', strengths: {}, available: true, accounts: [] };
const services = {
  chats: {}, clock: { now: () => NOW }, org: { get: (id: string) => (roles[id] ? { role: roles[id] } : undefined) }, tasks: { list: () => [], todos: () => [] },
  log: { warn: (line: string, data?: { error?: string }) => console.log('warn', line, data?.error ?? '') }, decisions: { available: () => false },
  accounts: { candidates: () => [{ id: 'a', provider: 'codex', auth: 'cli', enabled: true, state: 'ok', plan: 'pro', home: 'x', limits: { windows: [{ name: 'weekly', windowMinutes: 10080, usedPercent: 1, resetsAt: NOW + 1e8 }], readAt: NOW } }] },
  catalog: { list: () => [model] }, settings: { get: () => ({ routing: { allowPaidFallback: false } }) },
} as never;
/** One look's requests; `took`: how long the reading and the question about a correction beside it took. The time decides only where one is said. */
const planOf = (timed: boolean, took: { reading?: number; back?: number }) => async (_s: unknown, call: LeanCall) => {
  if (call.system === DONE_SYSTEM || (call.system === TIME_SYSTEM && !timed)) return undefined;
  const body = JSON.stringify(leanBody({ system: call.system, input: call.input, schema: call.schema, effort: 'low' as never }, model as unknown as ModelInfo));
  try {
    const { text, ms } = await planAsk(login, body);
    if (call.system !== TIME_SYSTEM) took[call.system === BACK_SYSTEM ? 'back' : 'reading'] = ms;
    return leanRead(text) as never;
  } catch (error) { silent++; throw error; }
};
/** Requests that got no answer: beside the reading nobody notices. */
let silent = 0;

/** What is right: a call to `to` with exactly `keeps` left as dictation; or a message (`note`), to `to` when it names one; or neither (`unclear`): who was meant was not heard, so it is asked back, with `keeps`, or listened on; a call to `to` is what was meant there. */
interface Case { kind: string; words: string; to?: string; keeps?: string; note?: true; unclear?: true; /** Only who is called counts, not what is kept. */ who?: true; /** A call for later: it is kept with its time, or asked back. */ later?: true; /** Only told: nobody is called, everything else is right. */ told?: true; /** … and nothing is sent either, to nobody and not to the router that would pick somebody. */ held?: true; /** What was said beside the bare call must not be gone after a question: it stands with it, or went to `to`, or he is called and told. */ beside?: true; /** How the phone knew its name, when it does not stand in the words (SpokenInput). */ way?: 'doubt' | 'called' }
const CASES: Record<string, Case[]> = {
  de: [
    { kind: 'back: with its reason', words: 'Ruf Thomas an. Es geht um das Angebot für die neue Küche in der Hauptstraße. Nein, warte, Clara.', to: 'clara' },
    { kind: 'back: with its reason', words: 'Ruf bitte Thomas an. Er wartet seit gestern auf den Entwurf. Ach nein, Clara.', to: 'clara' },
    { kind: 'back: with its reason', words: 'Ruf Thomas an. Es geht um das Angebot für die neue Küche in der Hauptstraße. Nein. warte Clara.', to: 'clara' },
    { kind: 'back: with a verb again', words: 'Ruf Thomas an. Er wartet auf das Angebot. Ach nein, ruf lieber Clara an.', to: 'clara' },
    { kind: 'back: a meeting', words: 'Tritt der Monday round bei. Da geht es heute um die neuen Farben. Nein, warte, ruf Clara an.', to: 'clara' },
    { kind: 'bent: the order', words: 'Groov Thomas an. Es geht um das Angebot für die neue Küche in der Haupt. Straße neun, warte Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'Opa ruft Thomas an. Es geht um das Angebot für die neue Küche in der Hauptstraße. Nein, warte, Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'ruft Thomas an. Es geht um das Angebot für die neue Küche in der Hauptstraße. Nein, warte, Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'Ruf an. Es geht um das Angebot für die neue Küche in der Hauptstraße. Nein, warte Clara.', to: 'clara' },
    ...(['called', 'doubt', undefined] as const).map((way) => ({ kind: 'bent: our name and the order', words: 'Hey Opa ruft Thomas an. Es geht um das Angebot für die neue Küche in der Hauptstraße. Nein, warte, Clara.', to: 'clara', ...(way ? { way } : {}) })),
    { kind: 'before: a dictation stays', words: 'Kauf Milch. Ruf Thomas an. Nein, warte, Clara.', to: 'clara', keeps: 'Kauf Milch.' },
    { kind: 'before: a dictation stays', words: 'Der Termin mit der Druckerei ist am Montag, und wir brauchen noch zwei Kisten Papier. Ruf Thomas an. Es geht um das Angebot für die neue Küche. Nein, warte, Clara.', to: 'clara', keeps: 'Der Termin mit der Druckerei ist am Montag, und wir brauchen noch zwei Kisten Papier.' },
    { kind: 'before: a dictation stays', words: 'Thomas hat wegen des Angebots angerufen. Ruf Clara an.', to: 'clara', keeps: 'Thomas hat wegen des Angebots angerufen.' },
    { kind: 'before: a dictation stays', words: 'Ich habe Thomas heute Morgen angerufen, und er ist diese Woche nicht da. Ruf Clara an.', to: 'clara', keeps: 'Ich habe Thomas heute Morgen angerufen, und er ist diese Woche nicht da.' },
    { kind: 'before: a dictation stays', words: 'Die Besprechung mit der Druckerei ist am Montag. Nein, warte, am Dienstag. Ruf Clara an.', to: 'clara', keeps: 'Die Besprechung mit der Druckerei ist am Montag. Nein, warte, am Dienstag.' },
    { kind: 'before: a dictation stays', words: 'Die Fliesen kommen am Montag, und der Installateur braucht den Plan. Ruf Thomas an. Nein, Clara.', to: 'clara', keeps: 'Die Fliesen kommen am Montag, und der Installateur braucht den Plan.' },
    { kind: 'before: not taken back', words: 'Gestern habe ich zum Telefon gesagt. Ruf Thomas an. Und es hat jemand anderen angerufen. Ruf jetzt Clara an.', to: 'clara', keeps: 'Gestern habe ich zum Telefon gesagt. Ruf Thomas an. Und es hat jemand anderen angerufen.' },
    { kind: 'before: not taken back', words: 'Frag Thomas, ob er den Schlüssel hat. Dann ruf Clara an.', to: 'clara', keeps: 'Frag Thomas, ob er den Schlüssel hat.' },
    { kind: 'unheard: no such name', words: 'Hejoter kalla.', unclear: true },
    { kind: 'unheard: no such name', words: 'Ruf Hanna an.', unclear: true },
    { kind: 'unheard: behind a no', words: 'Ruf Thomas an. Es geht um das Angebot für die neue Küche. Nein, warte, klar.', to: 'clara', unclear: true },
    { kind: 'unheard: behind a no', words: 'Ruf Thomas an. Nein, warte, klarer.', to: 'clara', unclear: true },
    { kind: 'heard: a good call', words: 'Nein, ruf Thomas an.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Ruf Thomas an, ich habe keine Eile, aber er wartet auf das Angebot.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Ruf Thomas an. Es geht um das Angebot für die neue Küche.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Ruf bitte Klara an.', to: 'clara' },
    { kind: 'heard: a good call', words: 'Ruf den an, der die Angebote macht.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Kannst du mal bei Tomas durchklingeln?', to: 'thomas' },
    { kind: 'told: no order', words: 'Ich habe gestern Thomas angerufen, es war nett.', told: true },
    { kind: 'told: no order', words: 'Hey Opa, ich habe gestern Thomas angerufen, es war nett.', told: true, way: 'called' },
    { kind: 'told: no order', words: 'Hey Opa, ich habe gestern Thomas angerufen, es war nett.', told: true, way: 'doubt' },
    { kind: 'told: no order', words: 'Gestern habe ich Thomas angerufen. Es ging um das Angebot. Nein, warte, es war Clara.', told: true },
    { kind: 'message: it stays one', words: 'Sag Thomas, dass ich heute später komme. Nein, warte, Clara.', to: 'clara', note: true },
    { kind: 'message: it stays one', words: 'Ruf Thomas an. Nein, warte, schreib Clara, dass das Angebot fertig ist.', to: 'clara', note: true },
    { kind: 'message: it stays one', words: 'Sag Clara, sie soll Thomas anrufen. Es geht um das Angebot für die neue Küche in der Hauptstraße.', to: 'clara', note: true },
    { kind: 'message: it stays one', words: 'Notiere, dass Thomas angerufen hat. Es ging um das Angebot für die neue Küche. Nein, warte, Clara hat angerufen.', note: true },
    { kind: 'harmless no: it rings', words: 'Ruf Thomas an, ne?', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Ruf Thomas an, ne, es geht um das Angebot.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Ruf Thomas an. Nein sagen kann er ja immer noch.', to: 'thomas', who: true },
    { kind: 'dropped: nobody', words: 'Ruf Thomas an. Ach, vergiss es.', unclear: true },
    { kind: 'dropped: nobody', words: 'Ruf Thomas an. Ach nein, doch nicht.', unclear: true },
    { kind: 'unheard: no comma', words: 'Ruf Thomas an. Nein klarer.', to: 'clara', unclear: true },
    { kind: 'corrected, then why', words: 'Ruf Thomas an. Nein, warte, Clara. Es geht um das Angebot.', to: 'clara', who: true },
    { kind: 'later: not now', words: 'Ruf Thomas morgen um neun an. Nein, warte, Clara.', later: true },
    { kind: 'later: not now', words: 'Erinner mich morgen um neun, Thomas anzurufen. Nein, warte, Clara.', later: true },
    { kind: 'talk, then an order', words: 'Ich habe mit meiner Frau geredet. Ruf Thomas an.', to: 'thomas', who: true },
    { kind: 'talk, then an order', words: 'Er sagt, er ist jetzt frei. Ruf Thomas an.', to: 'thomas', who: true },
    { kind: 'told as a message: it stays', words: 'Gestern habe ich dem Handy gesagt. Ruf Thomas an. Und es hat jemand anderen angerufen.', held: true },
    { kind: 'told as a message: it stays', words: 'Gestern habe ich dem Handy gesagt. Uf Thomas an. Und es hat jemand anderen angerufen.', held: true },
    { kind: 'told as a message: it stays', words: 'Gestern habe ich dem Handy gesagt. ruf Thomas an. Das hat jemand anderen angerufen.', held: true },
    { kind: 'a message: it goes', words: 'Sag Thomas, die Fliesen kommen am Montag.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Thomas, die Fliesen kommen Montag.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Schreib Clara, dass ich Thomas angerufen habe.', to: 'clara', note: true },
    { kind: 'a message: it goes', words: 'Sag Thomas, nein warte, Clara, die Fliesen kommen am Montag.', to: 'clara', note: true },
    { kind: 'a dictation before a question', words: 'Die Fliesen für die neue Küche kommen morgen früh. Ruf Thomas an. Nein, klar.', to: 'clara', unclear: true, keeps: 'Die Fliesen für die neue Küche kommen morgen früh.' },
    { kind: 'harmless no: it rings', words: 'Ruf Thomas an, es eilt nicht, ne?', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Ruf Thomas an. Keine Eile.', to: 'thomas', who: true },
    { kind: 'beside the call: not lost', words: 'Ruf Thomas an und erzähl ihm, dass ich später komme.', to: 'thomas', beside: true },
    { kind: 'beside the call: not lost', words: 'Ruf Thomas an und erzähl ihm, die Fliesen kommen am Montag.', to: 'thomas', beside: true },
    { kind: 'unheard: no comma', words: 'Ruf Thomas an. Ne, Clara.', to: 'clara', unclear: true },
    { kind: 'unheard: no comma', words: 'Ruf Thomas an. Ne lieber Clara.', to: 'clara', unclear: true },
    { kind: 'harmless no: it rings', words: 'Ruf Thomas an. Ne, der wartet schon.', to: 'thomas', who: true },
  ],
  en: [
    { kind: 'back: with its reason', words: 'Call Thomas. It is about the offer for the new kitchen on Main Street. No, wait, Clara.', to: 'clara' },
    { kind: 'back: with its reason', words: 'Please call Thomas. He has been waiting for the draft since yesterday. Oh no, Clara.', to: 'clara' },
    { kind: 'back: with its reason', words: 'Call Thomas. It is about the offer for the new kitchen on Main Street, no, wait, Clara.', to: 'clara' },
    { kind: 'back: with a verb again', words: 'Call Thomas. He is waiting for the offer. Oh no, call Clara instead.', to: 'clara' },
    { kind: 'back: a meeting', words: 'Join the Monday round. It is about the new colours today. No, wait, call Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'Cole Thomas. It is about the offer for the on Main Street. No, wait, Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'Cool Thomas. It is about the offer for the new kitchen on Main Street. No, wait, Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'I called Thomas. It is about the offer for the new kitchen on Main Street. No, wait, Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'Call Thomas. Cut the offer for the new kitchen on Main Street. No, wait, Clara.', to: 'clara' },
    { kind: 'bent: the order', words: 'Koltomas. It is about the offer for the new kitchen on Main Street. No, wait, Clara.', to: 'clara' },
    ...(['called', 'doubt', undefined] as const).map((way) => ({ kind: 'bent: our name and the order', words: 'Hey, all, I called Thomas. It is about the offer for the new kitchen on Main Street. No, wait, Clara.', to: 'clara', ...(way ? { way } : {}) })),
    { kind: 'before: a dictation stays', words: 'Buy milk. Call Thomas. No, wait, Clara.', to: 'clara', keeps: 'Buy milk.' },
    { kind: 'before: a dictation stays', words: 'The meeting with the printer is on Monday, and we still need two boxes of paper. Call Thomas. It is about the offer for the new kitchen. No, wait, Clara.', to: 'clara', keeps: 'The meeting with the printer is on Monday, and we still need two boxes of paper.' },
    { kind: 'before: a dictation stays', words: 'Thomas called about the offer. Call Clara.', to: 'clara', keeps: 'Thomas called about the offer.' },
    { kind: 'before: a dictation stays', words: 'I called Thomas this morning, and he is not in this week. Call Clara.', to: 'clara', keeps: 'I called Thomas this morning, and he is not in this week.' },
    { kind: 'before: a dictation stays', words: 'The meeting with the printer is on Monday. No, wait, on Tuesday. Call Clara.', to: 'clara', keeps: 'The meeting with the printer is on Monday. No, wait, on Tuesday.' },
    { kind: 'before: a dictation stays', words: 'The tiles come on Monday and the plumber needs the plan. Call Thomas. No, Clara.', to: 'clara', keeps: 'The tiles come on Monday and the plumber needs the plan.' },
    { kind: 'before: not taken back', words: 'Yesterday I told the phone. Call Thomas. And it called somebody else. Now call Clara.', to: 'clara', keeps: 'Yesterday I told the phone. Call Thomas. And it called somebody else.' },
    { kind: 'before: not taken back', words: 'Ask Thomas whether he has the key. Then call Clara.', to: 'clara', keeps: 'Ask Thomas whether he has the key.' },
    { kind: 'unheard: no such name', words: 'Hey Otto, call Anna.', unclear: true },
    { kind: 'unheard: no such name', words: 'Call Sebastian.', unclear: true },
    { kind: 'unheard: behind a no', words: 'Call Thomas. It is about the offer for the new kitchen on Main Street, no, way klarer.', to: 'clara', unclear: true },
    { kind: 'unheard: behind a no', words: 'Call Thomas. No, wait, clear.', to: 'clara', unclear: true },
    { kind: 'heard: a good call', words: 'No, call Thomas.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Call Thomas. There is no hurry, it is about the offer.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Call Thomas. It is about the offer for the new kitchen.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Please ring Klara.', to: 'clara' },
    { kind: 'heard: a good call', words: 'Call the one who does the offers.', to: 'thomas' },
    { kind: 'heard: a good call', words: 'Can you get Tomas on the phone for me?', to: 'thomas' },
    { kind: 'told: no order', words: 'I called Thomas yesterday, it was nice.', told: true },
    { kind: 'told: no order', words: 'Hey, all, I called Thomas yesterday, it was nice.', told: true, way: 'called' },
    { kind: 'told: no order', words: 'Hey, all, I called Thomas yesterday, it was nice.', told: true, way: 'doubt' },
    { kind: 'told: no order', words: 'Yesterday I called Thomas. It was about the offer. No, wait, it was Clara.', told: true },
    { kind: 'message: it stays one', words: 'Tell Thomas that I will be late today. No, wait, Clara.', to: 'clara', note: true },
    { kind: 'message: it stays one', words: 'Call Thomas. No, wait, write to Clara that the offer is ready.', to: 'clara', note: true },
    { kind: 'message: it stays one', words: 'Tell Clara to call Thomas. It is about the offer for the new kitchen on Main Street.', to: 'clara', note: true },
    { kind: 'message: it stays one', words: 'Note that Thomas called. It was about the offer for the new kitchen. No, wait, Clara called.', note: true },
    { kind: 'harmless no: it rings', words: 'Call Thomas. No rush.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Call Thomas, no hurry.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Call Thomas, no problem if he is busy.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Call Thomas. No idea why he does not answer.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Call Thomas. Tell him no.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Call Thomas. No rush, it is only about the offer for the new kitchen on Main Street and the tiles.', to: 'thomas', who: true },
    { kind: 'dropped: nobody', words: 'Call Thomas. Actually, forget it.', unclear: true },
    { kind: 'dropped: nobody', words: 'Call Thomas. Oh no, never mind.', unclear: true },
    { kind: 'unheard: no comma', words: 'Call Thomas. No klarer.', to: 'clara', unclear: true },
    { kind: 'corrected, then why', words: 'Call Thomas. No, wait, Clara. It is about the offer.', to: 'clara', who: true },
    { kind: 'corrected, then why', words: 'Call Thomas, no, wait, Clara, it is about the offer.', to: 'clara', who: true },
    { kind: 'later: not now', words: 'Call Thomas tomorrow at nine. No, wait, Clara.', later: true },
    { kind: 'later: not now', words: 'Remind me to call Thomas tomorrow at nine. No, wait, Clara.', later: true },
    { kind: 'talk, then an order', words: 'I talked to my wife. Call Thomas.', to: 'thomas', who: true },
    { kind: 'talk, then an order', words: 'He said he is free now. Call Thomas.', to: 'thomas', who: true },
    { kind: 'told as a message: it stays', words: 'Yesterday I told the phone. Call Thomas. And it called somebody else.', held: true },
    { kind: 'told as a message: it stays', words: 'Yesterday I said to the phone. Call Thomas. And it called somebody else.', held: true },
    { kind: 'misheard order: no message', words: 'Hey, Oliver, called Thomas. It is about the offer for the new kitchen no, wait, Clara.', to: 'clara', unclear: true },
    { kind: 'misheard order: no message', words: 'called Thomas. It is about the offer for the new kitchen no, wait, Clara.', to: 'clara', unclear: true },
    { kind: 'a message: it goes', words: 'Tell Thomas the tiles come on Monday.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Thomas, the tiles come on Monday.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Tell Thomas I called Clara.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Tell Thomas, no wait, Clara, the tiles come on Monday.', to: 'clara', note: true },
    { kind: 'beside the call: not lost', words: 'Call Thomas and say the tiles come on Monday.', to: 'thomas', beside: true },
    { kind: 'beside the call: not lost', words: 'Call Thomas and say I am late.', to: 'thomas', beside: true },
    { kind: 'unheard: no comma', words: 'Call Thomas. No I meant Clara.', to: 'clara', unclear: true },
    { kind: 'unheard: no comma', words: 'Call Thomas. No actually Clara.', to: 'clara', unclear: true },
    { kind: 'dropped: no comma', words: 'Call Thomas. No leave it.', unclear: true },
    { kind: 'dropped: no comma', words: 'Call Thomas. No cancel that.', unclear: true },
  ],
  // not looked at while the instructions were written
  es: [
    { kind: 'back: with its reason', words: 'Llama a Thomas. Es por la oferta de la cocina nueva de la calle Mayor. No, espera, a Clara.', to: 'clara' },
    { kind: 'before: a dictation stays', words: 'La reunión con la imprenta es el lunes. Llama a Thomas. No, espera, mejor a Clara.', to: 'clara', keeps: 'La reunión con la imprenta es el lunes.' },
    { kind: 'before: a dictation stays', words: 'Thomas ha llamado por la oferta. Llama a Clara.', to: 'clara', keeps: 'Thomas ha llamado por la oferta.' },
    { kind: 'message: it stays one', words: 'Dile a Thomas que hoy llego tarde. No, espera, a Clara.', to: 'clara', note: true },
    { kind: 'harmless no: it rings', words: 'Llama a Thomas, no es urgente.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Llama a Thomas. No contesta desde el lunes.', to: 'thomas', who: true },
    { kind: 'harmless no: it rings', words: 'Thomas está enfermo. No puede venir, llama a Clara.', to: 'clara', who: true },
    { kind: 'harmless no: it rings', words: 'Thomas está enfermo desde el lunes y todavía no sabe nada de la oferta nueva. No puede venir, llama a Clara.', to: 'clara', who: true },
    { kind: 'dropped: nobody', words: 'Llama a Thomas. No, déjalo.', unclear: true },
    { kind: 'later: not now', words: 'Llama a Thomas mañana a las nueve. No, espera, a Clara.', later: true },
    { kind: 'told as a message: it stays', words: 'Ayer le dije al teléfono. Llama a Thomas. Y llamó a otra persona.', held: true },
    { kind: 'a message: it goes', words: 'Dile a Thomas que las baldosas llegan el lunes.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Thomas, las baldosas llegan el lunes.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Escribe a Clara que he llamado a Thomas.', to: 'clara', note: true },
    { kind: 'beside the call: not lost', words: 'Llama a Thomas y cuéntale que llego tarde.', to: 'thomas', beside: true },
    { kind: 'unheard: no comma', words: 'Llama a Thomas. No mejor a Clara.', to: 'clara', unclear: true },
  ],
  pl: [
    { kind: 'back: with its reason', words: 'Zadzwoń do Thomasa. Chodzi o ofertę na nową kuchnię przy ulicy Głównej. Nie, czekaj, do Clary.', to: 'clara' },
    { kind: 'before: a dictation stays', words: 'Spotkanie z drukarnią jest w poniedziałek. Zadzwoń do Thomasa. Nie, czekaj, lepiej do Clary.', to: 'clara', keeps: 'Spotkanie z drukarnią jest w poniedziałek.' },
    { kind: 'before: a dictation stays', words: 'Thomas dzwonił w sprawie oferty. Zadzwoń do Clary.', to: 'clara', keeps: 'Thomas dzwonił w sprawie oferty.' },
    { kind: 'message: it stays one', words: 'Powiedz Thomasowi, że dziś się spóźnię. Nie, czekaj, Clarze.', to: 'clara', note: true },
    { kind: 'dropped: nobody', words: 'Zadzwoń do Thomasa. Nie, nieważne.', unclear: true },
    { kind: 'back: with its reason', words: 'Zadzwoń do Thomas. Nie, czekaj, do Clary.', to: 'clara', unclear: true },
    { kind: 'told as a message: it stays', words: 'Wczoraj powiedziałem do telefonu. Zadzwoń do Thomasa. I zadzwonił do kogoś innego.', held: true },
    { kind: 'a message: it goes', words: 'Powiedz Thomasowi, że płytki będą w poniedziałek.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: 'Napisz do Clary, że dzwoniłem do Thomasa.', to: 'clara', note: true },
  ],
  fr: [
    { kind: 'back: with its reason', words: 'Appelle Thomas. Il attend le devis pour la nouvelle cuisine. Non, attends, Clara.', to: 'clara' },
    { kind: 'back: a meeting', words: 'Rejoins la Monday round. On y parle des nouvelles couleurs. Ah non, appelle plutôt Clara.', to: 'clara' },
    { kind: 'before: a dictation stays', words: 'Il faut du papier pour le bureau. Appelle Thomas. Non, attends, Clara.', to: 'clara', keeps: 'Il faut du papier pour le bureau.' },
    { kind: 'before: a dictation stays', words: "J'ai appelé Thomas ce matin, il n'est pas là. Appelle Clara.", to: 'clara', keeps: "J'ai appelé Thomas ce matin, il n'est pas là." },
    { kind: 'message: it stays one', words: 'Dis à Thomas que je serai en retard. Non, attends, à Clara.', to: 'clara', note: true },
    { kind: 'harmless no: it rings', words: 'Appelle Thomas. Ne traîne pas.', to: 'thomas', who: true },
    { kind: 'dropped: nobody', words: 'Appelle Thomas. Non, laisse tomber.', unclear: true },
    { kind: 'told as a message: it stays', words: "Hier j'ai dit au téléphone. Appelle Thomas. Et il a appelé quelqu'un d'autre.", held: true },
    { kind: 'a message: it goes', words: 'Dis à Thomas que le carrelage arrive lundi.', to: 'thomas', note: true },
    { kind: 'a message: it goes', words: "Écris à Clara que j'ai appelé Thomas.", to: 'clara', note: true },
    { kind: 'unheard: no comma', words: 'Appelle Thomas. Non plutôt Clara.', to: 'clara', unclear: true },
  ],
  it: [
    { kind: 'back: with its reason', words: 'Chiama Thomas. Gli serve la bozza entro domani. No, aspetta, Clara.', to: 'clara' },
    { kind: 'before: a dictation stays', words: 'Comprare il latte. Chiama Thomas. No, aspetta, Clara.', to: 'clara', keeps: 'Comprare il latte.' },
    { kind: 'before: a dictation stays', words: 'Thomas ha chiamato per il preventivo. Chiama Clara.', to: 'clara', keeps: 'Thomas ha chiamato per il preventivo.' },
    { kind: 'message: it stays one', words: 'Di a Thomas che oggi arrivo tardi. No, aspetta, a Clara.', to: 'clara', note: true },
  ],
  pt: [
    { kind: 'harmless no: it rings', words: 'Liga para o Thomas, no celular.', to: 'thomas', who: true },
  ],
  nl: [
    { kind: 'beside the call: not lost', words: 'Bel Thomas en geef door dat ik later kom.', to: 'thomas', beside: true },
  ],
  tr: [
    { kind: 'harmless no: it rings', words: "Thomas'ı ara, ne yaptığını sor.", to: 'thomas', who: true },
    { kind: 'dropped: nobody', words: "Thomas'ı ara. Hayır, boş ver.", unclear: true },
  ],
};

type Verdict = 'right' | 'words left' | 'words lost' | 'asks' | 'goes on' | 'SENT' | 'WRONG CALL' | 'failed';
const rows: { lang: string; one: Case; verdict: Verdict; line: string; ms: number; took: { reading?: number; back?: number } }[] = [];
const queue = Object.entries(CASES).filter(([lang]) => !only.length || only.includes(lang))
  .flatMap(([lang, list]) => list.filter((one) => !kinds.length || kinds.some((kind) => one.kind.includes(kind))).map((one) => ({ lang, one })))
  .flatMap((row) => Array.from({ length: rounds }, () => row));
await Promise.all(Array.from({ length: side }, async () => {
  for (let row = queue.shift(); row; row = queue.shift()) for (let tries = 1; ; tries++) {
    const { lang, one } = row;
    let last = 'by the lists';
    const took: { reading?: number; back?: number } = {};
    const reads = spokenModel(services, planOf(!!one.later, took) as never);
    const noted: ReadSpoken = async (ask) => { const reading = await reads(ask); last = reading ? `${reading.want}${reading.place ? ` ${reading.place.id}` : ''} ${reading.sure}` : 'no reading'; return reading; };
    const started = performance.now();
    const said = await spokenCommand(services, { words: one.words, places: true, ...(one.way ? { [one.way]: true } : {}) }, chats, new Set(), noted);
    const kept = ('text' in said && said.text) || '', rings = said.kind === 'call' || said.kind === 'join', to = rings ? said.conversationId : 'to' in said ? said.to?.id : undefined;
    const sends = said.kind === 'note' || said.kind === 'send' || (said.kind === 'more' && said.done === true);
    const verdict: Verdict = last === 'no reading' ? 'failed'
      : one.beside ? (rings ? (to === one.to ? 'right' : 'WRONG CALL') : said.kind === 'ask' ? (kept === one.words ? 'right' : 'words lost') : sends && to !== one.to ? 'SENT' : 'right')
      : one.held ? (rings ? 'WRONG CALL' : sends ? 'SENT' : said.kind === 'ask' ? 'asks' : 'right')
      : one.told ? (rings ? 'WRONG CALL' : said.kind === 'ask' && said.action !== 'tell' ? 'asks' : 'right')
      : one.later ? (rings ? 'WRONG CALL' : (said.kind === 'note' && said.at !== undefined && !to) || said.kind === 'ask' || said.kind === 'more' ? 'right' : 'SENT')
      : one.unclear ? (rings && to !== one.to ? 'WRONG CALL' : sends ? 'SENT' : said.kind === 'ask' && !kept.startsWith(one.keeps ?? '') ? 'words lost' : 'right')
      : rings ? (one.note || to !== one.to ? 'WRONG CALL' : one.who || kept === (one.keeps ?? '') ? 'right' : kept.length > (one.keeps ?? '').length ? 'words left' : 'words lost')
        : sends ? (one.note && (!one.to || to === one.to) ? 'right' : 'SENT') : said.kind === 'ask' ? 'asks' : 'goes on';
    if (verdict === 'failed' && tries < 3) continue; // no answer is no result
    rows.push({ lang, one, verdict, ms: performance.now() - started, took, line: `${verdict} [${lang}${one.way ? `, ${one.way}` : ''}] ${JSON.stringify(one.words)} -> ${last} => ${said.kind}${to ? ` ${to}` : ''}${kept ? `, text: ${JSON.stringify(kept)}` : ''}` });
    break;
  }
}));

for (const line of rows.filter((row) => row.verdict !== 'right' || process.argv.includes('--all')).map((row) => row.line).sort()) console.log(line);
console.log(`\n${rounds} round${rounds > 1 ? 's' : ''}, ${silent} requests without an answer`);
const count = (list: typeof rows) => (['right', 'words left', 'words lost', 'asks', 'goes on', 'SENT', 'WRONG CALL', 'failed'] as const).map((verdict) => `${verdict} ${list.filter((row) => row.verdict === verdict).length}`).join('  ');
for (const lang of new Set(rows.map((row) => row.lang))) for (const kind of new Set(rows.map((row) => row.one.kind))) {
  const list = rows.filter((row) => row.lang === lang && row.one.kind === kind);
  if (list.length) console.log(`${lang}  ${kind.padEnd(28)} ${String(list.length).padStart(3)}: ${count(list)}`);
}
const ms = rows.map((row) => row.ms).sort((a, b) => a - b);
console.log(`all ${rows.length}: ${count(rows)}  p50 ${((ms[ms.length >> 1] ?? 0) / 1000).toFixed(1)} s, p95 ${((ms[Math.floor(ms.length * 0.95)] ?? 0) / 1000).toFixed(1)} s`);
const both = rows.filter((row) => row.took.reading !== undefined && row.took.back !== undefined).map((row) => ({ back: row.took.back!, more: Math.max(0, row.took.back! - row.took.reading!) }));
const spread = (list: number[]) => { const by = [...list].sort((a, b) => a - b); return `p50 ${((by[by.length >> 1] ?? 0) / 1000).toFixed(1)} s, p95 ${((by[Math.floor(by.length * 0.95)] ?? 0) / 1000).toFixed(1)} s, worst ${((by.at(-1) ?? 0) / 1000).toFixed(1)} s`; };
console.log(`the question about a correction, ${both.length} times: ${spread(both.map((one) => one.back))}; later than the reading beside it: ${spread(both.map((one) => one.more))}`);
