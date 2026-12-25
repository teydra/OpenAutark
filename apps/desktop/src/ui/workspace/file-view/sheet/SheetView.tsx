// Tables in the Media tab (24.12.2026): Excel's, OpenDocument's and those written as plain text.
// Owns: the way from the file to WorkbookView. Never: reads (parse.ts) or draws (WorkbookView.tsx) one itself.

import { Parsed } from '../Parsed.tsx';
import type { ViewProps } from '../view-file.ts';
import { parseWorkbook } from './parse.ts';
import { WorkbookView } from './WorkbookView.tsx';

export default function SheetView({ file }: ViewProps) {
  return <Parsed file={file} parse={(bytes) => parseWorkbook(bytes)}>{(book) => <WorkbookView book={book} />}</Parsed>;
}
