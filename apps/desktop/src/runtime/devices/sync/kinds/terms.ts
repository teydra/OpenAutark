// Who accepted the terms as a kind of the version-vector sync: one unit per person (people/terms.ts), between that person's
// own PCs and the CEOs' PCs (access.ts `beside`), so nobody is asked again on another device. Of two acceptances the newer
// terms count, and of the same terms the first one: an older or later record that arrives leaves the one here, which goes
// back. An acceptance is never taken back.
// Owns: the kind. Never: asks anyone, or decides who may accept.

import type { RuntimeServices } from '../../../contracts.ts';
import { onTerms, PersonTerms, termsCount } from '../../../people/terms.ts';
import { termsRecord } from '../../../root/terms.ts';
import { Refused, type Kind } from './kind.ts';

export const TERMS_KIND = 'terms';

export function termsKind(s: RuntimeServices): Kind {
  const terms = new PersonTerms(s);
  return {
    name: TERMS_KIND,
    read: (ref) => { const record = terms.of(ref); return record && { version: record.version, at: record.at }; },
    has: (ref) => terms.of(ref) !== undefined,
    keys: () => terms.keys(),
    write: (ref, state) => {
      const record = termsRecord(state);
      if (!record) throw new Refused('not an acceptance of the terms');
      const here = terms.of(ref);
      if (here && termsCount(here, record)) return 'kept';
      terms.take(ref, record, true);
    },
    drop: (ref) => (terms.of(ref) ? 'kept' : undefined),
    emit: () => {},
    listen: (changed) => onTerms(s.db, (ref) => changed(TERMS_KIND, ref)),
  };
}
