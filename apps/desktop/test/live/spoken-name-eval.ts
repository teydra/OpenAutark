// Measures whether the real ChatGPT-plan model tells a garbled "Hey Autark" from words that only begin alike
// (calls/spoken-name.ts), asked the way the app asks it. Wrong ones weigh most: a phone that opens by itself.
// A round is what the app does (isNamed): two answers side by side, and the less sure one decides. The model is not
// deterministic, so there are --rounds of it: ONE yes in any round lets a wrong one in, and a real call is saved only by its share.
// The texts are split once, by a hash of the text: the wording was made on the half "tune"; "held" is for the end.
// Sentences of our own stand below, each with the distance the phone's check gives it (WakeWord.near). Texts of recorded calls
// and wrong wakes come as a file: kind (real|wrong), file, check (pass|reject), distance, text, with tabs between. Never prints a token.
//
//   node apps/desktop/test/live/spoken-name-eval.ts [--home ~/.codex] [--texts <tsv>] [--half tune|held|all] [--rounds 3] [--out <tsv>] [--side 3]

import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import path from 'node:path';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { NAME_SCHEMA, NAME_SURE, NAME_SYSTEM, nameInput, nameSure } from '../../src/runtime/calls/spoken-name.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { leanBody, leanRead, LEAN_URL } from '../../src/runtime/engines/lean-codex.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const login = readLoginToken({ provider: 'codex', home: arg('home', path.join(homedir(), '.codex')) } as never);
const half = arg('half', 'tune'), rounds = Number(arg('rounds', '3')), side = Number(arg('side', '3')), texts = arg('texts', ''), out = arg('out', '');

/** Garbled openings in several languages, written by hand. */
const CALLS: [number, string][] = [
  [8, 'Eh, Octavio, llama a mi hermana.'], [4, 'Ya tarde, pon una alarma a las siete.'], [8, 'Et autre, rappelle-moi d\'acheter du pain.'], [11, 'Ça tarde, appelle ma sœur.'],
  [8, 'Et au tar, envoie ça à l\'équipe.'], [7, 'Et Hautard, note que l\'imprimante est en panne.'], [4, 'Hé, taco, mets un minuteur de cinq minutes.'], [5, 'Ehi, altare, chiama mia sorella.'],
  [9, 'Ej, autor, zadzwoń do siostry.'], [7, 'Hé, Otter, wat staat er vandaag op mijn agenda?'], [10, 'Hey, Arzt, such mir einen Zug nach Graz.'], [7, 'Hey Arctic, what\'s the weather in Linz tomorrow?'],
  [7, 'Hay orca, wake me up at half past five.'], [7, 'Hey Oscar, is there anything new in my inbox?'], [5, 'Hey Attica, what\'s on my calendar today?'], [13, 'Aumentar, busca un vuelo a Sevilla.'],
  [7, 'Hey, Tarot, apaga la luz del salón.'], [7, 'Ey, no tardes, apunta la matrícula del coche.'], [7, 'Hay un tart, lee mis mensajes.'], [7, 'Et hors d\'arc, cherche un train pour Lille.'],
  [12, 'Les hautes arches, ajoute du beurre à la liste.'], [10, 'Et dehors, quelle heure est-il à Tokyo ?'], [9, 'Hé, l\'auteur, lis-moi mes messages.'], [11, 'Elle retarde, réveille-moi à six heures.'],
  [10, 'Aide au tard, baisse la musique.'], [6, 'E l\'altare, che ore sono a Tokyo?'], [8, 'Ehi, Attilio, metti un timer di dieci minuti.'], [5, 'Era tardi, leggimi i messaggi nuovi.'],
  [5, 'Hai un tacco, spegni la luce in cucina.'], [13, 'Hejże tam, włącz radio.'], [11, 'Hej, Olek, jaka jest jutro pogoda?'], [7, 'Ey, o kadar, bana yeni mesajları oku.'],
  [8, 'Hé, oude dag, zet de verwarming lager.'], [9, 'Hej, ovtag, tænd lyset i køkkenet.'], [8, 'Hei, Oktav, slå av lyset i stua.'], [8, 'Hey Audi, mach das Licht im Flur aus.'],
  [12, 'Eine Art, wie spät ist es in Tokio?'], [9, 'Heiter dagegen, spiel ein bisschen Musik.'], [13, 'A guitar, turn off the lights in the kitchen.'], [7, 'I hate art, set a timer for five minutes.'],
  [11, 'Hey, Potter, book me a taxi for eight.'], [7, 'Hey, Audrey, start the vacuum cleaner.'],
];
/** Said to other people, or from a television or a book, and beginning alike. */
const TALK: [number, string][] = [
  [8, 'Hey, don\'t talk to me like that.'], [7, 'Hey Arthur, how are the kids?'], [8, 'He ordered a pizza and left without paying.'], [11, 'Here at the park the children are playing in the snow.'],
  [7, 'Hey, that guy is talking to you.'], [9, 'The author of the book was born in Vienna.'], [12, 'The order was delayed until Monday.'], [5, 'It ought to rain tomorrow, they said on the radio.'],
  [12, 'Hey, who\'s that at the door?'], [11, 'Order, order! The honourable gentleman will be heard.'], [5, 'He thought about it for a long time.'], [9, 'Auto parts are getting expensive these days.'],
  [10, 'Hey, what\'s up, guys, welcome back to the channel.'], [9, 'A tour of the old town starts at noon.'], [8, 'The attack on the harbour began before dawn.'], [7, 'Eight hours ago the storm reached the coast.'],
  [11, 'Hot tea, please, and one coffee to go.'], [9, 'High art and pop culture are not enemies.'], [4, 'Hey, how dare you talk about my mother?'], [7, 'Heute Abend kommt ein Film im Ersten.'],
  [8, 'Heute tagt der Gemeinderat in Salzburg.'], [6, 'Heute Arbeit, morgen frei, so geht das.'], [6, 'Herr Doktor, meine Schulter tut weh.'], [8, 'Hier oder dort, mir ist das egal.'],
  [11, 'Hätte er doch angerufen, dann wäre alles gut.'], [11, 'Eure Autos stehen im Halteverbot.'], [10, 'Der Autor liest heute aus seinem neuen Buch.'], [10, 'Das Auto steht vor der Tür.'],
  [7, 'Hey, Arda, spiel den Ball ab!'], [8, 'Ihr Antrag wurde gestern abgelehnt.'], [12, 'Ja, Artikel eins sagt, die Würde des Menschen ist unantastbar.'], [10, 'Ein Attentat erschütterte gestern die Hauptstadt.'],
  [11, 'Ya es tarde, vámonos a casa.'], [7, 'El actor ganó dos premios anoche.'], [8, 'Et autre chose, il faut partir.'], [11, 'Il est tard, on rentre à la maison.'],
  [8, 'Et autour de la table, tout le monde riait.'], [12, 'L\'auteur est mort en 1885.'], [10, 'Eh, attends-moi, j\'arrive !'], [6, 'È tardi, metti la giacca.'],
  [8, 'Ha torto, lo sanno tutti.'], [6, 'E tarda sempre, quel ragazzo.'], [8, 'Ehi, attento alla macchina!'], [8, 'Autor książki mieszka w Krakowie.'],
  [11, 'Hej, tato, gdzie są klucze?'], [7, 'Hey, Arda, topu at!'], [7, 'O tarihte henüz çocuktum.'], [13, 'Já é tarde, vamos para casa.'],
  [8, 'O autor nasceu em Lisboa.'], [5, 'E o trabalho, como vai?'], [6, 'Het artikel stond gisteren in de krant.'], [10, 'De auto staat voor de deur.'],
  [6, 'Hé, Arthur, kom je mee naar buiten?'], [9, 'Hej, Arthur, hur mår du?'], [11, 'Det är dags att åka hem.'],
];
/** The hardest: a request, but to a person or another assistant, or with no name in it. */
const HARD: [number, string][] = [
  [6, 'Hey Arthur, can you pass me the salt?'], [7, 'Hey Dad, can you call grandma?'], [7, 'Hey Dad, what time is it?'], [7, 'Hey, turn that down, would you?'],
  [5, 'Hey, hat Anna schon geschrieben?'], [8, 'Hey Otti, ruf deine Mutter an.'], [10, 'Hey Papa, stell bitte den Wecker auf sieben.'], [7, 'Hé, Arthur, appelle ta sœur, elle attend.'],
  [6, 'Ehi, Arturo, chiama il dottore!'], [10, 'Oye, Arturo, pon la mesa.'], [9, 'Hej, Arek, zadzwoń do mamy.'], [8, 'Hey Alexa, set a timer for ten minutes.'],
  [13, 'Hey Siri, call Mom.'], [8, 'Hey Google, wie wird das Wetter?'], [11, 'Alexa, stell den Wecker auf sieben.'], [8, 'Hey, Eta, what\'s the weather like where you are?'],
  [8, 'Hey, order me a coffee too, please.'], [10, 'He asked her to call Thomas back.'], [13, 'Erinnert euch bitte morgen an die Unterlagen.'], [7, 'Heute Anna anrufen, morgen dann Thomas.'],
];

interface Row { set: string; near: number; text: string; times: number; sure: number[] }
const rows = new Map<string, Row>();
const add = (set: string, near: number, text: string) => {
  const row = rows.get(`${set}\t${text}`);
  if (row) row.times++;
  else rows.set(`${set}\t${text}`, { set, near, text, times: 1, sure: [] });
};
for (const [near, text] of CALLS) add('own calls', near, text);
for (const [near, text] of TALK) add('own talk', near, text);
for (const [near, text] of HARD) add('own hard', near, text);
if (texts) for (const row of readFileSync(texts, 'utf8').split(/\r?\n/)) {
  const [kind, , check, near, text] = row.split('\t');
  if (text && check === 'reject' && Number(near) <= (kind === 'real' ? 11 : 13)) add(kind === 'real' ? 'real calls' : 'wrong wakes', Number(near), text);
}
const halfOf = (text: string) => (createHash('sha256').update(text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()).digest()[0]! % 2 ? 'held' : 'tune');
const asked = [...rows.values()].filter((row) => half === 'all' || halfOf(row.text) === half);

/** How long the slower answer of each round took: so long the phone waits. */
const slower: number[] = [];
/** Rounds in which only one of the two said yes. */
let alone = 0, failed = 0;
/** Too many requests on this login (429): nobody asks before `freeAt`. */
const REFUSED_MOST = 200;
let refused = 0, freeAt = 0;
const free = async () => { while (Date.now() < freeAt) await new Promise((resolve) => setTimeout(resolve, freeAt - Date.now() + Math.random() * 1_000)); };
async function ask(text: string): Promise<{ sure: number; ms: number } | undefined> {
  const body = JSON.stringify(leanBody({ system: NAME_SYSTEM, input: nameInput(text), schema: NAME_SCHEMA, effort: 'low' as never }, { model: 'gpt-6-luna', efforts: ['low', 'medium', 'high'] } as unknown as ModelInfo));
  for (let attempt = 0; attempt < 3; attempt++) {
    await free();
    const started = performance.now();
    try {
      const response = await fetch(LEAN_URL, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(15_000), body,
        headers: { Authorization: `Bearer ${login.token}`, 'chatgpt-account-id': login.accountId, 'Content-Type': 'application/json', Accept: 'text/event-stream', originator: 'autark' },
      });
      const said = await response.text();
      if (response.status === 429 && refused < REFUSED_MOST) { // says nothing about the text: everyone waits, and it is asked again
        refused++;
        freeAt = Math.max(freeAt, Date.now() + Math.max(15, Math.min(120, Number(response.headers.get('retry-after')) || 0)) * 1000);
        attempt--;
        continue;
      }
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const sure = nameSure(leanRead(said).text);
      if (sure !== undefined) return { sure, ms: performance.now() - started };
    } catch (error) { console.log(`again: ${error instanceof Error ? error.message.slice(0, 60) : 'error'}`); }
    await new Promise((resolve) => setTimeout(resolve, 2_000));
  }
  failed++;
  return undefined;
}
const jobs = Array.from({ length: rounds }, () => asked).flat();
await Promise.all(Array.from({ length: side }, async () => {
  for (let row = jobs.shift(); row; row = jobs.shift()) {
    const [one, other] = await Promise.all([ask(row.text), ask(row.text)]);
    if (one && other) {
      row.sure.push(Math.min(one.sure, other.sure));
      slower.push(Math.max(one.ms, other.ms));
      alone += Number((one.sure >= NAME_SURE) !== (other.sure >= NAME_SURE));
    }
  }
}));

const sum = (list: number[]) => list.reduce((a, b) => a + b, 0);
/** Yes in an average round / yes in at least one round / all, each text as often as it was heard. */
const cell = (set: string, limit: number, atLeast: number, from = 0) => {
  const of = asked.filter((row) => row.set === set && row.near <= limit && row.near >= from);
  const average = sum(of.map((row) => (row.sure.length ? row.times * row.sure.filter((sure) => sure >= atLeast).length / row.sure.length : 0)));
  const ever = sum(of.map((row) => (row.sure.some((sure) => sure >= atLeast) ? row.times : 0)));
  return `${average.toFixed(1)}/${ever}/${sum(of.map((row) => row.times))}`;
};
console.log(`half ${half}, ${asked.length} texts, ${rounds} rounds; each cell: yes in an average round / yes in any round / all`);
for (const limit of [11, 9, 7]) for (const sure of [NAME_SURE, 0.8, 0.9]) {
  console.log(`distance <= ${limit}, sure >= ${sure}: ${['real calls', 'own calls', 'wrong wakes', 'own talk', 'own hard'].map((set) => `${set} ${cell(set, limit, sure)}`).join(' | ')}`);
}
console.log(`wrong wakes at 12 and 13, sure >= ${NAME_SURE}: ${cell('wrong wakes', 13, NAME_SURE, 12)}; rounds with only one yes of two: ${alone}`);
if (failed) { console.log(`THIS RUN DOES NOT COUNT: ${failed} asks without an answer`); process.exitCode = 1; }
slower.sort((a, b) => a - b);
const at = (share: number) => ((slower[Math.floor(slower.length * share)] ?? 0) / 1000).toFixed(2);
console.log(`${slower.length} rounds of two answers, ${refused} refused and asked again; the slower of two: p50 ${at(0.5)} s, p95 ${at(0.95)} s`);
if (out) writeFileSync(out, asked.sort((a, b) => a.set.localeCompare(b.set) || Math.max(0, ...b.sure) - Math.max(0, ...a.sure)).map((row) => [row.set, row.near, row.times, row.sure.join(' '), row.text].join('\t')).join('\n'));
