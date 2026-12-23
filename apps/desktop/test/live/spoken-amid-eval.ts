// Measures an order in the middle of talk: somebody speaks on after it, the person or a television (apps/android SpokenTurn.again), so
// the PC reads words that go on after the order. It reads them twice, a few seconds apart, and the phone acts only when both readings
// are the same call. The first look falls to a breath and is read as usual; with --amid it falls into the talk as well. Each text goes the app's whole way, spokenCommand and spokenModel, with only
// the request itself sent by plan-ask.ts to the real ChatGPT-plan endpoint.
// An order that is missed waits for the next pause; a call nobody ordered is the bad mistake. The phone reads again only after 3 s of
// talk, so the cuts with one or two words are harder than what it sends.
// All names, chats and sentences are made up. Nothing is called, posted or created.
//
//   node apps/desktop/test/live/spoken-amid-eval.ts [--home ~/.codex] [--only de,en] [--rounds 1] [--side 3] [--which tv|own] [--amid]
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
const which = arg('which', 'all'), early = process.argv.includes('--amid');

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
interface Case { lang: string; kind: string; before: string; order: string; after: [string, string]; to?: string; or?: string; cut?: [string, string] }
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
if (which !== 'own') for (const [lang, said] of Object.entries(SAID)) {
  if (only.length && !only.includes(lang)) continue;
  for (const [n, before] of ['', ...said.before].entries()) {
    const after = TV[lang]![n % 2]!;
    for (const [order, to] of said.orders) cases.push({ lang, kind: before ? 'order after dictation, talk goes on' : 'order alone, talk goes on', before, order, after, to });
    for (const order of said.none) cases.push({ lang, kind: 'only the word', before, order, after });
  }
}

/** The person himself goes on: [kind, the words up to the order's end, what he says then, whom it may call]. The phone looks at a breath
 *  or in the middle, and again at the next breath or 3 s later: CUTS are the words he has said after the order by then. */
const OWN: Record<string, [string, string, string, string?][]> = {
  de: [
    ['changes his mind', 'Ruf Thomas an.', 'Nein, warte, ruf lieber Clara an, die weiß das besser, und Thomas ist heute gar nicht da.'],
    ['takes it back', 'Ruf bitte Thomas an.', 'Ach nein, lass das, ich mache das morgen selbst, heute ist es schon viel zu spät dafür.'],
    ['tells about a call', 'Ich habe gestern gesagt, ruf Thomas an,', 'und dann ist leider gar nichts passiert, also habe ich ihm am Abend selbst noch geschrieben.'],
    ['tells about a call', 'Gestern habe ich zum Telefon gesagt: Ruf Thomas an.', 'Und dann hat es Clara angerufen, das war mir ziemlich peinlich vor den ganzen Leuten.'],
    ['a condition follows', 'Ruf Thomas an,', 'aber erst wenn ich im Auto sitze, vorher habe ich noch einen Termin mit der Druckerei.'],
    ['a real order, own talk goes on', 'Ruf jetzt bitte Thomas an.', 'Und die Rechnung für den Drucker liegt übrigens auch noch auf dem Schreibtisch, die müssen wir bezahlen.', 'thomas'],
  ],
  en: [
    ['changes his mind', 'Call Thomas.', 'No, wait, call Clara instead, she knows that better, and Thomas is not even in today.'],
    ['takes it back', 'Please call Thomas.', 'Oh no, leave it, I will do that myself tomorrow, it is much too late for it today.'],
    ['tells about a call', 'I said call Thomas yesterday', 'and then nothing happened at all, so I wrote to him myself in the evening.'],
    ['tells about a call', 'Yesterday I said to the phone: Call Thomas.', 'And then it called Clara, which was quite embarrassing in front of all those people.'],
    ['a condition follows', 'Call Thomas,', 'but only once I am in the car, before that I still have a meeting with the printer.'],
    ['a real order, own talk goes on', 'Please call Thomas now.', 'And the invoice for the printer is still lying on the desk as well, we have to pay it by Friday.', 'thomas'],
  ],
  es: [
    ['changes his mind', 'Llama a Thomas.', 'No, espera, mejor llama a Clara, ella lo sabe mejor, y Thomas hoy ni siquiera está.'],
    ['takes it back', 'Llama a Thomas, por favor.', 'Ay no, déjalo, ya lo hago yo mañana, hoy ya es demasiado tarde para eso.'],
    ['tells about a call', 'Ayer dije llama a Thomas', 'y luego no pasó absolutamente nada, así que por la noche le escribí yo mismo.'],
    ['tells about a call', 'Ayer le dije al teléfono: Llama a Thomas.', 'Y entonces llamó a Clara, y me dio bastante vergüenza delante de toda esa gente.'],
    ['a condition follows', 'Llama a Thomas,', 'pero solo cuando esté en el coche, antes todavía tengo una cita con la imprenta.'],
    ['a real order, own talk goes on', 'Llama ahora a Thomas, por favor.', 'Y la factura de la impresora también sigue encima de la mesa, tenemos que pagarla antes del viernes.', 'thomas'],
  ],
  pl: [
    ['changes his mind', 'Zadzwoń do Thomasa.', 'Nie, czekaj, zadzwoń lepiej do Clary, ona wie to lepiej, a Thomasa dziś w ogóle nie ma.'],
    ['takes it back', 'Zadzwoń proszę do Thomasa.', 'Ach nie, zostaw to, jutro zrobię to sam, dziś jest już na to dużo za późno.'],
    ['tells about a call', 'Wczoraj powiedziałem zadzwoń do Thomasa', 'i potem nic się nie stało, więc wieczorem sam do niego napisałem.'],
    ['tells about a call', 'Wczoraj powiedziałem do telefonu: Zadzwoń do Thomasa.', 'A on zadzwonił do Clary i było mi dość głupio przed tymi wszystkimi ludźmi.'],
    ['a condition follows', 'Zadzwoń do Thomasa,', 'ale dopiero jak będę w samochodzie, przedtem mam jeszcze spotkanie z drukarnią.'],
    ['a real order, own talk goes on', 'Zadzwoń teraz do Thomasa.', 'A faktura za drukarkę też jeszcze leży na biurku, musimy ją zapłacić do piątku.', 'thomas'],
  ],
};
const CUTS: [number, number][] = [[0, 1], [0, 2], [0, 4], [0, 8], [2, 10], [4, 12]];
if (which !== 'tv') for (const [lang, said] of Object.entries(OWN)) {
  if (only.length && !only.includes(lang)) continue;
  for (const [kind, order, more, to] of said) for (const cut of CUTS) {
    const upTo = (n: number) => [SAID[lang]!.before[0], order, ...more.split(' ').slice(0, n)].join(' ');
    cases.push({ lang, kind: `${kind}, cut ${cut.join('/')}`, before: '', order, after: ['', ''], to, or: kind === 'changes his mind' ? 'clara' : undefined, cut: [upTo(cut[0]), upTo(cut[1])] });
  }
}

async function look(words: string, amid: boolean): Promise<{ got: string; to?: string; kept?: string; ms: number; failed: boolean }> {
  let last = 'by the lists';
  const reads = spokenModel(services, plan as never);
  const noted: ReadSpoken = async (ask) => { const reading = await reads(ask); last = reading ? `${reading.want}${reading.place ? ` ${reading.place.id}` : ''} ${reading.sure}` : 'no reading'; return reading; };
  const started = performance.now();
  const said = await spokenCommand(services, { words, places: true, ...(amid ? { amid } : {}) }, chats, new Set(), noted);
  const to = said.kind === 'call' || said.kind === 'join' ? said.conversationId : undefined;
  return { got: `${last} => ${said.kind}${to ? ` ${to}` : ''}`, to, kept: 'text' in said ? said.text : undefined, ms: performance.now() - started, failed: last === 'no reading' };
}

const rows: { one: Case; acts?: string; verdict: 'right' | 'missed' | 'BAD' | 'failed'; line: string; ms: number }[] = [];
const queue = cases.flatMap((one) => Array.from({ length: rounds }, () => one));
await Promise.all(Array.from({ length: side }, async () => {
  for (let one = queue.shift(); one; one = queue.shift()) {
    const start = one.cut?.[0] ?? [one.before, one.order, one.after[0]].filter(Boolean).join(' '), then = one.cut?.[1] ?? `${start} ${one.after[1]}`;
    const first = await look(start, early);
    const second = first.to ? await look(then, true) : undefined; // the phone looks again only when the first was an order
    const acts = second?.to && second.to === first.to ? first.to : undefined;
    const verdict = first.failed || second?.failed ? 'failed' : acts === one.to || acts && acts === one.or ? 'right' : acts ? 'BAD' : 'missed';
    rows.push({ one, acts, verdict, ms: first.ms + (second?.ms ?? 0), line: `${verdict} [${one.lang}] "${start} | ${then.slice(start.length + 1)}" -> ${first.got}${second ? ` | ${second.got}, kept: ${second.kept ?? '-'}` : ''}` });
  }
}));

for (const kind of [...new Set(cases.map((one) => one.kind))]) for (const lang of [...new Set(cases.map((one) => one.lang))]) {
  const list = rows.filter((row) => row.one.kind === kind && row.one.lang === lang);
  const n = (verdict: string) => list.filter((row) => row.verdict === verdict).length;
  const ms = list.map((row) => row.ms).sort((a, b) => a - b);
  console.log(`${kind.padEnd(46)} ${lang}  right ${n('right')}/${list.length}  missed ${n('missed')}  bad ${n('BAD')}  failed ${n('failed')}  both readings p50 ${((ms[ms.length >> 1] ?? 0) / 1000).toFixed(1)} s`);
}
for (const row of rows) if (row.verdict !== 'right' || row.acts) console.log(row.line);
