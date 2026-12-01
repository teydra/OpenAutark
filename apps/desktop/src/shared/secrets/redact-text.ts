// Redaction for anything that leaves a device in a feedback report (the PC's sealed letter, and since 18.11.2026 a phone's own).
// Owns: generic secret/PII patterns (passwords in text, signed URL parameters, e-mail addresses, user names in
// home-folder paths, card numbers); the typed keys and tokens (private keys, sk-/gh*_ keys, JWTs, Bearer …) are the
// shared list in shared/secrets/token-patterns.ts, which chat uses to find pasted keys. FCMX0UP4 V3 (30.11.2026):
// redactSecrets is the secrets-only part (no e-mail, no paths) for a phone's offline copy of recent messages.
// Never: replaces the vault's exact-value redaction (SecretService.redact runs first) – this
// is the safety net for secrets the vault never saw.

import { KEY_PATTERNS } from './token-patterns.ts';

type Replacement = string | ((match: string) => string);
type Rule = [RegExp, Replacement];

const KEYS: Rule[] = KEY_PATTERNS.map(({ pattern, mark }): Rule => [pattern, mark]);
const PASSWORD: Rule = [/\b(password|passwd|pwd|passwort|kennwort|secret|token|api[_-]?key|apikey|authorization|client[_-]?secret)(\s*[:=](?!\/\/)\s*)("[^"]*"|'[^']*'|\S+)/gi, '$1$2[redacted]'];
const URL_PARAMS: Rule = [/([?&#](?:token|key|secret|sig|signature|code|access_token|refresh_token|id_token|auth|password|x-amz-(?:signature|credential|security-token)|x-goog-(?:signature|credential))=)[^&\s#]+/gi, '$1[redacted]'];
const EMAIL: Rule = [/\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, '[email]'];
const WINDOWS_USER: Rule = [/\b([A-Za-z]:\\(?:Users|Dokumente und Einstellungen|Documents and Settings)\\)[^\\\s"'<>|]+/gi, '$1[user]'];
const POSIX_USER: Rule = [/(\/(?:Users|home)\/)[^/\s"'<>]+/g, '$1[user]'];
const CARD: Rule = [/\b(?:\d[ -]?){13,19}\b/g, (match: string) => (luhn(match.replace(/\D/g, '')) ? '[card]' : match)];

const RULES: Rule[] = [...KEYS, PASSWORD, URL_PARAMS, EMAIL, WINDOWS_USER, POSIX_USER, CARD];
/** FCMX0UP4 V3 : what is masked before a message is kept for offline reading – keys, password:-style
 *  values, signed URL parameters and card numbers; e-mail addresses and user names in paths stay readable there. */
const SECRET_RULES: Rule[] = [...KEYS, PASSWORD, URL_PARAMS, CARD];

function apply(text: string, rules: readonly Rule[]): string {
  let out = text;
  for (const [pattern, replacement] of rules) {
    out = typeof replacement === 'function' ? out.replace(pattern, replacement) : out.replace(pattern, replacement);
  }
  return out;
}

function luhn(digits: string): boolean {
  if (digits.length < 13 || digits.length > 19) return false;
  let sum = 0;
  for (let i = 0; i < digits.length; i++) {
    let digit = Number(digits[digits.length - 1 - i]);
    if (i % 2 === 1) { digit *= 2; if (digit > 9) digit -= 9; }
    sum += digit;
  }
  return sum % 10 === 0;
}

/** Applies every pattern; idempotent (redacted output stays the same when redacted again). */
export function redactText(text: string): string {
  return apply(text, RULES);
}

/**
 * FCMX0UP4 V3: only the secret patterns – keys and tokens, password:-style values, signed URL parameters, card numbers –
 * not e-mail addresses or user names in paths (the phone's offline copy of recent messages, pwa/offline-messages.ts).
 * Masks, it does not make a text anonymous. Idempotent like redactText.
 */
export function redactSecrets(text: string): string {
  return apply(text, SECRET_RULES);
}
