// Makes the program ready while it starts. A pattern is built when it is used first, and the big ones take longer to build than a whole call may take.
// Cloudflare gives a start 1 second of computing time and a call 10 milliseconds (free plan), so they are built here and not in somebody's first call.
// Nothing is stored or asked here, and no result is kept: only pure functions, called with our own words.
import { advertIn, signs } from './adverts.mjs';
import { findSpec } from './answers.mjs';
import { plainOrder, soundsLikeAnOrder } from './check.mjs';
import { inAddress, runsFromNet, tame, wordsOf } from './clean.mjs';
import { opening, printsOf, tidy } from './fields.mjs';
import { isPattern } from './forms.mjs';
import { unfit } from './letter-words.mjs';
import { toHtml, toMarkdown } from './page.mjs';
import { alike, shown, terms } from './search.mjs';

const LINE = 'connection refused in docker compose: the service listens on 5432, see https://nodejs.org/api/net.html and https://example.com/x';
/** A pattern is built at its first two uses, and again for the first text with a sign outside Latin: a long dash is enough. Longer texts need nothing more. */
const TEXTS = [LINE, LINE, `${LINE} \u2014 done`, `${LINE} \u2014 done`];
const ROW = { n: 1, title: LINE, short: LINE, way: '', applies: 'docker 27', worked: 0, failed: 0, gone: 0, worked_named: 0, failed_named: 0, gone_named: 0, created: 0, changed: 0, close: true };
const HITS = [{ ...ROW, kind: 'gotcha', state: 'NOT CONFIRMED YET', how: 'did' }, { ...ROW, kind: 'question', state: 'OPEN QUESTION', last_step: { no: 1, tried: LINE, result: LINE } }];

export function warm() {
  for (const text of TEXTS) {
    soundsLikeAnOrder(text); plainOrder(text); unfit(text); runsFromNet(text); tame(text); shown(text); signs(text); opening(text, 90);
    advertIn(text, 'Buy it from Example.com today'); // asks somebody to buy, so the second half of the rule is built too
    terms(text); alike(LINE, text); isPattern(text); wordsOf(inAddress(text));
    printsOf(tidy({ title: text, got: text, fix: text, why: text, applies: 'docker 27', tags: ['docker'], sources: 'https://nodejs.org/api/net.html' }).fields);
    const spec = findSpec({ asked: text, hits: HITS });
    toHtml(spec); toMarkdown(spec);
  }
}
