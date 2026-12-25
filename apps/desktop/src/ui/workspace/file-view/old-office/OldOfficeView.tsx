// The same reading surface for every generation of an Office file.
// Owns: handing the parsed models to the corresponding views. Never: interprets a file in the page.

import { MailPage } from '../mail/MailPage.tsx';
import { Parsed } from '../Parsed.tsx';
import { PageView, TextView } from '../PlainViews.tsx';
import { WorkbookView } from '../sheet/WorkbookView.tsx';
import { DeckPages } from '../slides/DeckPages.tsx';
import type { ViewProps } from '../view-file.ts';
import { FlowPage } from '../word/FlowPage.tsx';
import { parseOld } from './parse.ts';

export default function OldOfficeView(props: ViewProps) {
  return (
    <Parsed file={props.file} parse={parseOld}>{(page) => {
      switch (page.kind) {
        case 'sheet': return <WorkbookView book={page.book} />;
        case 'word': return <FlowPage doc={page.doc} />;
        case 'slides': return <DeckPages deck={page.deck} onOpen={props.onOpen} />;
        case 'mail': return <MailPage mail={page.mail} onOpen={props.onOpen} />;
        case 'html': return <PageView {...props} />;
        case 'text': return <TextView {...props} />;
      }
    }}</Parsed>
  );
}
