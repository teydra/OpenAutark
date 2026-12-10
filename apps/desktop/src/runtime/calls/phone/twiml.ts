// 3.1.161: the fixed TwiML answers of a Twilio phone call – the AI disclosure is spoken before any media streams, the
// unavailable answer is one fixed sentence whatever the reason (the reason stays on the PC). Nothing a caller or the
// provider sent is put into these texts; the stream URL is built from this PC's settings and is XML-escaped.
// Owns: these texts and their XML. Never: decides which one (twilio-route.ts).

import type { PhoneLanguage } from '../../../shared/model/phone-answer.ts';

const VOICE_LANG: Record<PhoneLanguage, string> = { de: 'de-DE', en: 'en-US' };

/** Said before the stream opens: an AI answers, it can pass on one short written note, the caller may decline. */
export const DISCLOSURE: Record<PhoneLanguage, string> = {
  de: 'Hallo. Sie sprechen mit einem KI-Assistenten. Er kann eine kurze schriftliche Nachricht weitergeben. Wenn Sie das nicht möchten, sagen Sie es einfach oder legen Sie auf.',
  en: 'Hello. You are speaking with an AI assistant. It can pass on a short written message. If you do not want that, just say so or hang up.',
};

export const UNAVAILABLE: Record<PhoneLanguage, string> = {
  de: 'Hallo. Gerade kann niemand den Anruf annehmen. Bitte versuchen Sie es später noch einmal.',
  en: 'Hello. Nobody can take this call right now. Please try again later.',
};

const xml = (text: string): string => text.replace(/[<>&'"]/g, (c) => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;', "'": '&apos;', '"': '&quot;' }[c]!));

const doc = (body: string): string => `<?xml version="1.0" encoding="UTF-8"?><Response>${body}</Response>`;

const say = (text: string, language: PhoneLanguage): string => `<Say language="${VOICE_LANG[language]}">${xml(text)}</Say>`;

/** Every refusal: one fixed sentence, then hang up. */
export function unavailableTwiml(language: PhoneLanguage): string {
  return doc(`${say(UNAVAILABLE[language], language)}<Hangup/>`);
}

/** An admitted call: the disclosure, then the bidirectional stream to this call's single-use URL, then hang up. */
export function streamTwiml(language: PhoneLanguage, streamUrl: string): string {
  return doc(`${say(DISCLOSURE[language], language)}<Connect><Stream url="${xml(streamUrl)}"/></Connect><Hangup/>`);
}
