// What the subconscious may claim about a go-ahead (08.12.2026, feedback 23.1.6): a task waited for a lead to pass on the
// owner's OK for a first public post; the lead only wrote that the draft goes to the owner later, yet the wait ended. The next
// turn's "From my memory" hint said the OK was passed on and the post may go out – citing a note that said the opposite – and
// the mind kept a company fact "the lead ended the wait after the owner's OK", drawn from the app's own status line alone.
// An agent trusting either would have published without permission. A permission is the one thing memory must never invent.
// The rule, shared by hints and notes: a text that states a go-ahead was given stands only on a ground that states one too –
// a hint on the note it cites, a kept note on the person's own words (never a colleague's line, the app's notice or a guess).
// Known limit: the person's go-ahead for one thing grounds a note about another read in the same chat within the mind's last
// lines – words alone cannot tell the topic ("Ja passt, kann raus" names none).
// Owns: that rule and its few words, in this one home. Never: reads memory or decides anything else about a hint or note.

/** The words that name a go-ahead as a thing, English and German. */
const OK = String.raw`(?:ok|okay|approval|go-ahead|permission|green light|sign-off|consent|freigabe|zustimmung|grünes licht)\b`;
const SEND = '(?:post|publish|send|release)';
/** After "send it" these say how to do it, which is no go-ahead: "send it as a PDF", "release it through …". */
const HOW = String.raw`(?!\s+(?:as(?!\s+soon)|via|by|with|using|through)\b)`;

/**
 * A go-ahead given, as a sentence states it: approved, gave / passed on / got the OK, after or with the OK, may go out, go ahead,
 * post it – in English and the German forms our people use. "Mara can post" is what someone is able to do, no go-ahead.
 * Words, not structure: a claim of permission has no other mark.
 */
const GRANT = new RegExp([
  String.raw`\bapproved\b`,
  String.raw`\b(?:gave|given|gives|giving|passed on|passes on|got|gets|received)\b[^.;!?\n]{0,40}\b${OK}`,
  String.raw`\b(?:after|with)\b[^.;!?\n]{0,30}\b${OK}`,
  String.raw`\b(?:may|is allowed to|are allowed to)\s+(?:now\s+)?(?:go out|go live|be (?:posted|published|sent|released)|${SEND})\b`,
  String.raw`\bcan\s+(?:now\s+(?:${SEND}|go out|go live|be (?:posted|published|sent|released))|go out|go live|be (?:posted|published|sent|released))\b`,
  String.raw`\b(?:you|we)\s+can\s+${SEND}\b`,
  String.raw`\b(?:go ahead|go-ahead|green light|cleared to|signed off|raus damit)\b`,
  String.raw`\b${SEND} it\b${HOW}`,
  String.raw`\b(?:freigegeben|genehmigt|erlaubt|abgesegnet)`,
  String.raw`\b(?:darf|dürfen|kann|können)\s+(?:(?:jetzt|nun|so)\s+)?(?:raus|online|live|gepostet|veröffentlicht|verschickt|abgeschickt)`,
  String.raw`\b(?:schick|sende)\s+(?:es|das|ihn|sie)\s+(?:raus|ab)\b`,
  String.raw`\b${OK}[^.;!?\n,]{0,25}\b(?:gegeben|erteilt|bekommen|erhalten|weitergegeben)\b`,
  String.raw`\b(?:gab|gibt)\b[^.;!?\n,]{0,30}\b${OK}`,
].join('|'), 'i');

/** A folder, drive or screen is "freigegeben" too: that is access, no go-ahead. */
const THING = String.raw`[\wäöü]*(?:ordner|laufwerk|verzeichnis|postfach|kalender|bildschirm)[\wäöü]*`;
const SHARED = new RegExp(String.raw`\b${THING}[^,]{0,40}?\bfreigegeben|\bfreigegeben[\wäöü]*\s+${THING}`, 'gi');

/** In the grant's own clause: it is still to come, missing or conditional. */
const PENDING = /n['’]t\b|\b(?:not|nobody|no|never|until|unless|before|only|if|needs?|needed|requires?|required|wait(?:s|ing)?\s+(?:for|on)|waiting|pending|later|yet|without|nicht|kein\w*|erst|noch|bevor|wenn|braucht|once|as\s+soon\s+as|falls|sofern|sobald|solange)\b/i;

/** For the whole sentence: a clause that opens with a condition, or one that says the OK itself is still missing. */
const CONDITION = new RegExp([
  String.raw`(?:^|[,:(–—]|\s-\s)\s*(?:(?:but|and|aber|und|doch)\s+)?(?:if|unless|until|before|once|without|only (?:after|once|if|when)|not (?:before|until|unless)|wait|wenn|falls|sofern|sobald|bevor|solange|erst|nur (?:wenn|falls|nach)|ohne)\b`,
  String.raw`\b(?:needs?|requires?|waits? (?:for|on)|waiting (?:for|on)|braucht|wartet auf)\b[^,]{0,30}\b${OK}`,
  String.raw`\b${OK}[^,]{0,25}\b(?:pending|missing|needed|required|outstanding|fehlt|ausstehend)\b`,
].join('|'), 'i');

/** Where one clause ends and the next begins; "…, then it may go out" stays with what it depends on. */
const CLAUSE = /,(?!\s*(?:then|dann)\b)|\s[–—-]\s|\b(?:but|aber)\b/i;

/**
 * Whether some sentence of `text` states that a go-ahead, approval or permission was given. A "no" or "needed" elsewhere in the
 * sentence ("approved, no changes needed") takes nothing back: only a word in the grant's clause or a condition on it does.
 */
export function grantsPermission(text: string): boolean {
  return text.split(/(?<=[.;!?\n])/).filter((raw) => !raw.trim().endsWith('?')).some((raw) => {
    const sentence = raw.trim();
    return !CONDITION.test(sentence) && sentence.split(CLAUSE).some((clause) => GRANT.test(clause.replace(SHARED, '')) && !PENDING.test(clause));
  });
}

/**
 * Whether `claim` may stand on `ground`: anything that states no go-ahead may; one that does only when its ground states one
 * too – a hint on its cited note, an automatic note on the person's own words.
 */
export function grounded(claim: string, ground: string): boolean {
  return !grantsPermission(claim) || grantsPermission(ground);
}
