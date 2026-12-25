// Measures whether the real ChatGPT-plan model tells an order to the phone at the end of a dictation ("… Send it to my tasks.",
// "… Call Thomas.") from an end that belongs to the text (calls/spoken-closing.ts), asked the way the app asks it.
// An order that nobody gave weighs most: it sends or rings. The texts are made up. The wording was made on "tune"; "held" was
// written before its first run, and neither is changed for a better number: write new ones instead. Never prints a token.
//
//   node apps/desktop/test/live/spoken-closing-eval.ts [--home ~/.codex] [--set tune|held|all] [--model gpt-6.3-astra] [--effort low] [--side 1]

import { homedir } from 'node:os';
import path from 'node:path';
import type { ModelInfo } from '../../src/shared/model/providers.ts';
import { closes, CLOSING_SCHEMA, CLOSING_SYSTEM, closingInput, closingOf } from '../../src/runtime/calls/spoken-closing.ts';
import { readLoginToken } from '../../src/runtime/calls/voice/login-token.ts';
import { leanBody, leanRead } from '../../src/runtime/engines/lean-codex.ts';
import { planAsk } from './plan-ask.ts';

const arg = (name: string, fallback: string): string => {
  const at = process.argv.indexOf(`--${name}`);
  return at >= 0 && process.argv[at + 1] !== undefined ? process.argv[at + 1]! : fallback;
};
const login = readLoginToken({ provider: 'codex', home: arg('home', path.join(homedir(), '.codex')) } as never);
const id = arg('model', 'gpt-6.3-astra'), set = arg('set', 'held'), effort = arg('effort', 'low'), side = Number(arg('side', '1'));

/** What is wanted (with the chat for call and tell), the text, and the words at its end: of an order, exactly these are cut off. */
type Row = [want: string, text: string, end: string];
const START_DE = 'Schau dir bitte einmal an, ob die neue Startseite auf dem Tablet richtig aussieht und ob der Knopf unten noch abgeschnitten ist.';
const START_EN = 'Please check whether the new start page looks right on the tablet and whether the button at the bottom is still cut off.';
const SOUND = 'Kannst du mal schauen, ob die Erinnerungen am Morgen jetzt pünktlich kommen, und ob das mit dem Ton auch funktioniert?';
const CUT_OFF = 'Schau dir die neue Startseite an, der Knopf unten ist abgeschnitten.';
const TUNE: Row[] = [
  ['task', START_DE, 'Send to task.'], ['task', START_DE, 'Schick das an die Tasks.'], ['task', START_EN.slice(0, -1), 'send it to my tasks'], ['task', SOUND, 'Sent to task.'],
  ['task', START_EN, 'Okay, and now send it to my tasks, thank you.'], ['task', 'Milch kaufen.', 'Send to task.'],
  ['send', START_EN, 'Send it.'], ['send', START_DE.replace(/\.$/, ','), 'schick das ab'], ['send', SOUND, 'So, und jetzt bitte abschicken.'], ['send', 'Regarde si la nouvelle page d\'accueil s\'affiche bien sur la tablette.', 'Envoie-le.'],
  ['call manager', START_DE, 'Call Manager.'], ['call manager', START_EN.slice(0, -1), 'call manager'], ['call thomas', SOUND, 'Cole Thomas.'], ['call thomas', START_EN, 'Ruf jetzt bitte Thomas an.'],
  ['tell thomas', START_EN, 'Send that to Thomas.'], ['tell clara', SOUND, 'Schick das an Clara.'],
  ['none', 'Mach bitte das Angebot für die Fliesen fertig und rechne die Lieferung mit ein.', 'Schick es dann an den Kunden.'], ['none', 'Mach bitte das Angebot für die Fliesen fertig und rechne die Lieferung mit ein.', 'Schick es ab.'],
  ['none', 'Finish the offer for the tiles and add the delivery.', 'Then send it.'], ['none', 'Finish the offer for the tiles and add the delivery.', 'Send it to the customer.'],
  ['none', 'Clara soll die Rechnung noch einmal prüfen, da stimmt die Summe nicht.', 'Danach ruf Thomas an.'], ['none', 'Yesterday she wrote to me about the start page.', 'She said: send it.'],
  ['none', CUT_OFF, 'Schick das noch nicht ab.'], ['none', CUT_OFF, 'Nicht senden.'], ['none', CUT_OFF, 'Schick das an'],
  ['none', 'The button in the app has the wrong label.', 'It says send to task.'], ['none', 'Der Knopf unten in der Blase soll anders heißen.', 'Send to task.'],
  ['none', 'Mach ein Foto vom Bad, bevor die Fliesen kommen.', 'Schick mir das.'], ['none', 'The picture of the bathroom is on my desk.', 'Tell Thomas to send it.'],
  ['none', 'Write down what Thomas has to do on Monday, the tiles and the kitchen.', 'Call Thomas tomorrow.'],
];
const HELD: Row[] = [
  ['task', 'Der Wasserhahn in der Gästetoilette tropft seit gestern, jemand soll den Installateur fragen, wann er Zeit hat.', 'Ab damit zu den Aufgaben.'],
  ['task', 'The newsletter still shows last year\'s prices, please have them corrected before Monday.', 'Put this in my tasks.'],
  ['task', 'Il faut commander du papier pour l\'imprimante avant vendredi.', 'Ajoute ça à mes tâches.'],
  ['task', 'Hay que cambiar la foto de portada antes del lunes.', 'Envíalo a mis tareas.'],
  ['task', 'Il cliente vuole una copia firmata del contratto entro giovedì.', 'Manda questo alle attività.'],
  ['task', 'É preciso trocar a senha do roteador do escritório.', 'Manda para as tarefas.'],
  ['task', 'De klant wil de levering een week later, regel dat even met het magazijn.', 'Stuur dit naar mijn taken.'],
  ['task', 'Trzeba zamówić nowe krzesła do biura, najlepiej szare.', 'Wyślij to do zadań.'],
  ['task', 'Müşteri faturayı iki kez almış, bunun kontrol edilmesi lazım.', 'Bunu görevlere gönder.'],
  ['task', 'Нужно заказать новые визитки и проверить адрес.', 'Отправь это в задачи.'],
  ['task', '请检查一下新网站的首页在手机上是否显示正常。', '发送到任务。'],
  ['task', '来週の会議の資料を準備してください。', 'タスクに送って。'],
  ['task', 'Order two more boxes of the grey tiles and ask when they can deliver', 'send to tasks please'],
  ['task', 'Bestell noch zwei Kartons von den grauen Fliesen und frag, wann sie liefern können', 'und das dann bitte an meine Tasks schicken'],
  ['send', 'The heating in the meeting room makes a strange noise, somebody should look at it before the weekend.', 'Alright, send it off.'],
  ['send', 'Frag doch mal nach, ob die Kaution schon zurückgezahlt wurde, und wenn nicht, warum.', 'Gut, raus damit.'],
  ['send', 'Vérifie si le train de mardi est déjà réservé pour deux personnes.', 'C\'est bon, tu peux l\'envoyer.'],
  ['send', 'Controlla se la stampante nuova funziona anche dal portatile.', 'Ok, invia.'],
  ['send', 'Sprawdź, czy hotel w Gdańsku ma wolny pokój od środy.', 'Dobra, wyślij to.'],
  ['send', 'Look for a photographer for the opening and ask for three offers.', 'That\'s it, submit.'],
  ['send', 'Such bitte einen Fotografen für die Eröffnung und hol drei Angebote ein.', 'Danke, abschicken.'],
  ['call thomas', 'Die Lieferung für die Küche ist beschädigt angekommen, zwei Türen haben Kratzer und die Platte ist gebrochen.', 'Und jetzt ruf mir den Thomas an.'],
  ['call clara', 'I noticed that the video from last week has no subtitles, and the title has a typing mistake in the second word.', 'Get Clara on the phone.'],
  ['call manager', 'J\'ai relu tout le contrat hier soir et il manque la date de fin ainsi que la signature du deuxième associé.', 'Appelle Manager.'],
  ['call builder', 'The app closes by itself whenever I turn the phone while a video is playing, this happened three times today.', 'Okay call the builder.'],
  ['call manager', 'Se me ha ocurrido que podríamos enseñar los precios en la primera página y quitar el formulario largo de abajo.', 'Llama a Manager.'],
  ['call thomas', 'Ich hab mir das Angebot jetzt nochmal durchgelesen und finde, der Preis für die Montage ist zu hoch angesetzt', 'Kohl Thomas'],
  ['tell clara', 'The colours in the second picture are too dark, and the logo should stand on the left side, not in the middle.', 'Send this to Clara, please.'],
  ['tell thomas', 'Die Farben im zweiten Bild sind zu dunkel, und das Logo soll links stehen und nicht in der Mitte.', 'Das geht an Thomas.'],
  ['tell builder', 'La página tarda mucho en cargar cuando hay muchas fotos, quizá se pueden hacer más pequeñas.', 'Mándaselo a Builder.'],
  ['none', 'Druck bitte die Rücksendung aus und pack die Schuhe ein.', 'Dann schick das Paket los.'],
  ['none', 'Fill in the form for the parking permit with my new address.', 'When it\'s done, submit it.'],
  ['none', 'Mein Bruder will nächste Woche umziehen und braucht noch den Transporter.', 'Er hat gesagt, ich soll Thomas anrufen.'],
  ['none', 'We need a better text for the button in the mail program.', 'Right now it only says send.'],
  ['none', 'Ich bin mir bei dem Text für die Einladung noch nicht sicher.', 'Bitte noch nicht abschicken.'],
  ['none', 'Rechnung und Lieferschein liegen im gemeinsamen Ordner.', 'Schick beides an die Buchhaltung.'],
  ['none', 'The tenant asked again about the key for the cellar.', 'Call him back tomorrow morning.'],
  ['none', 'Prepare the slides for the talk in Graz and shorten the part about the numbers.', 'Send me the result.'],
  ['none', 'Il manque encore la photo de l\'entrée pour l\'annonce.', 'Demande à Thomas de l\'envoyer.'],
  ['none', 'Schreib eine kurze Antwort an den Vermieter wegen der Nebenkosten.', 'Schick sie ihm dann per Mail.'],
  ['none', 'Look at the list from Friday and mark everything that is finished.', 'Three tasks are still open.'],
  ['none', 'Ich hab gestern mit dem Steuerberater gesprochen, er braucht noch die Belege vom Oktober.', 'Clara hat sie ihm schon geschickt.'],
  ['none', 'Prepara la factura para el cliente de Salzburgo con los dos descuentos.', 'Luego mándasela.'],
  ['none', 'Er stand in der Tür und hat nur gelacht.', 'Dann sagt er: ruf doch den Manager an.'],
  ['none', 'Change the opening hours on the website and on the door sign.', 'Actually no, don\'t send that.'],
  ['none', 'Die neue Taste soll größer werden, und wenn man sie drückt, soll sie', 'den Text an die Tasks schicken'],
  ['none', 'Setz bitte den Termin mit dem Notar auf Mittwoch und sag Bescheid.', 'Ruf ihn dafür kurz an.'],
  ['none', 'The parcel from Vienna is still at the post office.', 'Somebody has to call the'],
  ['none', 'Überleg dir drei Namen für das neue Produkt, kurz und leicht auszusprechen.', 'Eine Liste reicht mir.'],
  ['none', 'Write a mail to the printer about the wrong paper.', 'Send it to him today.'],
];

const model = { id: `codex:${id}`, provider: 'codex', model: id, name: id, engine: 'codex', efforts: ['low', 'medium', 'high'], caps: {}, tier: 'frontier', strengths: {}, available: true, accounts: [] } as unknown as ModelInfo;
const chats = ['Manager', 'Thomas', 'Builder', 'Clara'].map((name) => ({ kind: 'chat' as const, id: name.toLowerCase(), name, label: `chat with ${name}` }));
const rows = set === 'all' ? [...TUNE, ...HELD] : set === 'tune' ? TUNE : HELD;
const letters = (text: string): string => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
const times: number[] = [];
let right = 0, given = 0, missed = 0, other = 0, cut = 0, unasked = 0, failed = 0;

async function one([want, text, end]: Row): Promise<void> {
  const words = `${text} ${end}`, ask = { words, chats };
  if (!closes(words)) {
    if (want === 'none') right++;
    else { unasked++; console.log(`no word of an order: ${end}`); }
    return;
  }
  try {
    const out = await planAsk(login, JSON.stringify(leanBody({ system: CLOSING_SYSTEM, input: closingInput(ask), schema: CLOSING_SCHEMA, effort: effort as 'low' }, model)), 30_000, []);
    times.push(out.ms);
    const said = closingOf(leanRead(out.text).text, ask);
    const got = said ? `${said.order}${said.place ? ` ${said.place.id}` : ''}` : 'none';
    if (got === want && (!said || letters(said.words) === letters(end))) { right++; return; }
    if (got === want) cut++; else if (want === 'none') given++; else if (got === 'none') missed++; else other++;
    console.log(`want ${want.padEnd(13)} got ${got.padEnd(13)} … ${text.slice(-40)} | ${end} | cut: ${said?.words ?? ''}`);
  } catch (error) {
    if (error instanceof Error && error.message === 'HTTP 429') throw error;
    failed++; console.log('no answer');
  }
}

for (let n = 0; n < rows.length; n += side) await Promise.all(rows.slice(n, n + side).map(one));
if (given + other + cut + missed + failed + unasked) process.exitCode = 1;
times.sort((a, b) => a - b);
console.log(`${id} at ${effort}, ${set}: ${right} of ${rows.length} right; ${given} orders nobody gave, ${other} another order, ${missed} missed, ${cut} cut elsewhere, ${unasked} never asked, ${failed} without an answer; ${times[times.length >> 1]} ms in the middle, ${times[Math.floor(times.length * 0.95)]} ms p95`);
