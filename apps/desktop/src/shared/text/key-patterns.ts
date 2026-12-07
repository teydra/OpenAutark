// What looks like a key or token in a text that is about to go public (DESIGN-2 04.12.2026 section 4): the patterns the
// library's Worker refused texts by, now in one place for both sides – the app checks a text before library.publish sends
// it (runtime/library/publish.ts), and the index's intake checks every share and every note again
// (services/library/intake.mjs; Node runs this .ts file as it is, so it stays plain: no imports, erasable types only).
// Owns: the patterns and the plain name of each. Never: returns the matched text (a report names the kind, never the
// value), or judges more than the shape – a safety net after the app's own checks, not a guarantee.
// 04.12.2026: first version, the Worker's SECRET pattern split by kind (services/library/worker.js is gone).

export interface KeyPattern {
  /** What it looks like, for a report: "a GitHub token". */
  name: string;
  /** No `g` flag: test() keeps no state between texts. */
  pattern: RegExp;
}

export const KEY_PATTERNS: readonly KeyPattern[] = [
  { name: 'an Anthropic or OpenAI key', pattern: /\bsk-(?:ant-|proj-)?[A-Za-z0-9_-]{20,}/ },
  { name: 'a GitHub token', pattern: /gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,}/ },
  { name: 'an AWS access key', pattern: /AKIA[0-9A-Z]{16}/ },
  { name: 'a Slack token', pattern: /xox[abprs]-[A-Za-z0-9-]{10,}/ },
  { name: 'a private key', pattern: /-----BEGIN [A-Z ]*PRIVATE KEY-----/ },
  { name: 'a Google API key', pattern: /AIza[0-9A-Za-z_-]{35}/ },
  { name: 'a Stripe live key', pattern: /\b[sr]k_live_[0-9A-Za-z]{16,}/ },
  { name: 'a Google OAuth token', pattern: /\bya29\.[0-9A-Za-z_-]{20,}/ },
  { name: 'a JSON web token', pattern: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/ },
];

/** The name of the first pattern found in `text` ("a GitHub token"), or undefined when the text holds none. */
export function findKeyPattern(text: string): string | undefined {
  return KEY_PATTERNS.find((item) => item.pattern.test(text))?.name;
}
