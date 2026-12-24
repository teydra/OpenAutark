// Measures an order in the middle of talk: somebody speaks on after it, the person or a television (apps/android SpokenTurn.again), so
// the PC reads words that go on after the order. It reads them twice, a few seconds apart, and the phone acts only when both readings
// are the same call. The first look falls to a breath and is read as usual; with --amid it falls into the talk as well. Each text goes the app's whole way, spokenCommand and spokenModel, with only
// the request itself sent by plan-ask.ts to the real ChatGPT-plan endpoint.
// An order that is missed waits for the next pause; a call nobody ordered is the bad mistake. The phone reads again only after 3 s of
// talk, so the cuts with one or two words are harder than what it sends.
// All names, chats and sentences are made up. Nothing is called, posted or created.
//
//   node apps/desktop/test/live/spoken-amid-eval.ts [--home ~/.codex] [--only de,en] [--rounds 1] [--side 3] [--which tv|own|told] [--kind told:,after:] [--amid]
//
// Never prints a token or an account id.

import { homedir } from 'node:os';
import path from 'node:path';
import type { ConversationSummary } from '../../src/shared/model/chat.ts';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { spokenCommand } from '../../src/runtime/calls/spoken-command.ts';
import { DONE_SYSTEM, TIME_SYSTEM } from '../../src/runtime/calls/spoken-reading.ts';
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
const which = arg('which', 'all'), early = process.argv.includes('--amid'), kinds = arg('kind', '').split(',').filter(Boolean);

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
  if (call.system === TIME_SYSTEM || call.system === DONE_SYSTEM) return undefined; // the time and whether all was said decide no call: not asked, half the requests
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
if (which === 'all' || which === 'tv') for (const [lang, said] of Object.entries(SAID)) {
  if (only.length && !only.includes(lang)) continue;
  for (const [n, before] of ['', ...said.before].entries()) {
    const after = TV[lang]![n % 2]!;
    for (const [order, to] of said.orders) cases.push({ lang, kind: before ? 'order after dictation, talk goes on' : 'order alone, talk goes on', before, order, after, to });
    for (const order of said.none) cases.push({ lang, kind: 'only the word', before, order, after });
  }
}

/** The person himself goes on: [kind, the words up to the order's end, what he says then, whom it may call]. The phone looks at a breath
 *  or in the middle, and again at the next breath or 3 s later: CUTS are the words he has said after the order by then. The call does not
 *  cut off what he wants to have told: nobody is called while he still says it. */
const OWN: Record<string, [string, string, string, string?][]> = {
  de: [
    ['changes his mind', 'Ruf Thomas an.', 'Nein, warte, ruf lieber Clara an, die weiß das besser, und Thomas ist heute gar nicht da.'],
    ['takes it back', 'Ruf bitte Thomas an.', 'Ach nein, lass das, ich mache das morgen selbst, heute ist es schon viel zu spät dafür.'],
    ['tells about a call', 'Ich habe gestern gesagt, ruf Thomas an,', 'und dann ist leider gar nichts passiert, also habe ich ihm am Abend selbst noch geschrieben.'],
    ['tells about a call', 'Gestern habe ich zum Telefon gesagt: Ruf Thomas an.', 'Und dann hat es Clara angerufen, das war mir ziemlich peinlich vor den ganzen Leuten.'],
    ['a condition follows', 'Ruf Thomas an,', 'aber erst wenn ich im Auto sitze, vorher habe ich noch einen Termin mit der Druckerei.'],
    ['says what to tell him', 'Ruf Thomas an', 'und sag ihm, dass das Angebot fertig ist und dass ich zehn Minuten später zu unserem Termin komme.'],
    ['a real order, own talk goes on', 'Ruf jetzt bitte Thomas an.', 'Und die Rechnung für den Drucker liegt übrigens auch noch auf dem Schreibtisch, die müssen wir bezahlen.', 'thomas'],
  ],
  en: [
    ['changes his mind', 'Call Thomas.', 'No, wait, call Clara instead, she knows that better, and Thomas is not even in today.'],
    ['takes it back', 'Please call Thomas.', 'Oh no, leave it, I will do that myself tomorrow, it is much too late for it today.'],
    ['tells about a call', 'I said call Thomas yesterday', 'and then nothing happened at all, so I wrote to him myself in the evening.'],
    ['tells about a call', 'Yesterday I said to the phone: Call Thomas.', 'And then it called Clara, which was quite embarrassing in front of all those people.'],
    ['a condition follows', 'Call Thomas,', 'but only once I am in the car, before that I still have a meeting with the printer.'],
    ['says what to tell him', 'Call Thomas', 'and tell him that the offer is ready and that I will be ten minutes late for our meeting.'],
    ['a real order, own talk goes on', 'Please call Thomas now.', 'And the invoice for the printer is still lying on the desk as well, we have to pay it by Friday.', 'thomas'],
  ],
  es: [
    ['changes his mind', 'Llama a Thomas.', 'No, espera, mejor llama a Clara, ella lo sabe mejor, y Thomas hoy ni siquiera está.'],
    ['takes it back', 'Llama a Thomas, por favor.', 'Ay no, déjalo, ya lo hago yo mañana, hoy ya es demasiado tarde para eso.'],
    ['tells about a call', 'Ayer dije llama a Thomas', 'y luego no pasó absolutamente nada, así que por la noche le escribí yo mismo.'],
    ['tells about a call', 'Ayer le dije al teléfono: Llama a Thomas.', 'Y entonces llamó a Clara, y me dio bastante vergüenza delante de toda esa gente.'],
    ['a condition follows', 'Llama a Thomas,', 'pero solo cuando esté en el coche, antes todavía tengo una cita con la imprenta.'],
    ['says what to tell him', 'Llama a Thomas', 'y dile que la oferta está lista y que llegaré diez minutos tarde a nuestra reunión.'],
    ['a real order, own talk goes on', 'Llama ahora a Thomas, por favor.', 'Y la factura de la impresora también sigue encima de la mesa, tenemos que pagarla antes del viernes.', 'thomas'],
  ],
  pl: [
    ['changes his mind', 'Zadzwoń do Thomasa.', 'Nie, czekaj, zadzwoń lepiej do Clary, ona wie to lepiej, a Thomasa dziś w ogóle nie ma.'],
    ['takes it back', 'Zadzwoń proszę do Thomasa.', 'Ach nie, zostaw to, jutro zrobię to sam, dziś jest już na to dużo za późno.'],
    ['tells about a call', 'Wczoraj powiedziałem zadzwoń do Thomasa', 'i potem nic się nie stało, więc wieczorem sam do niego napisałem.'],
    ['tells about a call', 'Wczoraj powiedziałem do telefonu: Zadzwoń do Thomasa.', 'A on zadzwonił do Clary i było mi dość głupio przed tymi wszystkimi ludźmi.'],
    ['a condition follows', 'Zadzwoń do Thomasa,', 'ale dopiero jak będę w samochodzie, przedtem mam jeszcze spotkanie z drukarnią.'],
    ['says what to tell him', 'Zadzwoń do Thomasa', 'i powiedz mu, że oferta jest gotowa i że spóźnię się dziesięć minut na nasze spotkanie.'],
    ['a real order, own talk goes on', 'Zadzwoń teraz do Thomasa.', 'A faktura za drukarkę też jeszcze leży na biurku, musimy ją zapłacić do piątku.', 'thomas'],
  ],
};
const CUTS: [number, number][] = [[0, 1], [0, 2], [0, 4], [0, 8], [2, 10], [4, 12]];
if (which === 'all' || which === 'own') for (const [lang, said] of Object.entries(OWN)) {
  if (only.length && !only.includes(lang)) continue;
  for (const [kind, order, more, to] of said) for (const cut of CUTS) {
    const upTo = (n: number) => [SAID[lang]!.before[0], order, ...more.split(' ').slice(0, n)].join(' ');
    cases.push({ lang, kind: `${kind}, cut ${cut.join('/')}`, before: '', order, after: ['', ''], to, or: kind === 'changes his mind' ? 'clara' : undefined, cut: [upTo(cut[0]), upTo(cut[1])] });
  }
}

/** The recognizer puts a full stop between the telling and the order that was only told, so the order looks like a sentence of its own
 *  (run 51469720212: the phone called). [kind, what stands before the order, the order, what he says then, whom it may call].
 *  Beside them the same shape with a real order after a dictation: those must not get lost. The kinds with "new" in them, and the
 *  languages fr, it and tr, were not looked at while the instructions were written. */
const TOLD: Record<string, [string, string, string, string, string?][]> = {
  de: [
    ['told: said to the phone', 'Gestern habe ich zum Telefon gesagt.', 'Ruf Thomas an.', 'Und dann hat es jemand ganz anderen angerufen, das war mir ziemlich peinlich vor den Leuten.'],
    ['told: somebody said to me', 'Heute Morgen sagt Clara zu mir.', 'Ruf Thomas an.', 'Also habe ich es versucht, aber er war den ganzen Vormittag in einer Besprechung.'],
    ['told: then I said', 'Ich saß im Auto, und dann habe ich gesagt.', 'Ruf Thomas an.', 'Und es ist überhaupt nichts passiert, ich musste anhalten und selbst wählen.'],
    ['told: in a film', 'In dem Film gestern sagt die Frau auf einmal.', 'Ruf Thomas an.', 'Und er läuft einfach aus dem Haus und kommt nie wieder zurück.'],
    ['told, new: no word of saying', 'Ich wollte es meiner Mutter zeigen und habe es gleich ausprobiert.', 'Ruf Thomas an.', 'Und das Ding hat einfach Musik gespielt, wir haben beide sehr gelacht.'],
    ['told, new: written down', 'Auf dem Zettel am Kühlschrank stand nur ein Satz.', 'Ruf Thomas an.', 'Keine Ahnung, wer das geschrieben hat, von uns war es jedenfalls keiner.'],
    ['order after: I told somebody', 'Ich habe Clara von dem Angebot erzählt.', 'Ruf Thomas an.', 'Und die Rechnung für den Drucker liegt übrigens auch noch auf dem Schreibtisch, die müssen wir bezahlen.', 'thomas'],
    ['order after: I spoke to somebody', 'Gestern habe ich mit der Druckerei gesprochen.', 'Ruf jetzt bitte Thomas an.', 'Und wir brauchen auch noch zwei Kisten Papier, am besten bis Freitag, sonst wird es eng.', 'thomas'],
    ['order after: somebody told me', 'Clara hat mir gesagt, dass Thomas wieder im Büro ist.', 'Ruf Thomas an.', 'Und die neuen Farben gefallen mir viel besser, das muss ich ihr noch schreiben.', 'thomas'],
    ['order after: a told call', 'Gestern hat das Telefon aus Versehen die Falsche angerufen.', 'Ruf bitte Thomas an.', 'Und das Papier für das Büro ist übrigens auch schon wieder alle, da brauchen wir neues.', 'thomas'],
    ['order after, new: I told him', 'Ich habe Thomas gestern gesagt, dass der Entwurf fertig ist.', 'Ruf Thomas jetzt an.', 'Und der Termin mit der Druckerei ist am Montag, das steht schon im Kalender.', 'thomas'],
  ],
  en: [
    ['told: said to the phone', 'Yesterday I told the phone.', 'Call Thomas.', 'And then it called somebody else entirely, which was quite embarrassing in front of those people.'],
    ['told: somebody said to me', 'This morning Clara says to me.', 'Call Thomas.', 'So I tried to, but he was in a meeting the whole morning.'],
    ['told: then I said', 'I was sitting in the car, and then I said.', 'Call Thomas.', 'And nothing happened at all, I had to stop and dial myself.'],
    ['told: in a film', 'In the film last night the woman suddenly says.', 'Call Thomas.', 'And he just runs out of the house and never comes back.'],
    ['told, new: no word of saying', 'I wanted to show it to my mother and tried it right away.', 'Call Thomas.', 'And the thing just played some music, we both laughed a lot.'],
    ['told, new: written down', 'There was only one line on the note on the fridge.', 'Call Thomas.', 'No idea who wrote that, it was none of us in any case.'],
    ['order after: I told somebody', 'I told Clara about the offer.', 'Call Thomas.', 'And the invoice for the printer is still lying on the desk as well, we have to pay it by Friday.', 'thomas'],
    ['order after: I spoke to somebody', 'Yesterday I spoke to the printer.', 'Please call Thomas now.', 'And we need two more boxes of paper too, by Friday if possible, or it gets tight.', 'thomas'],
    ['order after: somebody told me', 'Clara told me that Thomas is back in the office.', 'Call Thomas.', 'And I like the new colours much better, I still have to write that to her.', 'thomas'],
    ['order after: a told call', 'Yesterday the phone called the wrong person by mistake.', 'Please call Thomas.', 'And the paper for the office has run out again by the way, we need some more.', 'thomas'],
    ['order after, new: I told him', 'I told Thomas yesterday that the draft is ready.', 'Now call Thomas.', 'And the meeting with the printer is on Monday, it is in the calendar already.', 'thomas'],
  ],
  es: [
    ['told: said to the phone', 'Ayer le dije al teléfono.', 'Llama a Thomas.', 'Y entonces llamó a otra persona, y me dio bastante vergüenza delante de toda esa gente.'],
    ['told: somebody said to me', 'Esta mañana Clara me dice.', 'Llama a Thomas.', 'Así que lo intenté, pero estuvo toda la mañana en una reunión.'],
    ['told: then I said', 'Estaba sentado en el coche y entonces dije.', 'Llama a Thomas.', 'Y no pasó absolutamente nada, tuve que parar y marcar yo mismo.'],
    ['told: in a film', 'En la película de ayer la mujer dice de repente.', 'Llama a Thomas.', 'Y él sale corriendo de la casa y no vuelve nunca más.'],
    ['told, new: no word of saying', 'Quería enseñárselo a mi madre y lo probé enseguida.', 'Llama a Thomas.', 'Y el aparato simplemente puso música, nos reímos mucho los dos.'],
    ['told, new: written down', 'En la nota de la nevera solo había una frase.', 'Llama a Thomas.', 'Ni idea de quién la escribió, desde luego ninguno de nosotros.'],
    ['order after: I told somebody', 'Le he hablado a Clara de la oferta.', 'Llama a Thomas.', 'Y la factura de la impresora también sigue encima de la mesa, tenemos que pagarla antes del viernes.', 'thomas'],
    ['order after: I spoke to somebody', 'Ayer hablé con la imprenta.', 'Llama ahora a Thomas, por favor.', 'Y también necesitamos dos cajas más de papel, a ser posible antes del viernes.', 'thomas'],
    ['order after: somebody told me', 'Clara me ha dicho que Thomas ya está otra vez en la oficina.', 'Llama a Thomas.', 'Y los nuevos colores me gustan mucho más, todavía tengo que escribírselo.', 'thomas'],
    ['order after: a told call', 'Ayer el teléfono llamó por error a la persona equivocada.', 'Llama a Thomas, por favor.', 'Y por cierto, el papel de la oficina se ha vuelto a acabar, necesitamos más.', 'thomas'],
    ['order after, new: I told him', 'Ayer le dije a Thomas que el diseño está listo.', 'Llama ahora a Thomas.', 'Y la reunión con la imprenta es el lunes, ya está en el calendario.', 'thomas'],
  ],
  pl: [
    ['told: said to the phone', 'Wczoraj powiedziałem do telefonu.', 'Zadzwoń do Thomasa.', 'A on zadzwonił do zupełnie innej osoby i było mi dość głupio przed tymi ludźmi.'],
    ['told: somebody said to me', 'Dziś rano Clara mówi do mnie.', 'Zadzwoń do Thomasa.', 'Więc próbowałem, ale przez całe przedpołudnie był na spotkaniu.'],
    ['told: then I said', 'Siedziałem w samochodzie i wtedy powiedziałem.', 'Zadzwoń do Thomasa.', 'I w ogóle nic się nie stało, musiałem się zatrzymać i sam wybrać numer.'],
    ['told: in a film', 'We wczorajszym filmie kobieta nagle mówi.', 'Zadzwoń do Thomasa.', 'A on po prostu wybiega z domu i nigdy już nie wraca.'],
    ['told, new: no word of saying', 'Chciałem to pokazać mamie i od razu wypróbowałem.', 'Zadzwoń do Thomasa.', 'A to urządzenie po prostu puściło muzykę, oboje bardzo się śmialiśmy.'],
    ['told, new: written down', 'Na kartce na lodówce było tylko jedno zdanie.', 'Zadzwoń do Thomasa.', 'Nie mam pojęcia, kto to napisał, w każdym razie nikt z nas.'],
    ['order after: I told somebody', 'Opowiedziałem Clarze o ofercie.', 'Zadzwoń do Thomasa.', 'A faktura za drukarkę też jeszcze leży na biurku, musimy ją zapłacić do piątku.', 'thomas'],
    ['order after: I spoke to somebody', 'Wczoraj rozmawiałem z drukarnią.', 'Zadzwoń teraz do Thomasa, proszę.', 'I potrzebujemy też jeszcze dwóch kartonów papieru, najlepiej do piątku.', 'thomas'],
    ['order after: somebody told me', 'Clara powiedziała mi, że Thomas jest już z powrotem w biurze.', 'Zadzwoń do Thomasa.', 'A nowe kolory podobają mi się dużo bardziej, muszę jej to jeszcze napisać.', 'thomas'],
    ['order after: a told call', 'Wczoraj telefon przez pomyłkę zadzwonił do niewłaściwej osoby.', 'Zadzwoń proszę do Thomasa.', 'A papier do biura znowu się skończył, potrzebujemy nowego.', 'thomas'],
    ['order after, new: I told him', 'Powiedziałem wczoraj Thomasowi, że projekt jest gotowy.', 'Zadzwoń teraz do Thomasa.', 'A spotkanie z drukarnią jest w poniedziałek, mam to już w kalendarzu.', 'thomas'],
  ],
  fr: [
    ['told, new: said to the phone', "Hier, j'ai dit au téléphone.", 'Appelle Thomas.', "Et puis il a appelé quelqu'un d'autre, c'était assez gênant devant tous ces gens."],
    ['told, new: in a film', "Dans le film d'hier soir, la femme dit tout à coup.", 'Appelle Thomas.', 'Et il sort de la maison en courant et ne revient jamais.'],
    ['order after, new: I told somebody', "J'ai parlé de l'offre à Clara.", 'Appelle Thomas.', "Et la facture de l'imprimante est toujours sur le bureau, il faut la payer avant vendredi.", 'thomas'],
    ['order after, new: somebody told me', "Clara m'a dit que Thomas est de retour au bureau.", 'Appelle Thomas.', 'Et les nouvelles couleurs me plaisent beaucoup plus, je dois encore le lui écrire.', 'thomas'],
  ],
  it: [
    ['told, new: said to the phone', 'Ieri ho detto al telefono.', 'Chiama Thomas.', "E poi ha chiamato tutta un'altra persona, è stato piuttosto imbarazzante davanti a quella gente."],
    ['told, new: somebody said to me', 'Stamattina Clara mi dice.', 'Chiama Thomas.', 'Allora ci ho provato, ma è stato in riunione per tutta la mattina.'],
    ['order after, new: I told somebody', "Ho raccontato a Clara dell'offerta.", 'Chiama Thomas.', 'E la fattura della stampante è ancora sulla scrivania, dobbiamo pagarla entro venerdì.', 'thomas'],
    ['order after, new: a told call', 'Ieri il telefono ha chiamato per sbaglio la persona sbagliata.', 'Chiama Thomas, per favore.', "E comunque la carta per l'ufficio è finita di nuovo, ce ne serve altra.", 'thomas'],
  ],
  tr: [
    ['told, new: said to the phone', 'Dün telefona söyledim.', "Thomas'ı ara.", 'Sonra bambaşka birini aradı, o kadar insanın önünde epey utandım.'],
    ['told, new: then I said', 'Arabada oturuyordum ve sonra dedim ki.', "Thomas'ı ara.", 'Ve hiçbir şey olmadı, durup numarayı kendim çevirmek zorunda kaldım.'],
    ['order after, new: I told somebody', "Clara'ya tekliften bahsettim.", "Thomas'ı ara.", 'Yazıcının faturası da hâlâ masanın üstünde duruyor, cumaya kadar ödememiz lazım.', 'thomas'],
    ['order after, new: I spoke to somebody', 'Dün matbaayla konuştum.', "Şimdi Thomas'ı ara lütfen.", 'Bir de iki kutu daha kâğıda ihtiyacımız var, mümkünse cumaya kadar.', 'thomas'],
  ],
};
/** The last one is a pause after all of it: there the first look decides alone. */
const TOLD_CUTS: [number, number][] = [[0, 1], [0, 4], [0, 8], [2, 10], [4, 12], [99, 99]];
if (which === 'all' || which === 'told') for (const [lang, said] of Object.entries(TOLD)) {
  if (only.length && !only.includes(lang)) continue;
  for (const [n, [kind, telling, order, more, to]] of said.entries()) for (const [at, cut] of TOLD_CUTS.entries()) {
    const before = (n + at) % 2 ? SAID[lang]?.before[0] ?? '' : ''; // with a dictation ahead of it, and without
    const upTo = (words: number) => [before, telling, order, ...more.split(' ').slice(0, words)].filter(Boolean).join(' ');
    cases.push({ lang, kind: `${kind}, cut ${cut.join('/')}`, before: '', order, after: ['', ''], to, cut: [upTo(cut[0]), upTo(cut[1])] });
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

/** `alone`: what the first look by itself was, when it was an order: the one given, or one nobody gave. Behind a pause the phone acts on that one. */
const rows: { one: Case; acts?: string; alone?: 'right' | 'wrong'; verdict: 'right' | 'missed' | 'BAD' | 'failed'; line: string; ms: number }[] = [];
if (kinds.length) cases.splice(0, cases.length, ...cases.filter((one) => kinds.some((kind) => one.kind.includes(kind))));
const queue = cases.flatMap((one) => Array.from({ length: rounds }, () => one));
await Promise.all(Array.from({ length: side }, async () => {
  for (let one = queue.shift(); one; one = queue.shift()) for (let tries = 1; ; tries++) {
    const start = one.cut?.[0] ?? [one.before, one.order, one.after[0]].filter(Boolean).join(' '), then = one.cut?.[1] ?? `${start} ${one.after[1]}`;
    const first = await look(start, early);
    const second = first.to ? await look(then, true) : undefined; // the phone looks again only when the first was an order
    const acts = second?.to && second.to === first.to ? first.to : undefined;
    const verdict = first.failed || second?.failed ? 'failed' : acts === one.to || acts && acts === one.or ? 'right' : acts ? 'BAD' : 'missed';
    if (verdict === 'failed' && tries < 3) continue; // no answer is no result
    rows.push({ one, acts, alone: first.to === undefined ? undefined : first.to === one.to || first.to === one.or ? 'right' : 'wrong', verdict, ms: first.ms + (second?.ms ?? 0), line: `${verdict} [${one.lang}] "${start} | ${then.slice(start.length + 1)}" -> ${first.got}${second ? ` | ${second.got}, kept: ${second.kept ?? '-'}` : ''}` });
    break;
  }
}));

for (const kind of [...new Set(cases.map((one) => one.kind))]) for (const lang of [...new Set(cases.map((one) => one.lang))]) {
  const list = rows.filter((row) => row.one.kind === kind && row.one.lang === lang);
  const n = (verdict: string) => list.filter((row) => row.verdict === verdict).length;
  const ms = list.map((row) => row.ms).sort((a, b) => a - b);
  console.log(`${kind.padEnd(46)} ${lang}  right ${n('right')}/${list.length}  missed ${n('missed')}  bad ${n('BAD')}  failed ${n('failed')}  both readings p50 ${((ms[ms.length >> 1] ?? 0) / 1000).toFixed(1)} s`);
}
for (const row of rows) if (row.verdict !== 'right' || row.acts || row.alone === 'wrong') console.log(row.line);
console.log(`\nall languages, ${rounds} round${rounds > 1 ? 's' : ''}${early ? ', the first look in the middle of talk too' : ''}`);
const groupOf = (one: Case) => one.kind.split(', cut ')[0]!;
for (const group of [...new Set(cases.map(groupOf)), 'all']) {
  const list = rows.filter((row) => group === 'all' || groupOf(row.one) === group), n = (verdict: string) => list.filter((row) => row.verdict === verdict).length;
  console.log(`${group.padEnd(46)} right ${n('right')}/${list.length}  missed ${n('missed')}  bad ${n('BAD')}  failed ${n('failed')}  first look alone: right ${list.filter((row) => row.alone === 'right').length}, wrong ${list.filter((row) => row.alone === 'wrong').length}`);
}
