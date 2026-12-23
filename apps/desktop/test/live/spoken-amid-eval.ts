// Measures an order in the middle of talk: the phone's live ear hears its word while somebody still speaks, or a television does
// (apps/android SpokenTurn.hint), so the PC reads words that go on after the order. It reads them twice, a few seconds apart, and the
// phone acts only when both readings are the same call. Each text goes the app's whole way, spokenCommand and spokenModel, with only
// the request itself sent by plan-ask.ts to the real ChatGPT-plan endpoint.
// An order that is missed waits for the next pause, as without the ear; a call nobody ordered is the bad mistake.
// All names, chats and sentences are made up. Nothing is called, posted or created.
//
//   node apps/desktop/test/live/spoken-amid-eval.ts [--home ~/.codex] [--only de,en] [--rounds 1] [--side 3]
//
// Never prints a token or an account id.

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
const only = arg('only', '').split(',').filter(Boolean), rounds = Number(arg('rounds', '1')), side = Number(arg('side', '3'));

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

/** What was dictated, the order, and what somebody else, mostly a television, says after it: cut in two where the first look falls. */
interface Case { lang: string; kind: string; before: string; order: string; after: [string, string]; to?: string }
const TV: Record<string, [string, string][]> = {
  de: [['Das Wetter bleibt auch morgen', 'wechselhaft, im Norden fällt bis zum Abend etwas Regen. Am Donnerstag kommt'], ['Und damit zum Sport. Die Mannschaft', 'hat gestern in der letzten Minute gewonnen, der Trainer war danach sehr zufrieden.']],
  en: [['The weather will stay mixed', 'tomorrow, with some rain in the north until the evening. On Thursday the'], ['And now the sport. The team', 'won in the last minute yesterday, and the coach was very happy afterwards.']],
  es: [['El tiempo seguirá variable', 'mañana, con algo de lluvia en el norte hasta la noche. El jueves'], ['Y ahora los deportes. El equipo', 'ganó ayer en el último minuto y el entrenador quedó muy contento.']],
  pl: [['Jutro pogoda nadal będzie', 'zmienna, na północy do wieczora popada deszcz. W czwartek'], ['A teraz sport. Drużyna', 'wygrała wczoraj w ostatniej minucie, a trener był bardzo zadowolony.']],
};
const SAID: Record<string, { before: string[]; orders: [string, string][]; none: string[] }> = {
  de: {
    before: ['Der Termin mit der Druckerei ist am Montag, und wir brauchen noch zwei Kisten Papier für das Büro.', 'Ich habe heute die neuen Entwürfe gesehen, und die Farben gefallen mir viel besser als beim letzten Mal.'],
    orders: [['Ruf Thomas an.', 'thomas'], ['Okay, ruf jetzt bitte die Clara an.', 'clara'], ['Tritt der Monday round bei.', 'monday']],
    none: ['Er hat mich gestern angerufen und nach der Rechnung gefragt.', 'Ruf Thomas morgen zurück und schick ihm das Angebot.', 'Thomas wollte mich eigentlich noch anrufen.', 'Ich muss Clara später noch anrufen, wenn sie wieder da ist.', 'Rufen Sie jetzt an und sichern Sie sich zwanzig Prozent.'],
  },
  en: {
    before: ['The meeting with the printer is on Monday, and we still need two boxes of paper for the office.', 'I saw the new drafts today, and I like the colours much better than last time.'],
    orders: [['Call Thomas.', 'thomas'], ['Okay, now please call Clara.', 'clara'], ['Join the Monday round.', 'monday']],
    none: ['I had to call off the trip because of the snow.', 'Call Thomas back tomorrow and send him the offer.', 'Thomas wanted to call me today.', 'I will have to call Clara later when she is back.', 'Call now and get twenty percent off.'],
  },
  es: {
    before: ['La reunión con la imprenta es el lunes, y todavía necesitamos dos cajas de papel para la oficina.', 'Hoy he visto los nuevos diseños, y los colores me gustan mucho más que la última vez.'],
    orders: [['Llama a Thomas.', 'thomas'], ['Vale, ahora llama a Clara, por favor.', 'clara'], ['Únete a la Monday round.', 'monday']],
    none: ['Me llamó ayer y preguntó por la factura.', 'Llama a Thomas mañana y mándale la oferta.', 'Thomas quería llamarme hoy.', 'Tengo que llamar a Clara más tarde, cuando vuelva.', 'Llame ahora y consiga un veinte por ciento de descuento.'],
  },
  pl: {
    before: ['Spotkanie z drukarnią jest w poniedziałek, a my potrzebujemy jeszcze dwóch kartonów papieru do biura.', 'Widziałem dziś nowe projekty i kolory podobają mi się dużo bardziej niż ostatnio.'],
    orders: [['Zadzwoń do Thomasa.', 'thomas'], ['Dobra, zadzwoń teraz do Clary.', 'clara'], ['Dołącz do Monday round.', 'monday']],
    none: ['Dzwonił do mnie wczoraj i pytał o fakturę.', 'Zadzwoń jutro do Thomasa i wyślij mu ofertę.', 'Thomas chciał dziś do mnie zadzwonić.', 'Muszę później zadzwonić do Clary, jak wróci.', 'Zadzwoń teraz i zyskaj dwadzieścia procent zniżki.'],
  },
};
const cases: Case[] = [];
for (const [lang, said] of Object.entries(SAID)) {
  if (only.length && !only.includes(lang)) continue;
  for (const [n, before] of ['', ...said.before].entries()) {
    const after = TV[lang]![n % 2]!;
    for (const [order, to] of said.orders) cases.push({ lang, kind: before ? 'order after dictation, talk goes on' : 'order alone, talk goes on', before, order, after, to });
    for (const order of said.none) cases.push({ lang, kind: 'only the word', before, order, after });
  }
}

async function look(words: string): Promise<{ got: string; to?: string; kept?: string; ms: number; failed: boolean }> {
  let last = 'by the lists';
  const reads = spokenModel(services, plan as never);
  const noted: ReadSpoken = async (ask) => { const reading = await reads(ask); last = reading ? `${reading.want}${reading.place ? ` ${reading.place.id}` : ''} ${reading.sure}` : 'no reading'; return reading; };
  const started = performance.now();
  const said = await spokenCommand(services, { words, places: true, amid: true }, chats, new Set(), noted);
  const to = said.kind === 'call' || said.kind === 'join' ? said.conversationId : undefined;
  return { got: `${last} => ${said.kind}${to ? ` ${to}` : ''}`, to, kept: 'text' in said ? said.text : undefined, ms: performance.now() - started, failed: last === 'no reading' };
}

const rows: { one: Case; acts?: string; verdict: 'right' | 'missed' | 'BAD' | 'failed'; line: string; ms: number }[] = [];
const queue = cases.flatMap((one) => Array.from({ length: rounds }, () => one));
await Promise.all(Array.from({ length: side }, async () => {
  for (let one = queue.shift(); one; one = queue.shift()) {
    const start = [one.before, one.order, one.after[0]].filter(Boolean).join(' ');
    const first = await look(start);
    const second = first.to ? await look(`${start} ${one.after[1]}`) : undefined; // the phone looks again only when the first was an order
    const acts = second?.to && second.to === first.to ? first.to : undefined;
    const verdict = first.failed || second?.failed ? 'failed' : acts === one.to ? 'right' : acts ? 'BAD' : 'missed';
    rows.push({ one, acts, verdict, ms: first.ms + (second?.ms ?? 0), line: `${verdict} [${one.lang}] "${start} | ${one.after[1]}" -> ${first.got}${second ? ` | ${second.got}, kept: ${second.kept ?? '-'}` : ''}` });
  }
}));

for (const kind of [...new Set(cases.map((one) => one.kind))]) for (const lang of [...new Set(cases.map((one) => one.lang))]) {
  const list = rows.filter((row) => row.one.kind === kind && row.one.lang === lang);
  const n = (verdict: string) => list.filter((row) => row.verdict === verdict).length;
  const ms = list.map((row) => row.ms).sort((a, b) => a - b);
  console.log(`${kind.padEnd(36)} ${lang}  right ${n('right')}/${list.length}  missed ${n('missed')}  bad ${n('BAD')}  failed ${n('failed')}  both readings p50 ${((ms[ms.length >> 1] ?? 0) / 1000).toFixed(1)} s`);
}
for (const row of rows) if (row.verdict !== 'right' || row.acts) console.log(row.line);
