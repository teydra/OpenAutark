// A formula as a line of text: a fraction as (a)/(b), a root as √(x), powers raised. Not how a book sets it, but it reads right and
// no sign is lost.
// Owns: that line. Never: draws a formula in two dimensions.

import { at, elems, kid, textIn, type Elem } from './xml-tree.ts';

type Put = (text: string, raise?: 'super' | 'sub') => void;

const val = (of: Elem | undefined, name: string): string | undefined => at(kid(of, name), 'm:val');

/** In brackets only when it is more than one sign or number. */
function wrapped(of: Elem | undefined, put: Put): void {
  const simple = /^[\p{L}\p{N}.,]*$/u.test(textIn(of).trim());
  if (!simple) put('(');
  mathInto(of, put);
  if (!simple) put(')');
}

function raised(of: Elem | undefined, raise: 'super' | 'sub', put: Put): void {
  mathInto(of, (text) => put(text, raise));
}

export function mathInto(of: Elem | undefined, put: Put): void {
  for (const one of elems(of)) {
    switch (one.name) {
      case 'm:t': put(textIn(one)); break;
      case 'm:f': wrapped(kid(one, 'm:num'), put); put('/'); wrapped(kid(one, 'm:den'), put); break;
      case 'm:rad': {
        const degree = kid(one, 'm:deg');
        if (textIn(degree).trim()) raised(degree, 'super', put);
        put('√');
        wrapped(kid(one, 'm:e'), put);
        break;
      }
      case 'm:sSup': mathInto(kid(one, 'm:e'), put); raised(kid(one, 'm:sup'), 'super', put); break;
      case 'm:sSub': mathInto(kid(one, 'm:e'), put); raised(kid(one, 'm:sub'), 'sub', put); break;
      case 'm:sSubSup': mathInto(kid(one, 'm:e'), put); raised(kid(one, 'm:sub'), 'sub', put); raised(kid(one, 'm:sup'), 'super', put); break;
      case 'm:nary': {
        put(val(kid(one, 'm:naryPr'), 'm:chr') ?? '∫');
        raised(kid(one, 'm:sub'), 'sub', put);
        raised(kid(one, 'm:sup'), 'super', put);
        mathInto(kid(one, 'm:e'), put);
        break;
      }
      case 'm:d': {
        const shape = kid(one, 'm:dPr');
        put(val(shape, 'm:begChr') ?? '(');
        let first = true;
        for (const part of elems(one, 'm:e')) { if (!first) put(val(shape, 'm:sepChr') ?? '|'); mathInto(part, put); first = false; }
        put(val(shape, 'm:endChr') ?? ')');
        break;
      }
      case 'm:m': {
        let row = 0;
        put('[');
        for (const line of elems(one, 'm:mr')) {
          if (row++) put('; ');
          let column = 0;
          for (const part of elems(line, 'm:e')) { if (column++) put(', '); mathInto(part, put); }
        }
        put(']');
        break;
      }
      case 'w:rPr': case 'm:rPr': case 'm:ctrlPr': break;
      case 'w:t': put(textIn(one)); break;
      default: mathInto(one, put);
    }
  }
}
