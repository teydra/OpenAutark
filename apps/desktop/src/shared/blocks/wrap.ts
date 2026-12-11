// Which code fences hold prose – a mail text to copy, notes – and so wrap (10.12.2026: a mail line ran out of the box,
// and the reader did not know to scroll sideways). Code, shell, JSON, diffs keep their lines and scroll.
// Owns: the list of prose languages. Never: renders anything or looks at the fence's content.

const PROSE = new Set(['', 'text', 'txt', 'plain', 'plaintext', 'email', 'mail', 'markdown', 'md']);

/** True for a fence without a language or with a prose one; `info` is the fence's info string ("text title=x"). */
export function wrapsFence(info: string | undefined): boolean {
  return PROSE.has((info ?? '').trim().split(/\s+/)[0]!.toLowerCase());
}
