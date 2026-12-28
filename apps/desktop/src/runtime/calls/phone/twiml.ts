// The fixed TwiML answers of a phone call: the AI disclosure before any media streams, and one fixed unavailable sentence
// whatever the reason. Nothing a caller sent goes into these texts; the stream URL comes from settings and is XML-escaped.
// Owns: these texts and their XML. Never: decides which one (twilio-route.ts).

import type { PhoneHandling, PhoneLanguage } from '../../../shared/model/phone-answer.ts';

const VOICE_LANG: Record<PhoneLanguage, string> = { de: 'de-DE', en: 'en-US' };

/** Said before the stream opens: an AI answers, a transcript is kept, the caller may decline. */
export const DISCLOSURE: Record<PhoneLanguage, string> = {
  de: 'Hier spricht eine KI. Eine Mitschrift des Gesprächs wird gespeichert. Wenn Sie das nicht möchten, legen Sie bitte jetzt auf.',
  en: 'An AI assistant is answering. A text transcript of this call will be saved. If you prefer not to continue, please hang up now.',
};

const MESSAGE_NOTICE: Record<PhoneLanguage, string> = {
  de: 'Hallo. Sie sprechen mit einem KI-Assistenten. Er kann eine kurze schriftliche Nachricht weitergeben. Wenn Sie das nicht möchten, sagen Sie es einfach oder legen Sie auf.',
  en: 'Hello. You are speaking with an AI assistant. It can pass on a short written message. If you do not want that, just say so or hang up.',
};

export const UNAVAILABLE: Record<PhoneLanguage, string> = {
  de: 'Hallo. Gerade kann niemand den Anruf annehmen. Bitte versuchen Sie es später noch einmal.',
  en: 'Hello. Nobody can take this call right now. Please try again later.',
};

// Twilio resumes after Connect when the server closes the stream, even on an early disconnect.
const CLOSING: Record<PhoneLanguage, string> = {
  de: 'Das Gespräch endet jetzt. Auf Wiederhören.',
  en: 'This call is ending now. Goodbye.',
};

const xml = (text: string): string => text.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

const doc = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;

const say = (text: string, language: PhoneLanguage): string => `<Say language="${VOICE_LANG[language]}">${xml(text)}</Say>`;

/** Every refusal: one fixed sentence, then hang up. */
export function unavailableTwiml(language: PhoneLanguage): string {
  return doc(`${say(UNAVAILABLE[language], language)}<Hangup/>`);
}

/** An admitted call: the disclosure, then the bidirectional stream to this call's single-use URL, then hang up. */
export function streamTwiml(language: PhoneLanguage, streamUrl: string, handling: PhoneHandling): string {
  const notice = handling === 'agent' ? DISCLOSURE : MESSAGE_NOTICE;
  return doc(`${say(notice[language], language)}<Connect><Stream url="${xml(streamUrl)}"/></Connect>${say(CLOSING[language], language)}<Hangup/>`);
}
