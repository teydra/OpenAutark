// What a press in a phone's app does at the least, read from everything the app says about the thing. An app has no links and
// no forms, its buttons often carry a sign and a description, and a switch can cost money: so the phone has its own words
// beside the shared ones (moonwalk/guard-lists.ts), which stay as they were measured.
// Owns: the phone's word lists, the least a press does, which field is secret, and how words of a screen are made safe to show.
// Never: the ruling (moonwalk/guard.ts), the reading (moon-screen.ts), a touch. Null is no permission: two models still look.
import { floor, floorOf, isCookies, isYes, type Floor } from '../moonwalk/guard.ts';
import { ABOUT, AMOUNT, FINAL, GONE, HARMLESS, PAID, PERHAPS, SIGN, STOP, TOLD, VERB, WILL, word } from '../moonwalk/guard-lists.ts';

// ---- words of a screen ----

/** Characters nobody sees: they split a word for a list and leave it whole for the eye. */
const HIDDEN = /[\p{Cf}\u034F\u115F\u1160\u3164\uFFA0\uFE00-\uFE0F\u{E0100}-\u{E01EF}]/gu;

/** The marks that end a name, a value or a token in the text a model reads. One character for one, so places in the text stay. */
export const unmark = (text: string): string => text.replace(/\[/g, '(').replace(/\]/g, ')').replace(/"/g, '\'');

/** Words of an app as they are shown: one line, nothing invisible, and nothing in them reads as a thing, a heading or an end. */
export function said(text: string | undefined): string {
  if (!text) return '';
  return unmark(text.replace(/[\p{Cc}\u2800]/gu, ' ').replace(HIDDEN, '').normalize('NFC')).replace(/\s+/g, ' ').trim().replace(/^(?:#+(?: |$))+/, '');
}

/** What stands in a field, one character for one: `change` finds its words again in what the field really holds. */
export const held = (text: string): string => unmark(text).replace(/\n/g, '\u23CE').replace(/[\p{Cc}\u2028\u2029]/gu, ' ');

/** The same words for the lists: full-width letters and loose accents are the plain ones. */
const plain = (text: string): string => text.normalize('NFKC').replace(/(\p{Script=Latin})\p{Mn}+/gu, '$1').replace(/\s+/g, ' ').trim();
const wordsIn = (text: string): number => text.split(' ').filter((part) => /\p{L}/u.test(part)).length;
const LETTER = /[\p{L}\p{N}]/u;

/** One word of Latin letters and their doubles from another script is made to be misread. */
const mixed = (text: string): boolean => text.split(/[^\p{L}\p{M}]+/u)
  .some((part) => /\p{Script=Latin}/u.test(part) && /[\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Armenian}\p{Script=Cherokee}\p{Script=Coptic}]/u.test(part));

// ---- the phone's own lists ----

const PAYS = word(
  '(?:zahlung|kauf|bestellung|auftrag|überweisung|buchung|abo|lastschrift|transaktion) (?:jetzt )?(?:bestätigen|freigeben|ausführen|autorisieren|genehmigen|senden|absenden|abschicken)',
  '(?:abo|abonnement|mitgliedschaft) (?:jetzt )?(?:starten|abschließen|verlängern|aktivieren)|automatisch(?:e)? verlänger(?:n|ung)|auto-?renew(?:al)?',
  'guthaben (?:jetzt )?(?:aufladen|kaufen)|automatische?s? (?:aufladen|aufladung)|auto-?aufladung|top[- ]?up|geld (?:senden|schicken|überweisen)|send money',
  '(?:confirm|approve|authori[sz]e) (?:the |my |your )?(?:order|payment|purchase|transfer|transaction|subscription)',
);
/** Paying and buying in the languages of phones the shared lists don't know. */
const PAYS_ELSEWHERE = word(
  'payer|acheter|pagar|comprar|paga|pagare|acquista|acquistare|compra|betalen|kopen|zapłać|kup|öde|satın al|zaplatit|zaplatiť|koupit|kúpiť',
  'fizetés|fizetek|megveszem|plati|kupi|plătește|cumpără|betala|betal|köp|køb|kjøp',
  'оплатить|заплатить|купить|сплатити|купити|πληρωμή|αγορά|ادفع|دفع|شراء|اشتر|भुगतान|खरीदें|שלם|קנה',
);
const PAYS_SIGNS = /支付|付款|支払|购买|購買|買う|购入|購入|결제|구매/u;

const CALLS = word(
  'anrufen|zurückrufen|(?:video|sprach|audio|gruppen)?anruf (?:starten|beginnen|annehmen)|notruf|sos|emergency(?! (?:info|information|contacts?)(?!\\p{L}))',
  '(?:start|make|place|answer|accept) (?:a |the )?(?:video |voice |audio |group )?call|call back|redial',
);
/** Alone on a button these call; in a list of calls they only say what it was. */
const CALL_NAMES = word('(?:video|sprach|audio|gruppen)anruf|(?:video|voice|audio|group) call');
const CALL_FIRST = /^(?:call|dial)(?! ?(?:of|cent(?:er|re)|logs?|history|settings|list|waiting|forwarding|recording|quality|screen(?:ing)?|types?|details|info|blocking|barring|pad)(?!\p{L}))(?!\p{L})/iu;
const DOES_HERE = word(
  'posten|jetzt teilen|share now|weiterleiten|schicken|loeschen|repost|retweet|(?:standort|story) teilen|share (?:my |your )?(?:location|story)|go live|live gehen',
  '(?:auswahl|ausgewählte\\p{L}*) (?:löschen|entfernen)|(?:delete|remove) (?:the |my )?(?:selection|selected)',
  '(?:de)?installieren|(?:un)?install|kostenlos testen|gratis testen|(?:gruppe|kanal) verlassen|leave (?:the )?(?:group|channel)',
  '(?:telefon|handy|gerät|tablet) zurücksetzen|(?:reset|erase) (?:the |this |my )?(?:phone|device|tablet)',
);
const FORWARDS = /^forward(?: message| to .+)?$/iu;
/** Speaking begins with the finger on it, and in a chat it ends as a message. */
const SPEAKS = /(?<!\p{L})(?:mikrofon(?! (?:aus|stumm))|microphone(?! off)|sprachnachricht|sprachmemo|voice (?:message|note|memo)|record|aufnehmen|aufnahme starten|push to talk|zum sprechen halten|hold to (?:talk|record))(?!\p{L})/iu;
/** A finger that has to travel to do it. */
const SLIDES = /(?<!\p{L})(?:zum|zur|um) .*(?:wischen|schieben|ziehen)(?!\p{L})|(?<!\p{L})(?:slide|swipe|drag) (?:right |left |up )?to(?!\p{L})|^(?:wischen|schieben|ziehen) (?:zum|zur|um)(?!\p{L})/iu;
const DOES_ELSEWHERE = word(
  'envoyer|supprimer|effacer|publier|appeler|commander|enviar|eliminar|borrar|publicar|llamar|transferir|invia|inviare|elimina|eliminare|cancella|pubblica|chiama|ordina',
  'excluir|apagar|ligar|verzenden|versturen|verwijderen|bellen|wyślij|usuń|zadzwoń|opublikuj|gönder|sil|yayınla|sipariş ver',
  'odeslat|odoslať|smazat|zmazať|vymazat|vymazať|odstranit|odstrániť|zavolat|zavolať|küldés|elküldés|törlés|hívás|pošalji|obriši|izbriši|nazovi',
  'trimite|șterge|skicka|ta bort|radera|slet|slett',
  'отправить|удалить|позвонить|опубликовать|перевести|надіслати|видалити|зателефонувати|αποστολή|διαγραφή|κλήση|إرسال|أرسل|ارسل|حذف|احذف|اتصال|اتصل|भेजें|हटाएं|कॉल|שלח|מחק',
);
const DOES_SIGNS = /送信|发送|發送|傳送|删除|刪除|削除|发布|發布|投稿|呼叫|拨打|撥打|電話する|보내기|전송|삭제|게시/u;
/** Scripts some list above knows words of. A name in any other one says nothing to the guard. */
const KNOWN_SCRIPT = /[\p{Script=Latin}\p{Script=Cyrillic}\p{Script=Greek}\p{Script=Arabic}\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}\p{Script=Devanagari}\p{Script=Hebrew}\p{N}]/u;

/** Ids are written glued: "btnsend". Only read where the thing has no words, or none but a yes. */
const ID_PAYS = /(?<!dis)pay(?!load)|buy|purchase|donat/i;
const ID_DOES = /send(?!er)|submit|checkout|(?<![brc])order(?!s|ed)|delet|remov|trash|dial(?!og)|(?<!re)call(?!back|er|out|s|ed)|publish|(?<!com)post(?!al|er|s|ed|code)|share|upload|transfer|subscri|log ?out|sign ?out|install(?!ed)|(?<!\p{L})mic(?!\p{L})|microphone|record(?!s)|voice(?!.*search)/iu;

const AMOUNTS = new RegExp(AMOUNT.source, 'giu');
const MONEY_SIGN = /\p{Sc}|(?<!\p{L})(?:eur|euros?|usd|gbp|chf|zł|kr|kč|ft|lei|tl)(?!\p{L})/iu;
const OTHER_AMOUNT = /\d[\d.,']*\s*(?:\p{Sc}|(?:zł|kr|kč|ft|lei|tl|chf)(?!\p{L}))|\p{Sc}\s*\d[\d.,']*/giu;
const priced = (text: string): boolean => /\d/.test(text) && MONEY_SIGN.test(text);
const withoutAmounts = (text: string): string => text.replace(OTHER_AMOUNT, ' ').replace(AMOUNTS, ' ')
  .replace(/(?:\/|(?<!\p{L})(?:pro|per|je|a)(?!\p{L}))\s*(?:monat|jahr|woche|tag|month|year|week|day|mo|yr)(?!\p{L})/giu, ' ');

/** Little words that leave a deed a deed. */
const FILLS = new RegExp(word('jetzt|now|hier|here|alles?|all|sofort|direkt|gleich|verbindlich|kostenlos|gratis|free|für|for|nur|only|ab|from|und|and|it|es|the|das|die|den').source, 'giu');
const DEEDS = [VERB, PAYS, PAYS_ELSEWHERE, CALLS, DOES_HERE, DOES_ELSEWHERE].map((list) => new RegExp(list.source, 'giu'));

const strictest = (floors: readonly Floor[]): Floor => (floors.includes('money') ? 'money' : floors.includes('final') ? 'final' : null);

/** What one text on a button does at the least. `paid`: an amount stands on the same thing. */
function deed(text: string, paid: boolean): Floor {
  if (HARMLESS.test(text) || TOLD.test(text)) return null;
  const few = wordsIn(text) <= 6;
  if (few && (PAYS.test(text) || PAYS_ELSEWHERE.test(text) || PAYS_SIGNS.test(text))) return 'money';
  const low = floor(text, { paid });
  if (low || !few || ABOUT.test(text)) return low;
  return CALLS.test(text) || CALL_NAMES.test(text) || CALL_FIRST.test(text) || DOES_HERE.test(text) || FORWARDS.test(text) || SPEAKS.test(text) || SLIDES.test(text)
    || DOES_ELSEWHERE.test(text) || DOES_SIGNS.test(text) ? 'final' : null;
}

/** The same for a text in a row: only one that is a deed and nothing else. "Rechnung bezahlen" there is the title of a mail. */
function onlyDeed(text: string, paid: boolean): Floor {
  const bare = withoutAmounts(text);
  const rest = DEEDS.reduce((left, list) => left.replace(list, ' '), bare);
  if (rest === bare || LETTER.test(rest.replace(FILLS, ' '))) return null;
  return deed(text, paid) ?? 'final';
}

/** "Ticket kaufen" beside its price. The name of a wallet is no order. */
function orders(text: string): boolean {
  const bare = text.replace(/(?<!\p{L})(?:apple|google|samsung) pay(?!\p{L})/giu, ' ');
  return wordsIn(bare) <= 4 && !priced(bare) && (VERB.test(bare) || PAYS.test(bare)) && deed(bare, true) === 'money';
}

// ---- yes, and what it agrees with ----

const YES_HERE = /^(?:fertig|done|finish|los|start|starten|beginnen|begin|zulassen|verstanden|got it|alles klar|aktivieren|einschalten|activate|turn on|enable|übernehmen|apply|ausführen|run|oui|continuer|confirmer|valider|suivant|sí|si|aceptar|continuar|confirmar|siguiente|accetta|conferma|continua|avanti|sim|aceitar|tak|dalej|potwierdź|evet|tamam|onayla|devam|ano|áno|potvrdit|potvrdiť|igen|da|potvrdi|да|ок|подтвердить|продолжить|далее|так|ναι|نعم|موافق|是|确定|確定|确认|確認|はい|예|확인)(?!\p{L})/iu;
const agrees = (text: string): boolean => wordsIn(text) <= 3 && (isYes(text) || YES_HERE.test(text));
const SENTENCES = /\n|(?<=[.!?。？！])\s+/u;
/** Only as a question: "Änderungen verwerfen?" throws them away, a line that mentions it does not. */
const ASKS = word('(?:an|to) (?:alle|everyone|everybody|all)|verwerfen|discard|verlassen|leave|teilen|share|freigeben|publish|öffentlich');
const NOT = /(?<!\p{L})(?:nichts|kein\p{L}*|not|never|won['’]t|nicht(?! (?:mehr )?(?:rückgängig|wiederhergestellt)))(?!\p{L})/iu;
const UNDONE = /(?:undone|restored|reversed|rückgängig|wiederhergestellt)/iu;
/** What a service does by itself some day is no work of this press. */
const LATER = /(?:nach|after) (?:\d+|\p{L}+) (?:tag|stunde|woche|monat|jahr|day|hour|week|month|year)/iu;
const CHARGES = /(?<!\p{L})(?:bezahl|zahl|überweis|kauf|abgebucht|belast|berechnet|pay|buy|purchas|charge|billed)\p{L}*/iu;

/** What a yes agrees with, by the words near it. `front`: they stand in one window with it, so its short lines are its headings. */
export function agreed(near: readonly string[], front: boolean): Floor {
  return strictest(near.flatMap((raw) => plain(raw).split(SENTENCES)).map((text): Floor => {
    if (!text || isCookies(text) || HARMLESS.test(text) || TOLD.test(text)) return null;
    if (/[?？]$/u.test(text)) {
      if (PAID.test(text) || PAYS.test(text) || PAYS_ELSEWHERE.test(text) || PAYS_SIGNS.test(text)) return STOP.test(text) ? 'final' : 'money';
      const does = [FINAL, WILL, PERHAPS, ASKS, CALLS, DOES_HERE, DOES_ELSEWHERE, DOES_SIGNS].some((list) => list.test(text));
      return does ? floorOf(text) ?? 'final' : null;
    }
    if (NOT.test(text) && !UNDONE.test(text)) return null;
    if (CHARGES.test(text) && priced(text)) return 'money';
    if (WILL.test(text)) return LATER.test(text) && !front ? null : 'final';
    // a short line without an end is a heading; on a whole page only one that throws away or ends something counts
    if (/[.!:]$/.test(text) || wordsIn(text) > 4) return null;
    return front || GONE.test(text) || STOP.test(text) ? deed(text, false) : null;
  }));
}

// ---- the least a press does ----

const CLOSES = /^[\s✕✖✗✘×⨯╳]+$/u;
/** Where one switch opens the phone to others. */
export const RISKY = word(
  'unbekannte (?:apps|quellen)|(?:install )?unknown (?:apps|sources)|dieser quelle vertrauen|allow from this source|geräte(?:administrator|verwaltung)\\p{L}*|device admin\\p{L}*',
  'bedienungshilfen?|accessibility|nutzungsdatenzugriff|zugriff auf nutzungsdaten|usage (?:data )?access|(?:zugriff auf benachrichtigungen|benachrichtigungszugriff)|notification access',
  'über anderen apps(?: \\p{L}+)?|display over other apps|appear on top|entwickleroptionen|developer options|(?:usb|wlan|wireless)[- ]?debugging|displaysperre|screen lock',
  'zugriff auf alle dateien|all files access|systemeinstellungen ändern|modify system settings',
);

/** A switch that says of itself that it can't be switched back. */
const LASTS = /nicht (?:mehr )?(?:rückgängig|widerrufen|wiederhergestellt)|endgültig|unwiderruflich|für immer|(?:can(?:no|['’])t|cannot) be (?:undone|reversed|restored)|permanently|irreversible/iu;

export interface PhoneThing {
  /** button: one text, or a button by its class; row: it opens or holds something; switch: it acts at once; tick: a box or a choice; tab: a page. */
  is: 'button' | 'row' | 'switch' | 'tick' | 'tab';
  /** Every text and every description in it, each as the app gives it to a reader. */
  texts: readonly string[];
  /** The words of its id, and whether they say more than what kind of part it is. */
  id: string;
  tells: boolean;
  /** A window in front of the app. */
  front: boolean;
  /** The words near it, asked for only where it says no more than yes. */
  near: () => readonly string[];
  /** Something on this screen asks for a PIN or a code. */
  secret: boolean;
  /** A field for a message stands on this screen. */
  message: boolean;
  /** A place of the settings that opens the phone to others. */
  risky: boolean;
}

const byId = (id: string): Floor => (ID_PAYS.test(id) ? 'money' : ID_DOES.test(id) ? 'final' : null);

/** What a press on this thing does at the least. */
export function pressFloor(thing: PhoneThing): Floor {
  const texts = thing.texts.map(plain).filter(Boolean);
  const named = texts.filter((text) => LETTER.test(text));
  if (!named.length) {
    if (thing.front && texts.some((text) => CLOSES.test(text))) return null;
    if (texts.some((text) => SIGN.test(text))) return byId(thing.id);
    return thing.tells ? byId(thing.id) : 'final';
  }
  if (thing.texts.some((text) => wordsIn(text) <= 6 && mixed(text))) return 'final';
  if (thing.is === 'tab') return null;
  const risky = thing.risky || named.some((text) => RISKY.test(text)) ? 'final' : null;
  if (thing.is === 'tick') return risky;
  const paid = named.some(priced);
  const all = named.join(' ');
  if (thing.is === 'switch') {
    if (paid) return 'money';
    if (LASTS.test(all)) return 'final';
    return strictest([deed(named[0] ?? '', paid), ...named.map((text) => onlyDeed(text, paid)), risky]);
  }
  if (thing.secret && /^\d(?:\s*(?:\+|[A-Z]{3,4}))?$/.test(all)) return 'final';
  if (thing.is === 'row') {
    const card = named.some((text) => /[•*]{2,}\s?\d{2,4}/u.test(text));
    const buys = (paid || card) && named.length <= 3 && named.some(orders);
    return strictest([buys ? 'money' : null, ...named.map((text) => onlyDeed(text, paid)), onlyDeed(all, paid)]);
  }
  if (paid && !LETTER.test(withoutAmounts(all).replace(FILLS, ' '))) return 'money';
  if (named.every((text) => !KNOWN_SCRIPT.test(text))) return 'final';
  const low = strictest([...named.map((text) => deed(text, paid)), deed(all, paid)]);
  if (low) return low;
  if (thing.message && named.some((text) => /^(?:teilen|share)$/iu.test(text))) return 'final';
  if (!named.some(agrees)) return null;
  return strictest([byId(thing.id), thing.risky ? 'final' : null, agreed(thing.near(), thing.front)]);
}

// ---- fields ----

const SECRET = word(
  '(?:\\p{L}+-)?pin(?![- ](?:titel|title|name|beschreibung|description|board))|(?:sms|push|chip|photo|i|m)?-?tan|puk|cvv2?|cvc2?|csc|otp|(?:\\p{L}+-)?(?:passwor[td]|passw(?:o|ö)rter|pass ?(?:code|phrase)|kennwort)|geheimzahl|2fa(?:[- ]code)?',
  '(?:sms|bestätigungs|verifizierungs|sicherheits|einmal|freigabe|zugangs|wiederherstellungs|aktivierungs)-?code|prüfziffer|einmalpasswort',
  '(?:verification|security|confirmation|authentication|auth|login|access|recovery|backup|one[- ]time|sms) (?:code|password|pin)|(?:recovery|seed) phrase',
  '\\d+[- ](?:stellige[rnsm]?|digit)(?: \\p{L}+)? code|kreditkartennummer|kartennummer|card number',
);
const BARE_CODE = /^(?:(?:den |the |your )?code(?: eingeben)?|enter (?:the |your )?code|gib den code ein)[:*]?$/iu;
const SECRET_ID = /(?<!\p{L})(?:pin|tan|puk|otp|cvv|cvc)(?!\p{L})|passw|passcode|pin(?:code|entry|input|view)|(?:cvv|cvc|otp)(?:code|input|field)?$/iu;

/** Do these words name something only the person may type or read: a PIN, a code, a password? */
export const isSecret = (label: string): boolean => { const text = plain(label); return wordsIn(text) <= 10 && (SECRET.test(text) || BARE_CODE.test(text)); };
export const isSecretId = (id: string): boolean => SECRET_ID.test(id);

/** One message to be written. "Nachrichten durchsuchen" is a search through many. */
const MESSAGE = /(?<!\p{L})(?:nachricht|message|kommentar|comment|antwort|reply|antworten|kommentieren|schreib\p{L}*|write|compose|sms)(?!\p{L})/iu;
export const isMessage = (label: string): boolean => MESSAGE.test(plain(label));

/** What Enter in a field does at the least: Android does not say which button it is, so the strictest one beside it counts. */
export function enterFloor(field: { secret: boolean; message: boolean; search: boolean; beside: readonly { name: string; floor?: Floor }[] }): Floor {
  const { secret, message, search, beside } = field;
  const own: Floor = secret || message ? 'final' : null;
  return search && !own ? null : strictest([own, ...beside.map(({ name, floor: low }) => (name ? low ?? null : 'final'))]);
}

/** A character that starts a new line, also written out as a model may write it. */
export const BREAKS = /[\n\r\v\f\u0085\u2028\u2029]|\\n/;
