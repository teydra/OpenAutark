// What the subconscious may claim about a go-ahead (08.12.2026, feedback 23.1.6): a task waited for a lead to pass on the
// owner's OK for a first public post; the lead only wrote that the draft goes to the owner later, yet the wait ended. The next
// turn's "From my memory" hint said the OK was passed on and the post may go out – citing a note that said the opposite – and
// the mind kept a company fact "the lead ended the wait after the owner's OK", drawn from the app's own status line alone.
// An agent trusting either would have published without permission. A permission is the one thing memory must never invent.
// The rule, shared by hints and notes: a text that states a go-ahead was given stands only on a ground that states one too –
// a hint on the note it cites, a kept note on the person's own words (never a colleague's line, the app's notice or a guess).
// Owns: that rule and its few words, in this one home. Never: reads memory or decides anything else about a hint or note.

/**
 * A go-ahead given, as a sentence states it: approved, gave / passed on / got the OK, after or with the OK, may go out, go ahead,
 * post it – in English and the few German forms our people use. Words, not structure: a claim of permission has no other mark.
 */
const GRANT = new RegExp([
  String.raw`\bapproved\b`,
  String.raw`\b(?:gave|given|gives|giving|passed on|passes on|got|gets|received)\b[^.;!?\n]{0,40}\b(?:ok|okay|approval|go-ahead|permission|green light|sign-off|consent)\b`,
  String.raw`\b(?:after|with)\b[^.;!?\n]{0,30}\b(?:ok|okay|approval|go-ahead|permission|green light|sign-off|consent)\b`,
  String.raw`\b(?:may|can|is allowed to|are allowed to)\s+(?:now\s+)?(?:go out|go live|be (?:posted|published|sent|released)|post|publish|send|release)\b`,
  String.raw`\b(?:go ahead|go-ahead|green light|cleared to|signed off)\b`,
  String.raw`\b(?:post|publish|send|release) it\b`,
  String.raw`\b(?:freigegeben|genehmigt|erlaubt|darf (?:jetzt )?(?:raus|online|gepostet|veröffentlicht))`,
].join('|'), 'i');

/** A sentence that says the go-ahead is still to come, missing or conditional: then it grants nothing. */
const PENDING = /\b(?:not|no|never|until|unless|before|only|if|needs?|needed|requires?|required|wait(?:s|ing)?\s+(?:for|on)|waiting|pending|later|yet|without|nicht|kein\w*|erst|noch|bevor|wenn|braucht)\b/i;

/** Whether some sentence of `text` states that a go-ahead, approval or permission was given. */
export function grantsPermission(text: string): boolean {
  return text.split(/[.;!?\n]+/).some((sentence) => GRANT.test(sentence) && !PENDING.test(sentence));
}

/**
 * Whether `claim` may stand on `ground`: anything that states no go-ahead may; one that does only when its ground states one
 * too – a hint on its cited note, an automatic note on the person's own words.
 */
export function grounded(claim: string, ground: string): boolean {
  return !grantsPermission(claim) || grantsPermission(ground);
}
