// A text document (Word and its relatives, 24.12.2026): parse.ts reads it, FlowPage draws it.
// Owns: joining the two. Never: knows more of either.

import { Parsed } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';
import { FlowPage } from './FlowPage.tsx';
import { parseWord } from './parse.ts';

export default function WordView({ file }: ViewProps) {
  return <Parsed file={file} parse={parseWord}>{(doc) => <FlowPage doc={doc} />}</Parsed>;
}
