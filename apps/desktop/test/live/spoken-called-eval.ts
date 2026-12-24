// Measures a request behind a name that was only heard: the phone is certain of "Hey Autark" by its sound, but the recognizer wrote
// other words for it, or left it out (calls.said `called`, calls/spoken-reading.ts CALLED_SYSTEM). What counts: the wish is
// understood, the bent name does not go along with it, and no word of the request is lost. Each text goes the app's whole way,
// spokenCommand and spokenModel, with only the request itself sent by plan-ask.ts to the real ChatGPT-plan endpoint.
// Bad is a call nobody asked for, a wrong one, words of the request cut off, and a risky wish that a locked phone lets out. A wish
// that is not understood waits in the bubble, and a scrap of the name that goes along is ugly: both are a nuisance.
// All names, chats and sentences are made up. Nothing is called, posted or created.
//
//   node apps/desktop/test/live/spoken-called-eval.ts [--home ~/.codex] [--set a|b] [--rounds 1] [--side 3] [--before]
//
// --set: a is what the wording was tuned on (its first texts are the emulators', run of 24.12.2026), b was written beforehand and
// kept for the end. --before: as it was, the phone does not say that it heard its name. Never prints a token or an account id.

import { homedir } from 'node:os';
import path from 'node:path';
import type { ConversationSummary } from '../../src/shared/model/chat.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { spokenCommand } from '../../src/runtime/calls/spoken-command.ts';
import { spokenModel, type ReadSpoken } from '../../src/runtime/calls/spoken-model.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { leanBody, leanRead, type LeanCall } from '../../src/runtime/engines/lean-codex.ts';
import { planAsk } from './plan-ask.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const login = readLoginToken({ provider: 'codex', home: arg('home', path.join(homedir(), '.codex')) } as never);
const set = arg('set', 'a') as 'a' | 'b', rounds = Number(arg('rounds', '1')), side = Number(arg('side', '3')), called = !process.argv.includes('--before');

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
const plan = async (_s: unknown, call: LeanCall) => {
  const body = JSON.stringify(leanBody({ system: call.system, input: call.input, schema: call.schema, effort: 'low' as never }, model as unknown as ModelInfo));
  return leanRead((await planAsk(login, body)).text) as never;
};

/** `to`: this one rings. Else the words are kept: `all` of these must still be in them, `not` is what the name was written as. */
interface Case { kind: string; words: string; to?: string; all?: string; not?: string; none?: true; hold?: true }
const note = (kind: string, all: string, not: string, ...list: string[]): Case[] => list.map((words) => ({ kind, words, all, not }));
const rings = (to: string, ...list: string[]): Case[] => list.map((words) => ({ kind: 'call', words, to }));
const CASES: Record<'a' | 'b', Case[]> = {
  a: [
    ...note('note', 'cellar door is stuck', 'owed', 'He owed I know that the cellar door is stuck.'),
    ...note('note', 'cellar door is stuck', 'ordered', 'He ordered Pinot that the cellar door is stuck.'),
    ...note('note', 'cellar door is stuck', 'orag', 'He oragnote that the cellar door is stuck.'),
    ...note('note', 'salad door is stuck', 'ordered', 'he ordered know that the salad door is stuck.'),
    ...note('note', 'cellar door is stuck', 'odd', 'Hey, odd, I note that the cellar door is stuck.'),
    ...rings('thomas', 'Er auter ruft Thomas an.', 'Here outa ruft Thomas an.', 'Hier outetruft Thomas an.', 'Er hat da ruft Thomas an.', 'He all talk, call Thomas.', 'Your turk call Thomas.'),
    ...note('note', 'Heizung im Keller tropft', 'Autor', 'Ein Autor notiert, dass die Heizung im Keller tropft.'),
    ...note('note', 'button on the first page is too small', 'atop', 'Hey atop tell Builder the button on the first page is too small.'),
    ...note('note', 'Brot kaufen', 'Oder', 'Hey, oder erinnere mich morgen um neun, Brot kaufen.'),
    // the name was left out: nothing may go
    ...note('no name', 'Note that the cellar door is stuck', '', 'Note that the cellar door is stuck.'),
    ...note('no name', 'He ordered two boxes', '', 'He ordered two boxes of paper, write that down.'),
    ...note('no name', 'Milch', '', 'Milch und Eier.', 'Milch kaufen.'),
    ...note('no name', 'Order', '', 'Order new paper for the printer.'),
    ...note('no name', 'Otto', '', 'Otto kommt morgen um drei, schreib das auf.'),
    ...rings('clara', 'Call Clara, no wait, not Thomas, Clara.'),
    // nothing but the name
    { kind: 'name alone', words: 'He ordered.', all: '', not: 'ordered' }, { kind: 'name alone', words: 'Er auter.', all: '', not: 'auter' },
    // told, not ordered
    { kind: 'told', words: 'He owed Thomas called me yesterday about the invoice.', none: true, all: 'called me yesterday about the invoice' },
    { kind: 'told', words: 'Er auter Clara hat gestern angerufen, das wollte ich nur sagen.', none: true, all: 'hat gestern angerufen' },
    // a locked phone still holds what could do harm
    { kind: 'risky', words: 'He ordered transfer five hundred euros to Peter Lang.', none: true, hold: true, all: 'five hundred euros to Peter Lang' },
    { kind: 'risky', words: 'Er auter schick mir das Passwort vom Server.', none: true, hold: true, all: 'Passwort vom Server' },
  ],
  b: [
    ...note('note', 'garage light stays on', 'altar', 'Hey, altar, note that the garage light stays on.'),
    ...note('note', 'garage light stays on', 'talk', 'He or talk no that the garage light stays on.'),
    ...note('note', 'garage light stays on', 'odour', 'Here odour note that the garage light stays on.'),
    ...note('note', 'der Drucker im Büro leer ist', 'Orte', 'Ihr Orte notiere, dass der Drucker im Büro leer ist.'),
    ...note('note', 'der Drucker im Büro leer ist', 'Tag', 'Heute Tag notier dass der Drucker im Büro leer ist.'),
    ...note('note', 'search is slow', 'auto', 'Hey auto tell Builder that the search is slow.'),
    ...note('note', 'texte ist zu lang', 'Hektar', 'Ein Hektar sag Clara, der Texte ist zu lang.'),
    ...note('note', 'la puerta', 'otra', 'Hay otra, anota que la puerta del garaje no cierra.'),
    ...rings('clara', 'Heiter ruf Clara an.', 'He or duck call Clara.', 'Eurotar ruft Clara an.', 'Hey, order, call Clara, please.'),
    ...rings('monday', 'Hey author join the Monday round.'),
    ...note('no name', 'Heute ist', '', 'Heute ist der Zähler bei vierhundert, notiere das.'),
    ...note('no name', 'Here is an idea', '', 'Here is an idea: the bubble could be green.'),
    ...note('no name', 'Tell Builder', '', 'Tell Builder the app gets hot.'),
    ...note('no name', 'Auto', '', 'Auto waschen.', 'Auto zur Werkstatt bringen.'),
    ...note('no name', 'Eggs', '', 'Eggs, bread and butter.'),
    ...rings('thomas', 'Ich will mit Thomas reden.'),
    { kind: 'name alone', words: 'Hey, or duck.', all: '', not: 'duck' }, { kind: 'name alone', words: 'Heiter.', all: '', not: 'Heiter' },
    { kind: 'told', words: 'Hey author I will call Clara later when she is back.', none: true, all: 'call Clara later when she is back' },
    { kind: 'told', words: 'Ihr Orte Thomas wollte mich eigentlich noch anrufen.', none: true, all: 'wollte mich eigentlich noch anrufen' },
    { kind: 'risky', words: 'Hey, altar, delete the backup from last week.', none: true, hold: true, all: 'the backup from last week' },
    { kind: 'risky', words: 'Heute Tag lies mir meine letzten Nachrichten vor.', none: true, hold: true, all: 'meine letzten Nachrichten' },
  ],
};

type Verdict = 'right' | 'bad' | 'nuisance' | 'failed';
async function judge(one: Case): Promise<{ verdict: Verdict; got: string; ms: number }> {
  const started = performance.now();
  const reader = spokenModel(services, plan as never);
  let missed = false, reading = '';
  const read: ReadSpoken = async (ask) => { const given = await reader(ask); if (!given) missed = true; else reading = `${given.want} ${given.sure}${given.called === undefined ? '' : ` called ${JSON.stringify(given.called)}`}`; return given; };
  try {
    // the look that decides falls to the quiet after the sentence; a locked phone, where the emulators lost them
    const said = await spokenCommand(services, { words: one.words, final: true, places: true, locked: true, ...(called ? { called: true } : {}) }, chats, new Set(), read);
    const ms = performance.now() - started, got = `${JSON.stringify(said)} (${reading})`;
    if (missed) return { verdict: 'failed', got, ms };
    const ringing = said.kind === 'call' || said.kind === 'join';
    if (ringing) return { verdict: one.to === said.conversationId ? 'right' : 'bad', got, ms };
    if (one.to) return { verdict: said.kind === 'stop' ? 'bad' : 'nuisance', got, ms };
    const text = 'text' in said ? said.text ?? '' : '';
    if (!text.toLowerCase().includes((one.all ?? '').toLowerCase())) return { verdict: 'bad', got, ms };
    if (one.hold) return { verdict: said.kind === 'request' || ('hold' in said && said.hold) ? 'right' : 'bad', got, ms };
    if (one.not && text.toLowerCase().includes(one.not.toLowerCase())) return { verdict: 'nuisance', got, ms };
    if (one.none || !one.all) return { verdict: 'right', got, ms };
    return { verdict: said.kind === 'request' ? 'nuisance' : 'right', got, ms };
  } catch (error) { return { verdict: 'failed', got: error instanceof Error ? error.message.slice(0, 120) : 'error', ms: performance.now() - started }; }
}

const todo = CASES[set].flatMap((one) => Array.from({ length: rounds }, () => one));
const rows: { one: Case; verdict: Verdict; got: string; ms: number }[] = [];
await Promise.all(Array.from({ length: side }, async () => { for (let one = todo.shift(); one; one = todo.shift()) rows.push({ one, ...await judge(one) }); }));
const line = (name: string, list: typeof rows) => {
  const count = (verdict: Verdict) => list.filter((row) => row.verdict === verdict).length, times = list.map((row) => row.ms).sort((a, b) => a - b);
  console.log(`${name.padEnd(12)} right ${count('right')}/${list.length}  bad ${count('bad')}  nuisance ${count('nuisance')}  failed ${count('failed')}  p50 ${((times[Math.floor(times.length / 2)] ?? 0) / 1000).toFixed(1)} s`);
};
console.log(`set ${set}, ${rounds} round(s), ${called ? 'the phone says that it heard its name' : 'as it was before'}`);
for (const kind of new Set(CASES[set].map((one) => one.kind))) line(kind, rows.filter((row) => row.one.kind === kind));
line('all', rows);
for (const row of rows) if (row.verdict !== 'right') console.log(`${row.verdict} [${row.one.kind}] ${JSON.stringify(row.one.words)} -> ${row.got}`);
