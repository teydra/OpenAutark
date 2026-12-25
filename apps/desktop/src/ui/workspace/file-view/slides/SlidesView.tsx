// A presentation in the Media tab (24.12.2026).
// Owns: the file to its slides. Never: which program made it (parse.ts), or how slides look (DeckPages.tsx).

import { Parsed } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';
import { DeckPages } from './DeckPages.tsx';
import { parseDeck } from './parse.ts';

export default function SlidesView({ file, onOpen }: ViewProps) {
  return <Parsed file={file} parse={parseDeck}>{(deck) => <DeckPages deck={deck} onOpen={onOpen} />}</Parsed>;
}
