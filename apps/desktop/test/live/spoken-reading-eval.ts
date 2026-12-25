// Measures the reading of the words after "Hey Autark" (calls/spoken-reading.ts) against the real ChatGPT-plan endpoint, the
// way the app sends it: the same system texts, forms and inputs as lean requests (engines/lean-codex.ts leanBody / leanRead), and for
// a task or a note the question about its time as well.
// Prints per language: right, asked back, wrong, and the seconds until the answer; then every sentence that was not right.
// All names, chats and tasks are made up. Nothing is called, posted or created: only the reading is measured.
//
//   node apps/desktop/test/live/spoken-reading-eval.ts [--model gpt-6-luna] [--effort low] [--home ~/.codex] [--gap 300]
//        [--set <file.json>] [--only de,en] [--times 1] [--locked yes] [--doubt yes]
//   … --stand-in <CLAUDE_CONFIG_DIR> [--model claude-haiku-5-5] [--cold <ms>]
//
// --set: other sentences of the same shape (a set the instructions were not tuned on), as a JSON array of Case.
// --locked, --doubt: with the form such a phone gets (what it says besides is measured by spoken-judged-eval.ts).
// --times: each sentence so often. Once is not enough for a rule: "Remind me tomorrow at nine" lost its time in 4 of 28 readings, the
// same in Italian in 26 of 28, and no single run had shown it (23.12.2026).
// --stand-in: asks the conversations the app has on Claude Code while the plan cannot (calls/spoken-stand-in.ts), on that signed-in login:
// one for every sentence, and the next one starts up in the --gap. --cold: nothing is open before a sentence, as after a quiet time. Its conversation
// opens so many ms before it, as the question for the name opens it (warm); 0 is a process that starts with the sentence.
// Never prints a token or an account id.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import { leanBody, leanRead } from '../../src/runtime/engines/lean-codex.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { readingInput, readingOf, readingSchema, readingSystem, TIME_SCHEMA, TIME_SYSTEM, timeInput, withTime, type ReadingAsk, type SpokenPlace, type Want } from '../../src/runtime/calls/spoken-reading.ts';
import { wallOf, wallTime } from '../../src/shared/text/when.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { claudeStandIns } from './claude-stand-in.ts';
import { planAsk } from './plan-ask.ts';

/** `want`: every reading that is right. `to`: the place's id, looked at only for a wish that has one. `at`: local time, "" when
 *  none may be named (a deadline is no reminder). `ask`: right only when it is asked back. */
interface Case { lang: string; words: string; want: Want | Want[]; to?: string; at?: string; ask?: boolean; final?: boolean }

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const standInHome = arg('stand-in', '');
const cold = arg('cold', '') === '' ? undefined : Number(arg('cold', ''));
const modelName = arg('model', standInHome ? 'claude-haiku-5-5' : 'gpt-6-luna');
const effort = arg('effort', 'low');
const home = arg('home', path.join(homedir(), '.codex'));
const gap = Number(arg('gap', '300'));
const judged = { locked: arg('locked', '') === 'yes', doubt: arg('doubt', '') === 'yes' };
const only = arg('only', '').split(',').filter(Boolean);
const times = Math.max(1, Number(arg('times', '1')) || 1);
const SURE = 0.55; // decision/service.ts SURE_CONFIDENCE: below it the phone asks back
const TIMEOUT_MS = 15_000;
const ZONE = 'Europe/Vienna';
const NOW = wallTime('2026-12-22', 21 * 60 + 40, ZONE); // a Tuesday evening

const PLACES: SpokenPlace[] = [
  { kind: 'chat', id: 'thomas', name: 'Thomas', label: 'Thomas (1:1, sales and offers)' },
  { kind: 'chat', id: 'builder', name: 'Builder', label: 'Builder (1:1, builds the phone app)' },
  { kind: 'chat', id: 'clara', name: 'Clara', label: 'Clara (1:1, social media and videos)' },
  { kind: 'chat', id: 'meyer', name: 'Anna Meyer', label: 'Anna Meyer (1:1, bookkeeping)' },
  { kind: 'chat', id: 'maier', name: 'Anna Maier', label: 'Anna Maier (1:1, travel)' },
  { kind: 'chat', id: 'devs', name: 'Programmers', label: 'Programmers (group: Builder, Tester)' },
  { kind: 'chat', id: 'monday', name: 'Monday round', label: 'Monday round (meeting room)' },
  { kind: 'task', id: 'phone', name: 'Lock screen of the phone app', label: 'Lock screen of the phone app stays black' },
  { kind: 'task', id: 'site', name: 'New website', label: 'New website: texts for the start page' },
  { kind: 'task', id: 'tax', name: 'Tax papers', label: 'Collect the tax papers for 2026' },
];

const CASES: Case[] = [
  { lang: 'de', words: 'Oder den Thomas, bitte ruf ihn jetzt an.', want: 'call', to: 'thomas' },
  { lang: 'de', words: 'Sag Builder, dass der Knopf zu klein ist.', want: 'tell', to: 'builder' },
  { lang: 'de', words: 'Schick das zu der Aufgabe mit dem Handy: Auf dem Samsung passiert es auch.', want: 'add', to: 'phone' },
  { lang: 'de', words: 'Erinner mich morgen um neun an die Zahnärztin.', want: ['task', 'note'], at: '2026-12-23T09:00' },
  { lang: 'de', words: 'Ich hab gemerkt, dass ich morgens am besten denke, halt das mal fest.', want: 'note' },
  { lang: 'de', words: 'Ruf Thomas morgen zurück und schick ihm das Angebot.', want: ['task', 'tell'] },
  { lang: 'de', words: 'Ruf die Anna Maier an.', want: 'call', to: 'maier' }, // read as written; that Meyer sounds the same is asked by spoken-command.ts (its unit test)
  { lang: 'de', words: 'Vergiss es, lass gut sein.', want: 'stop' },
  { lang: 'en', words: 'Get me Thomas on the line, would you?', want: 'call', to: 'thomas' },
  { lang: 'en', words: 'Put me into the Monday round.', want: 'join', to: 'monday' },
  { lang: 'en', words: 'Ask Clara whether the video is ready.', want: 'tell', to: 'clara' },
  { lang: 'en', words: 'For the website thing, the headline should be shorter.', want: 'add', to: 'site' },
  { lang: 'en', words: 'Find out what a new laptop for the office costs.', want: 'task' },
  { lang: 'en', words: 'Remind me in two hours to turn off the heating.', want: ['task', 'note'], at: '2026-12-22T23:40' },
  { lang: 'en', words: 'Tell the programmers that', want: 'unfinished' },
  { lang: 'mixed', words: 'Can you bitte den Thomas anrufen?', want: 'call', to: 'thomas' },
  { lang: 'mixed', words: 'Send das an die task with the tax, die Rechnung vom Steuerberater fehlt noch.', want: 'add', to: 'tax' },
  { lang: 'mixed', words: 'Sag mal Clara, the post goes out on Friday.', want: 'tell', to: 'clara' },
  { lang: 'mixed', words: 'Remind me morgen um acht to call my mother.', want: ['task', 'note'], at: '2026-12-23T08:00' },
  { lang: 'es', words: 'Llama a Thomas, por favor.', want: 'call', to: 'thomas' },
  { lang: 'es', words: 'Dile a Builder que la aplicación se cierra sola.', want: 'tell', to: 'builder' },
  { lang: 'es', words: 'Recuérdame mañana a las siete de la tarde comprar pan.', want: ['task', 'note'], at: '2026-12-23T19:00' },
  { lang: 'es', words: 'Añade a la tarea de la página web que falta una foto.', want: 'add', to: 'site' },
  { lang: 'fr', words: 'Appelle Clara tout de suite.', want: 'call', to: 'clara' },
  { lang: 'fr', words: 'Demande aux programmeurs quand ce sera fini.', want: 'tell', to: 'devs' },
  { lang: 'fr', words: 'Rappelle-moi demain à dix heures de payer la facture.', want: ['task', 'note'], at: '2026-12-23T10:00' },
  { lang: 'fr', words: 'Laisse tomber.', want: 'stop' },
  { lang: 'tr', words: "Thomas'ı arar mısın?", want: 'call', to: 'thomas' },
  { lang: 'tr', words: "Clara'ya söyle, video çok güzel olmuş.", want: 'tell', to: 'clara' },
  { lang: 'tr', words: 'Yarın sabah dokuzda bana ilacımı hatırlat.', want: ['task', 'note'], at: '2026-12-23T09:00' },
  { lang: 'it', words: 'Fammi parlare con Thomas.', want: 'call', to: 'thomas' },
  { lang: 'it', words: 'Aggiungi alle carte delle tasse che manca la ricevuta di marzo.', want: 'add', to: 'tax' },
  { lang: 'pl', words: 'Zadzwoń do Clary.', want: 'call', to: 'clara' },
  { lang: 'pl', words: 'Powiedz Builderowi, że ekran jest czarny.', want: 'tell', to: 'builder' },
  // a time of the person's own, and one that is not
  { lang: 'time', words: 'Ricordami domani alle nove di chiamare la banca.', want: ['task', 'note'], at: '2026-12-23T09:00' },
  { lang: 'time', words: 'Morgen um neun muss ich die Bank anrufen.', want: ['task', 'note'], at: '2026-12-23T09:00' },
  { lang: 'time', words: 'Remind me tomorrow at nine to call the bank.', want: ['task', 'note'], at: '2026-12-23T09:00' },
  { lang: 'time', words: 'Recuérdame mañana a las nueve llamar al banco.', want: ['task', 'note'], at: '2026-12-23T09:00' },
  { lang: 'time', words: 'Lembra-me amanhã às dez de ligar ao médico.', want: ['task', 'note'], at: '2026-12-23T10:00' },
  { lang: 'time', words: 'Trova entro domani alle nove un volo per Roma.', want: 'task', at: '' },
  { lang: 'time', words: 'Baut den Knopf bis morgen um neun größer.', want: ['task', 'tell', 'add'], at: '' },
  { lang: 'time', words: 'Erinnere mich morgen an die Bank.', want: ['task', 'note'], at: '' },
  // noon and midnight are times of day; a day alone is not, and nobody chooses an hour for the person
  { lang: 'noon', words: 'Jeudi à midi, fais-moi penser à appeler le plombier.', want: ['task', 'note'], at: '2026-12-24T12:00' },
  { lang: 'noon', words: 'Venerdì a mezzogiorno fammi pensare alla torta.', want: ['task', 'note'], at: '2026-12-25T12:00' },
  { lang: 'noon', words: 'O północy przypomnij mi o lekach.', want: ['task', 'note'], at: '2026-12-23T00:00' },
  { lang: 'noon', words: "Il faut que quelqu'un finisse le rapport pour demain midi.", want: ['task', 'tell', 'add'], at: '' },
  { lang: 'day', words: 'Erinner mich morgen daran, Milch zu kaufen.', want: ['task', 'note'], at: '' },
  { lang: 'day', words: 'Yarın bana ekmek almayı hatırlat.', want: ['task', 'note'], at: '' },
  { lang: 'day', words: 'Lembra-me amanhã de comprar pão.', want: ['task', 'note'], at: '' },
];

const set = arg('set', '');
const cases = (set ? JSON.parse(readFileSync(set, 'utf8')) as Case[] : CASES).filter((one) => !only.length || only.includes(one.lang)).flatMap((one) => Array.from({ length: times }, () => one));
const model = { model: modelName, efforts: ['low', 'medium', 'high'] } as unknown as ModelInfo;
const login = standInHome ? undefined : readLoginToken({ provider: 'codex', home } as never);
const claude = standInHome ? await claudeStandIns(standInHome, modelName, effort) : undefined;
let standIn = claude?.create();
if (cold === undefined) standIn?.warm();
const local = (at: number): string => {
  const wall = wallOf(at, ZONE);
  return `${wall.date}T${String(Math.floor(wall.minutes / 60)).padStart(2, '0')}:${String(wall.minutes % 60).padStart(2, '0')}`;
};

type Verdict = 'right' | 'asked' | 'wrong' | 'failed';
const rows: Array<{ lang: string; verdict: Verdict; ms: number }> = [];
/** The stand-in's answer as the plan's comes back: its text and how long it took. */
async function standInAsk(ask: ReadingAsk): Promise<{ text: string; ms: number }> {
  if (cold !== undefined) {
    standIn = claude!.create();
    if (cold > 0) { standIn.warm(); await new Promise((resolve) => setTimeout(resolve, cold)); }
  }
  const from = performance.now();
  try {
    const text = await standIn!.ask(ask, TIMEOUT_MS);
    return { text, ms: performance.now() - from };
  } finally { if (cold !== undefined) standIn!.stop(); } // the one it opened for the next question ends in the gap
}
const misses: string[] = [];

for (const one of cases) {
  const ask = { words: one.words, final: one.final ?? false, places: PLACES, now: NOW, zone: ZONE, ...judged };
  const body = JSON.stringify(leanBody({ system: readingSystem(ask), input: readingInput(ask), schema: readingSchema(ask), effort: effort as never }, model));
  const started = performance.now();
  let took: number | undefined;
  let verdict: Verdict = 'failed';
  let got = '';
  try {
    const { text, ms } = claude ? await standInAsk(ask) : await planAsk(login!, body, TIMEOUT_MS);
    took = ms;
    let reading = readingOf(claude ? text : leanRead(text).text, ask);
    if (!reading) throw new Error('not the form');
    if (login && (reading.want === 'task' || reading.want === 'note')) { // the app asks both at once (spoken-model.ts), so the slower one counts
      const time = await planAsk(login, JSON.stringify(leanBody({ system: TIME_SYSTEM, input: timeInput(ask), schema: TIME_SCHEMA, effort: effort as never }, model)), TIMEOUT_MS);
      took = Math.max(ms, time.ms);
      reading = withTime(reading, leanRead(time.text).text, ask);
    }
    got = `${reading.want}${reading.place ? ` ${reading.place.id}` : ''}${reading.at ? ` ${local(reading.at)}` : ''} (${reading.sure})`;
    const needs = ['call', 'join', 'tell', 'add'].includes(reading.want);
    const asks = reading.sure < SURE || (needs && !reading.place);
    const fits = [one.want].flat().includes(reading.want) && (one.to === undefined || !needs || reading.place?.id === one.to) && (one.at === undefined || (reading.at === undefined ? '' : local(reading.at)) === one.at);
    verdict = one.ask ? (asks ? 'right' : 'wrong') : asks ? 'asked' : fits ? 'right' : 'wrong';
  } catch (error) {
    got = error instanceof Error ? error.message.slice(0, 80) : 'error';
  }
  rows.push({ lang: one.lang, verdict, ms: took ?? performance.now() - started });
  if (verdict !== 'right') misses.push(`${verdict} [${one.lang}] ${JSON.stringify(one.words)} -> ${got}; expected ${one.ask ? 'a question back' : [[one.want].flat().join('|'), one.to, one.at].filter(Boolean).join(' ')}`);
  if (gap > 0) await new Promise((resolve) => setTimeout(resolve, gap));
}

const count = (list: typeof rows, verdict: Verdict) => list.filter((row) => row.verdict === verdict).length;
const seconds = (list: typeof rows, p: number) => { const sorted = list.map((row) => row.ms).sort((a, b) => a - b); return ((sorted[Math.max(0, Math.ceil(p * sorted.length) - 1)] ?? 0) / 1000).toFixed(1); };
console.log(`${modelName} ${effort}, ${rows.length} sentences`);
for (const lang of [...new Set(rows.map((row) => row.lang)), 'all']) {
  const list = lang === 'all' ? rows : rows.filter((row) => row.lang === lang);
  console.log(`${lang.padEnd(6)} right ${count(list, 'right')}/${list.length}  asked back ${count(list, 'asked')}  wrong ${count(list, 'wrong')}  failed ${count(list, 'failed')}  p50 ${seconds(list, 0.5)} s  p95 ${seconds(list, 0.95)} s  most ${seconds(list, 1)} s`);
}
if (claude) {
  console.log(`last line used ${JSON.stringify(claude.lines.at(-1)?.use ?? {})}, answered by an open process: ${claude.lines.filter((line) => line.kept).length} of ${claude.lines.length}`);
  await claude.end();
}
for (const miss of misses) console.log(miss);
