// A reminder beside a clear request, never a dispatch. The voice recognizer's "moonwalk" alone also matches
// questions ("Do you use Moonwalk?") and mentions. Only the tool offer advises on less clear wording.
// Owns: this hint for new messages and call lines. Never: reads a web page or changes the person's words.

import { moonwalk } from '../calls/spoken-words.ts';

const WAY = /^(?:(?:please|bitte|use|with|nutze?|benutze?|mit)[, ]+)*(?:moon|mun)\s*(?:walk|work)[, :–-]+(?:(?:to|und|and|please|bitte|mal)\s+)*(?:click|tap|press|scroll|open|type|select|choose|compare|filter|klicke?|tippe?|drück[e]?|öffne|wähle|vergleich[e]?|suche?)\b/iu;

export function moonOrder(words: string): string {
  return WAY.test(words.trim()) && moonwalk(words)
    ? ' (If asked to use Moonwalk, use browser.moonwalk or phone.moonwalk. If unavailable, explain why rather than silently switching.)'
    : '';
}
