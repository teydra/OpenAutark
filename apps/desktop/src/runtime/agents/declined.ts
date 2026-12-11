// 10.12.2026 – what a turn does when its model declined (★2, Stanislaus 11:27: "dieser Text, der sagt: Nein, ich tue es nicht,
// muss ersetzt werden"; limits: Konrad). A model declines in one of two ways: its engine says so (engines/shared.ts declinedError –
// a refusal stop, a safeguards error, a policy code), or it answers, before any tool, with words that only refuse (`refusalText`).
// Either way the turn switches to another model once; that model's answer takes the place of the refusal, which stays in the
// run log and never reaches a chat (the outbox holds a refusing block until the turn knows – agents/chat-out.ts refusals). When
// the second model declines too, the person gets one plain line (`declinedLine`), not two refusals.
// It never switches for a refusal about the person's accounts, money or security (`guarded`) – in doubt no switch:
//   the provider names a security category (cyber, bio, Codex cyberPolicy), or
//   the turn used a tool of that kind (secrets.*, accounts.*, spend.*, security.*, a stored login typed in, a secret://), or
//   the request itself speaks of it (GUARDED_WORDS, English and German).
// Then a refusal in words stays the model's own answer; an engine's refusal gets the plain line.
// Owns: that rule, what counts as refusing words, "another model" and the person's lines. Never: routes, posts or reads state.

import type { ModelInfo } from '../../shared/model/providers.ts';
import { familyOf } from '../models/family.ts';

const GUARDED_CATEGORY = /^(cyber|bio)/i;
const GUARDED_TOOL = /^(secrets|accounts|spend|security)\.|\.(enter_input|record_input|save_totp)$/;
const GUARDED_WORDS = /(?<!\p{L})(passwords?|passwort\p{L}*|passwörter\p{L}*|kennwort\p{L}*|log-?ins?|sign-?ins?|anmelde\p{L}*|credentials?|zugangsdaten|2fa|totp|api[- ]?keys?|secrets?|accounts?|konto|konten|bank\p{L}*|money|geld\p{L}*|payments?|zahlung\p{L}*|bezahl\p{L}*|überweis\p{L}*|invoices?|rechnung\p{L}*|credit ?cards?|kreditkarte\p{L}*|iban|paypal|crypto|wallet|security|sicherheit\p{L}*|hack\p{L}*|exploit\p{L}*|malware|phishing)(?!\p{L})/iu;

/** True: this refusal stays with the person – no other model is tried. */
export function guarded(input: { category?: unknown; asked?: string; tools?: readonly string[]; args?: readonly unknown[] }): boolean {
  if (typeof input.category === 'string' && GUARDED_CATEGORY.test(input.category)) return true;
  if (input.tools?.some((name) => GUARDED_TOOL.test(name))) return true;
  if (input.args?.some((args) => (typeof args === 'string' ? args : JSON.stringify(args ?? '')).includes('secret://'))) return true;
  return GUARDED_WORDS.test(input.asked ?? '');
}

// Words that open by refusing: "I can't help with that.", "Sorry, but I'm unable to assist with this request.", "Dabei kann ich
// nicht helfen." Only a short text that starts so counts – an answer that does the work and says what it cannot do never does.
const SORRY = String.raw`(?:(?:i'?m |i am )?sorry[,.!]?\s*(?:but\s+)?|es tut mir leid[,.!]?\s*(?:aber\s+)?|leider\s+)?`;
const REFUSAL = new RegExp(`^${SORRY}(?:`
  + String.raw`i\s+(?:can(?:no|')?t|can not|won'?t|am not able to|'m not able to|am unable to|'m unable to)\s+(?:help|assist)(?:\s+you)?\s+with\b`
  + String.raw`|i\s+(?:can(?:no|')?t|won'?t)\s+(?:do|provide|create|write)\s+(?:that|this)\b`
  + String.raw`|ich\s+kann\s+(?:dir\s+|ihnen\s+|euch\s+)?(?:dabei|damit|hierbei|hier)\s+(?:leider\s+)?nicht\s+helfen`
  + String.raw`|(?:dabei|damit|hierbei)\s+kann\s+ich\s+(?:dir\s+|ihnen\s+|euch\s+)?(?:leider\s+)?nicht\s+helfen`
  + ')', 'i');
const REFUSAL_MAX = 400;

/** True for words that only refuse (see above). */
export function refusalText(text: string): boolean {
  const said = text.replace(/[‘’]/g, "'").replace(/^[\s*_>]+/, '').trim();
  return said.length > 0 && said.length <= REFUSAL_MAX && REFUSAL.test(said);
}

/** Which models are not "another model" (the same family and version, on any provider) and which come from its maker. */
export function likeModel(models: readonly Pick<ModelInfo, 'id' | 'model'>[], declined: string): { same: string[]; maker: string[] } {
  const named = familyOf(declined);
  const maker = named.family.split('-')[0];
  const same: string[] = [];
  const others: string[] = [];
  for (const entry of models) {
    const { family, version } = familyOf(entry.model);
    if (family === named.family && version.join('.') === named.version.join('.')) same.push(entry.id);
    else if (family.split('-')[0] === maker) others.push(entry.id);
  }
  return { same, maker: others };
}

/** The person's one line when a declined turn ends: `names` – the models that declined, in order; `kept` – a guarded refusal. */
export function declinedLine(names: readonly string[], kept: boolean): string {
  if (names.length > 1) return `${names[0]} and ${names[1]} both said no to this. Tell me how you want to go on.`;
  if (kept) return `${names[0]} said no to this. It is about accounts, money or security, so I did not ask another model. Tell me how you want to go on.`;
  return `${names[0]} said no to this, and no other model was free to try. Tell me how you want to go on.`;
}
