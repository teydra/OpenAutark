// Task 2.1.84 (21.12.2026): a model asked to write down a recording's words sometimes answers about the recording instead –
// "Die Audiodatei konnte nicht angehängt werden. Bitte lade sie als WAV, MP3, M4A, WebM oder OGG hoch." became the text of
// a voice message (Codex had left the sound out, engines/codex/audio-path.ts). Such an answer is never a person's words: the
// hearing way that gave it fails (listen-transcribe.ts spokenText), another account is asked once (listenWords), then the
// chain's next way (transcribe.ts); a hearing again keeps the fast transcript (retake.ts); when nothing hears, the message
// shows that its transcript is missing (media/dictation.ts markUnheard) with the recording kept, and no such text is stored.
// An engine's or provider's refusal and error status already end a turn as an error (acp/updates.ts, codex/turn.ts); this
// catches what comes back as plain text. It goes by the answer's shape: short, and every sentence either speaks about the
// recording not being there, readable or hearable (the file word and a "could not" together, a list of audio formats,
// Codex's own note), or is an assistant's apology, offer or request around that ("Sorry", "Let me know …", "Could you
// upload it again?") – a dictation that mentions a file or an upload among other words stays a transcript, and one whose
// fast transcript says the same (`fast`: what a speech-to-text way heard) was the person's own. The phrasings cover German,
// English, French, Spanish, Italian, Portuguese and Dutch.
// Owns: telling a hearing model's answer from a transcript, and the error it fails with. Never: changes a text.

import { WorkforceError } from '../../shared/errors.ts';
import { spansFromInline } from '../../shared/voice/marks.ts';

/** The error message a hearing that answered about the recording fails with (user-safe). */
export const NOT_A_TRANSCRIPT = 'The model answered about the recording instead of writing down its words.';

/** The longest answer still checked: a real transcript is rarely this short and made of such sentences only. */
const MAX_WORDS = 80;
const MAX_SENTENCES = 5;

/** What Codex writes in place of a recording it could not attach (engines/codex/audio-path.ts) – a model may echo it. */
const ENGINE_NOTE = /audio content omitted because|unsupported audio format|cannot attach audio at|could not read the local audio/i;

// The recording, the file, its attachment – and asking to transcribe it.
const MEDIUM = /audio|datei|aufnahme|sprachnachricht|sprachmemo|tonspur|anhang|anhäng|angehängt|recording|voice (message|note|memo)|\bfiles?\b|attach|fichier|enregistrement|pièce jointe|archivo|grabaci[oó]n|adjunt|registrazion|allegat|arquivo|grava[cç][aã]o|anexo|bestand|opname|bijlage|transcri|transkri|trascri/i;

// Could not, cannot, not supported, none there – per language.
const FAILS = new RegExp([
  String.raw`\b(konnte|kann|könnte|können)\S*( \S+){0,5} nicht\b|nicht (möglich|unterstützt|verfügbar|lesbar|abspielbar)`, // "konnte ich die Sprachnachricht nicht abspielen"
  String.raw`nicht (\S+ )?(geladen|angehängt|abgespielt|verarbeitet|gelesen|geöffnet|empfangen|erhalten|übermittelt|gefunden|enthalten|vorhanden|hochgeladen|angekommen|zugänglich|beigefügt)`,
  String.raw`\bkeine?n? (\S+ )?(audio|datei|aufnahme|anhang|ton|sprachnachricht)|\bfehlt|\bleer\b|beschädigt`,
  String.raw`could ?n[o'’]t|ca ?n[o'’]t|cannot|unable|not able|failed|was ?n[o'’]t|is ?n[o'’]t|were ?n[o'’]t|did ?n[o'’]t|do ?n[o'’]t (see|have|find)`,
  String.raw`\bno (audio|file|recording|attachment|sound|voice)|not (supported|attached|provided|included|received|found|available|accessible|loaded|playable)|unsupported|omitted|missing|empty|corrupt`,
  String.raw`n'a pas (pu|été)|ne (peux|peut|parviens) pas|impossible|pas (pu|de fichier|d'audio|d’audio)|aucun|non (pris en charge|supporté)`,
  String.raw`no (se )?(pudo|pude|puedo|puede|consigo|logr\S*|fue posible|ha (sido|podido)|he (podido|recibido)|hay|es compatible)|ningún|no compatible`,
  String.raw`non (è stato possibile|posso|riesco|supportat|c'è|c’è)|impossibile|nessun`,
  String.raw`não (foi possível|consegu\S*|consigo|posso|pude|há|recebi|é suportado)|nenhum`,
  String.raw`kon ?niet|kan ?niet|niet (ondersteund|geladen|bijgevoegd|ontvangen|gevonden)|\bgeen (audio|bestand|opname)`,
].join('|'), 'i');

// Upload it, send it again, provide it.
const UPLOAD = /upload|hochlad|lade\S* .*\bhoch\b|(erneut|nochmal|noch einmal) (send|schick)|(send|schick)\S* .*(erneut|nochmal|noch einmal)|send (it|the \S+) again|resend|re-?send|provide|share|télévers|renvoy|envoyer à nouveau|\bsub(e|ir)\S*|vuelve a enviar|envi\S* de nuevo|\bcaric(a|are)\S*|invia\S* di nuovo|envi\S* novamente|reenvi|opnieuw (sturen|versturen|uploaden)/i;

const FORMAT = /\b(wav|mp3|m4a|webm|ogg|flac|aac|opus)\b/gi;

// What an assistant says around such a sentence – an apology, an offer, a request to send it – and a dictation rarely does.
const FILLER = /^(sorry|i'?m sorry|i am sorry|apologies|unfortunately|leider|entschuldigung|es tut mir leid|tut mir leid|gerne (transkribiere|schreibe|helfe)|let me know|feel free|i('d| would) be (happy|glad)|i('ll| will) (then |gladly |happily )?(transcribe|write)|once (you|it)|as soon as|sobald (du|sie|die|ich)|désolé|malheureusement|lo siento|lamentablemente|mi dispiace|purtroppo|desculpe|infelizmente|helaas)/i;

/** One sentence that speaks about the recording not being there, readable or hearable. */
function aboutTheFile(sentence: string): boolean {
  if (ENGINE_NOTE.test(sentence)) return true;
  if ((sentence.match(FORMAT) ?? []).length >= 3) return true; // "als WAV, MP3, M4A, WebM oder OGG"
  return MEDIUM.test(sentence) && FAILS.test(sentence); // a request to upload alone is no anchor: "lade die Datei bitte hoch" is said too
}

/** The sentences of an answer (marks ⟦…⟧ as their plain text), or none when it is too long to be only that. */
function sentencesOf(answer: string): string[] {
  let text = answer;
  try { text = spansFromInline(answer).text; } catch { /* plain already */ }
  text = text.trim();
  if (!text || text.split(/\s+/).length > MAX_WORDS) return [];
  const sentences = text.split(/(?<=[.!?…])\s+|\s*[\n;]+\s*/).map((part) => part.replace(/\s+/g, ' ').trim()).filter((part) => /\p{L}/u.test(part));
  return sentences.length > MAX_SENTENCES ? [] : sentences;
}

/**
 * True when a hearing model's answer is not a transcript but a word about the recording ("The audio file could not be
 * attached …", "Ich kann keine Audiodateien abspielen.", "No audio was provided."): at least one sentence about the file,
 * the others an apology, an offer or a request to send it again.
 */
export function notTranscript(answer: string): boolean {
  const sentences = sentencesOf(answer);
  let about = false;
  for (const sentence of sentences) {
    if (aboutTheFile(sentence)) { about = true; continue; }
    if (!FILLER.test(sentence) && !UPLOAD.test(sentence)) return false;
  }
  return about;
}

/** The failure of a hearing whose answer was not a transcript: the next way or account is asked; it is not retried later as it stands. */
export const notTranscriptError = (): WorkforceError => new WorkforceError('unavailable', NOT_A_TRANSCRIPT, { details: { notTranscript: true } });

/** `error` is notTranscriptError's. */
export const isNotTranscript = (error: unknown): boolean => error instanceof WorkforceError && error.details?.notTranscript === true;
