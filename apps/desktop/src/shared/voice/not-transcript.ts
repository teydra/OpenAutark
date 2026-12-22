// Task 2.1.84 (21.12.2026): a model asked to write down a recording's words sometimes answers about the recording instead –
// "Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV, MP3, M4A, WebM oder OGG hoch." became the text of
// two voice messages (41 s and 2:09 – not their length: Codex left the sound out because the blob's path has no extension,
// engines/codex/audio-path.ts, and the model put its note into words). Such an answer is never a person's words.
// It goes by the answer's shape – short, and every sentence about the recording not being there, readable or hearable
// (the file word and a "could not" together), or an apology, offer or request around that – and sorts it in two:
//   'model': only a model says it – Codex's own note, or such sentences together with what a person does not dictate
//     (a list of audio formats, "as a text-based model", "the file you'd like me to transcribe", "die ich transkribieren
//     soll"). The hearing way fails (spokenText), another account is asked once (listenWords), then
//     the chain's next way (transcribe.ts); nothing of it is stored (hear-file.ts).
//   'doubt': a person may say it too ("Ich kann den Anhang nicht öffnen. Bitte schick ihn mir nochmal."). It is never
//     dropped on that guess alone: the chain's next way hears it again and its words win; when none does, these words are
//     the text. A hearing again beside a fast transcript (retake.ts) keeps the fast one unless both say the same.
// The phrasings cover German, English, French, Spanish, Italian, Portuguese and Dutch.
// Owns: telling a hearing model's answer from a transcript, and the error it fails with; shared, because the person's phone
// checks its own hearing's answer the same way (2.1.114, ui/lib/dictation-direct.ts). Never: changes a text.

import { WorkforceError } from '../errors.ts';
import { spansFromInline } from './marks.ts';

/** What a hearing model answers when nobody speaks. */
export const NO_SPEECH = '[no speech]';
/** The error message of an answer that is no usable text (user-safe). */
export const NO_TEXT = 'The transcription returned no usable text.';
const MAX_TEXT = 100_000;

/** The error message a hearing that answered about the recording fails with (user-safe). */
export const NOT_A_TRANSCRIPT = 'The model answered about the recording instead of writing down its words.';

/** The longest answer still checked: a real transcript is rarely this short and made of such sentences only. */
const MAX_WORDS = 80;
const MAX_SENTENCES = 5;

/** What Codex writes in place of a recording it could not attach (engines/codex/audio-path.ts) – a model may echo it. */
const ENGINE_NOTE = /audio content omitted because|unsupported audio format|cannot attach audio at|could not read the local audio|exceeded the supported size limit/i;

// The recording, the file, its attachment.
const RECORDING = String.raw`audio|datei|aufnahme|sprachnachricht|sprachmemo|tonspur|anhang|anhäng|angehängt|recording|voice (message|note|memo)|\bfiles?\b|attach|fichier|enregistrement|pièce jointe|archivo|grabaci[oó]n|adjunt|registrazion|allegat|arquivo|grava[cç][aã]o|anexo|bestand|opname|bijlage`;
const RECORDED = new RegExp(RECORDING, 'i');
// … or its transcript.
const MEDIUM = new RegExp(`${RECORDING}|transcri|transkri|trascri`, 'i');

// Could not, cannot, not supported, none there – per language.
const FAILS = new RegExp([
  String.raw`\b(konnte|kann|könnte|können)\S*( \S+){0,5} nicht\b|nicht (möglich|unterstützt|verfügbar|lesbar|abspielbar)`, // "konnte ich die Sprachnachricht nicht abspielen"
  String.raw`nicht (\S+ )?(geladen|angehängt|abgespielt|verarbeitet|gelesen|geöffnet|empfangen|erhalten|übermittelt|gefunden|enthalten|vorhanden|hochgeladen|angekommen|zugänglich|beigefügt)`,
  String.raw`\bkeine?n? (\S+ )?(audio|datei|aufnahme|anhang|ton|sprachnachricht|zugriff|zugang)|\bfehlt|\bleer\b|beschädigt`,
  String.raw`could ?n[o'’]t|ca ?n[o'’]t|cannot|unable|not able|failed|was ?n[o'’]t|is ?n[o'’]t|were ?n[o'’]t|did ?n[o'’]t|do ?n[o'’]t (see|have|find)|no access|(did ?n[o'’]t|not) come through|not possible`,
  String.raw`\bno (audio|file|recording|attachment|sound|voice)|not (supported|attached|provided|included|received|found|available|accessible|loaded|playable)|nothing (was )?(attached|provided|uploaded|received|sent)|unsupported|omitted|missing|empty|corrupt`,
  String.raw`n'a pas (pu|été)|ne (peux|peut|parviens) pas|impossible|pas (pu|de fichier|d'audio|d’audio)|aucun|non (pris en charge|supporté)`,
  String.raw`no (se )?(pudo|pude|puedo|puede|consigo|logr\S*|fue posible|ha (sido|podido)|he (podido|recibido)|hay|es compatible)|ningún|no compatible`,
  String.raw`non (è stato possibile|posso|riesco|supportat|c'è|c’è)|impossibile|nessun`,
  String.raw`não (foi possível|consegu\S*|consigo|posso|pude|há|recebi|é suportado)|nenhum`,
  String.raw`kon ?niet|kan ?niet|niet (ondersteund|geladen|bijgevoegd|ontvangen|gevonden)|\bgeen (audio|bestand|opname)`,
].join('|'), 'i');

// Upload it, send it again, provide it.
const UPLOAD = /upload|hochlad|lade\S* .*\bhoch\b|(erneut|nochmal|noch einmal) (send|schick)|(send|schick)\S* .*(erneut|nochmal|noch einmal)|send (it|the \S+) again|resend|re-?send|provide|share|télévers|renvoy|envoyer à nouveau|\bsub(e|ir)\S*|vuelve a enviar|envi\S* de nuevo|\bcaric(a|are)\S*|invia\S* di nuovo|envi\S* novamente|reenvi|opnieuw (sturen|versturen|uploaden)/i;

const FORMAT = /\b(wav|mp3|m4a|webm|ogg|flac|aac|opus)\b/gi;

// What only a model says of itself – what it is ("as a text-based model"; "the language model could not …" is said by
// people too, so only the first person) – and the recording it was to write down ("the file you'd like me to transcribe").
const MODEL = new RegExp([
  String.raw`\bas an ai\b|\bas an? (text-based |large )?(language |text |ai )?(model|assistant)\b|\bi(['’]m| am) (just |only )?(an? )?(text-based|(text-based |large )?(language |text |ai )?(model|assistant))\b|\bi (do ?n[o'’]t|do not|cannot|can[o'’]?t) have the (ability|capability)`,
  String.raw`\bich bin (nur |lediglich )?(ein|eine) (reines |textbasiertes )?(text|sprach|ki-)?(modell|assistent)|\bich bin (nur |lediglich )?(ein|eine) ki\b|\bals (ein |eine )?(textbasiertes |reines )?(text|sprach|ki-)(modell|assistent)\b|\bals (eine )?ki,? (kann|habe|bin) ich`,
  String.raw`en tant qu['’](ia|intelligence artificielle|assistant|modèle)|\bje suis (un |une )?(simple )?(modèle|ia\b|assistant)|\bcomo (una |uma )?(ia|inteligencia artificial|inteligência artificial),? (no|não)\b|\b(soy|sou) (un |una |um |uma )?(modelo|ia\b|asistente|assistente)|\bcome (un['’])?(ia|intelligenza artificiale),? non\b|\bsono (un |una |un['’])?(modello|ia\b|assistente virtuale)|\bals (een )?ai\b|\bik ben (een |maar een |slechts een )?(taalmodel|tekstmodel|ai\b)`,
  String.raw`(you['’]?d|you would|you want) (like )?me to transcribe|for me to transcribe|\b(die|das|den|welche|welches) ich (dir |ihnen )?transkribieren (soll|kann|könnte|darf)|que (vous souhaitez|tu souhaites|vous voulez|tu veux) que je transcrive|que (quieres|quiere|deseas|desea) que (lo |la )?transcriba|che (vuoi|desideri|vorresti) che (lo |la )?trascriva|que (você )?(quer|deseja|gostaria) que (eu )?(o |a )?transcrev|dat ik (moet|kan) transcriberen`,
].join('|'), 'i');

// That it will write the words down – a model's offer only beside a request for the file or an "as soon as" ("Please
// share the recording and I'll transcribe it"); alone, a person says it too ("I'll transcribe it tomorrow").
const OFFER = new RegExp([
  String.raw`\bi(['’]ll| will| can| could| would)( then| gladly| happily| be happy to)? transcribe|transcribe it for you`,
  String.raw`transkribiere ich|\bich transkribiere\b|\bich (werde|würde|kann|könnte) (sie|es|ihn|die \S+|das \S+|den \S+) (gerne |dann |gern )?transkribieren|gerne? transkribier|für dich transkribier`,
  String.raw`\bje (le |la |l['’])?transcrirai|\bje (vais|pourrai|peux|pourrais) (le |la |l['’])?transcrire|transcribiré|para que (lo |la )?transcriba|trascriverò|transcreverei|\bik (zal|kan) (het|deze|die|dit) (graag )?transcriberen|transcribeer ik`,
].join('|'), 'i');
const WHEN_SENT = /\b(once|as soon as|sobald|dès que|une fois que|en cuanto|non appena|assim que|zodra)\b/i;

// What an assistant says around such a sentence – an apology, an offer, a request to send it – and a dictation rarely does.
const FILLER = /^(sorry|i'?m sorry|i am sorry|apologies|unfortunately|sure\b|of course|certainly|leider|entschuldigung|es tut mir leid|tut mir leid|gerne?\b|klar\b|natürlich|kannst du|könntest du|können sie|könnten sie|(could|can|would) you|try again|let me know|feel free|i('d| would) be (happy|glad)|i('ll| will) (then |gladly |happily )?(transcribe|write)|once (you|it)|as soon as|sobald (du|sie|die|ich)|désolé|malheureusement|bien sûr|lo siento|lamentablemente|claro|mi dispiace|purtroppo|certo|desculpe|infelizmente|helaas|natuurlijk)/i;

/** The sentences of an answer (marks ⟦…⟧ as their plain text), or none when it is too long to be only that. */
function sentencesOf(answer: string): string[] {
  let text = answer;
  try { text = spansFromInline(answer).text; } catch { /* plain already */ }
  text = text.trim();
  if (!text || text.split(/\s+/).length > MAX_WORDS) return [];
  const sentences = text.split(/(?<=[.!?…])\s+|\s*[\n;]+\s*/).map((part) => part.replace(/\s+/g, ' ').trim()).filter((part) => /\p{L}/u.test(part));
  return sentences.length > MAX_SENTENCES ? [] : sentences;
}

/** What kind of answer about the recording it is: 'model' (only a model says it), 'doubt' (a person may say it too), undefined (words). */
export type AnswerKind = 'model' | 'doubt';

/**
 * Whether a hearing model's answer is a word about the recording rather than a transcript, and how sure that is: every
 * sentence speaks about the file not being there (or apologises, offers or asks around that) – and 'model' when Codex's
 * note or something only a model says stands among them.
 */
export function answerKind(answer: string): AnswerKind | undefined {
  const sentences = sentencesOf(answer);
  let engine = false, about = false, anchor = false, asks = false;
  for (const sentence of sentences) {
    const note = ENGINE_NOTE.test(sentence);
    const failed = MEDIUM.test(sentence) && FAILS.test(sentence);
    const upload = UPLOAD.test(sentence);
    const own = MODEL.test(sentence) || (sentence.match(FORMAT) ?? []).length >= 3 // "als WAV, MP3, M4A, WebM oder OGG"
      || (OFFER.test(sentence) && (upload || WHEN_SENT.test(sentence)));
    if (!note && !failed && !upload && !own && !FILLER.test(sentence)) return undefined;
    engine ||= note; about ||= failed; anchor ||= own;
    asks ||= upload && RECORDED.test(sentence); // "lade die Audiodatei hoch" – a request alone is said by people too
  }
  if (engine || (anchor && (about || asks))) return 'model';
  return about ? 'doubt' : undefined;
}

/** True when only a model gives this answer (answerKind 'model'): it is no transcript. */
export const notTranscript = (answer: string): boolean => answerKind(answer) === 'model';

const wordsOf = (text: string): Set<string> => new Set(text.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? []);

/** Two hearings of one recording say the same: at least half of the words of the longer are in both. */
export function saysTheSame(a: string, b: string): boolean {
  const one = wordsOf(a), other = wordsOf(b);
  const most = Math.max(one.size, other.size);
  if (!most) return false;
  let shared = 0;
  for (const word of one) if (other.has(word)) shared++;
  return shared / most >= 0.5;
}

/**
 * The failure of a hearing whose answer was not a transcript: the next way or account is asked; it is not retried later as
 * it stands. `heard`: a 'doubt' answer – the words to keep when no other way hears the recording (never logged: the
 * property is not enumerable, so it stays out of the error's JSON and of log fields).
 */
export function notTranscriptError(heard?: string): WorkforceError {
  const error = new WorkforceError('unavailable', NOT_A_TRANSCRIPT, { details: { notTranscript: true } });
  if (heard) Object.defineProperty(error, 'heard', { value: heard, enumerable: false });
  return error;
}

/** `error` is notTranscriptError's. */
export const isNotTranscript = (error: unknown): boolean => error instanceof WorkforceError && error.details?.notTranscript === true;

/** The words of a 'doubt' answer an error carries (notTranscriptError), or undefined. */
export const doubtedWords = (error: unknown): string | undefined => {
  if (!isNotTranscript(error)) return undefined;
  const heard = (error as { heard?: unknown }).heard;
  return typeof heard === 'string' && heard ? heard : undefined;
};

/**
 * A hearing model's answer as the transcript: '' for no speech, an error for an unusable one – 2.1.84: also for an answer
 * about the recording instead of its words (answerKind). Beside `fast` (what a speech-to-text way heard)
 * such an answer is the text only when both say the same. Without it, one only a model gives fails outright; one a person
 * may say too fails carrying its words (doubtedWords), so that another way hears the recording again – and when none
 * does, they are the text (transcribe.ts).
 */
export function spokenText(answer: string, fast?: string): string {
  const text = answer.trim().replace(/^["“„']+|["”']+$/g, '').trim();
  if (!text || text.toLowerCase() === NO_SPEECH) return '';
  if (text.length > MAX_TEXT || text.includes('\0')) throw new WorkforceError('unavailable', NO_TEXT);
  const kind = answerKind(text);
  if (!kind) return text;
  if (fast?.trim()) { if (saysTheSame(text, fast)) return text; throw notTranscriptError(); }
  throw notTranscriptError(kind === 'doubt' ? text : undefined);
}
