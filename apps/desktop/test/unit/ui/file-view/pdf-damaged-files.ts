// Damaged PDFs made here for the PDF view (24.12.2026): each opens, and a page of it stays empty, or half of it does. Beside them two whole
// ones that look much the same to pdf.js. pdf-damaged.test.ts reads them, and the pictures of the view show them.
// Owns: those files. Never: holds a real document or a real name.

import { deflateSync } from 'node:zlib';
import type { MadeFile } from './pdf-samples-files.ts';

/** One object of a file; `bytes` makes it a stream. */
const object = (number: number, dict: string, bytes?: Uint8Array): Buffer => Buffer.concat([
  Buffer.from(`${number} 0 obj\n<< ${dict}${bytes ? ` /Length ${bytes.length}` : ''} >>\n`),
  ...(bytes ? [Buffer.from('stream\n'), bytes, Buffer.from('\nendstream\n')] : []),
  Buffer.from('endobj\n'),
]);
const line = (words: string, y: number) => Buffer.from(`BT /R 14 Tf 60 ${y} Td (${words}) Tj ET\n`);
/** A compressed stream none of which can be read: its first two bytes were lost, or (`behind`) all those after them. */
const damaged = (bytes: Uint8Array, behind = false): Buffer => { const out = deflateSync(bytes); if (behind) out.fill(0xff, 2); else out.fill(0xff, 0, 2); return out; };

const HEAD = Buffer.from('%PDF-1.7\n');
const TRAILER = 'trailer\n<< /Size 12 /Root 1 0 R /ID [<00><00>] >>\nstartxref\n';
const FRONT = Buffer.from(`${TRAILER}0\n%%EOF\n`); // a file made for the web has one of these at its start as well
const END = Buffer.from(`xref\n0 1\n0000000000 65535 f \n${TRAILER}7\n%%EOF\n`); // points nowhere: pdf.js looks for every object itself, as in many whole files

const page = (number: number, contents: string, other = '') => object(number, `/Type /Page /Parent 2 0 R /MediaBox [0 0 420 298] /Resources << /Font << /R 9 0 R >> >> /Contents ${contents} ${other}`);
const START = [
  object(1, '/Type /Catalog /Pages 2 0 R'), object(2, '/Type /Pages /Count 2 /Kids [3 0 R 5 0 R]'), object(9, '/Type /Font /Subtype /Type1 /BaseFont /Helvetica'),
  page(3, '4 0 R'), object(4, '', line('Seite eins', 240)),
];
const SECOND = page(5, '[6 0 R 7 0 R]');
const UPPER = object(6, '', line('Die obere Haelfte', 240));
const LOWER = object(7, '', line('Die untere Haelfte', 100));
const stamp = (look: Buffer) => [
  page(5, '6 0 R', '/Annots [8 0 R]'), UPPER, object(8, '/Type /Annot /Subtype /Stamp /F 4 /Rect [60 60 260 120] /AP << /N 10 0 R >>'),
  object(10, '/Type /XObject /Subtype /Form /BBox [0 0 200 60] /Filter /FlateDecode /Resources << >>', look),
];
const LOOK = Buffer.from('1 0 0 RG 4 w 5 5 190 50 re S\n');

/** Whole, whatever their index says. */
export const WHOLE = ['careless index.pdf', 'made for the web.pdf', 'with a stamp.pdf'];
/** End too early. */
export const CUT = ['cut before the contents.pdf', 'cut in the middle.pdf', 'cut inside a stream.pdf'];

export function files(): MadeFile[] {
  const pdf = (name: string, ...parts: Buffer[]): MadeFile => ({ name, mime: 'application/pdf', bytes: new Uint8Array(Buffer.concat([HEAD, ...parts])) });
  return [
    pdf('careless index.pdf', ...START, SECOND, UPPER, LOWER, END),
    pdf('made for the web.pdf', FRONT, ...START, SECOND, UPPER, LOWER, END),
    pdf('with a stamp.pdf', ...START, ...stamp(deflateSync(LOOK)), END),
    pdf('cut before the contents.pdf', FRONT, ...START, SECOND),
    pdf('cut in the middle.pdf', FRONT, ...START, SECOND, UPPER),
    pdf('cut inside a stream.pdf', FRONT, ...START, SECOND, UPPER, LOWER.subarray(0, 60)),
    pdf('a piece is missing.pdf', ...START, SECOND, UPPER, END),
    pdf('contents are missing.pdf', ...START, page(5, '6 0 R'), END),
    pdf('damaged contents.pdf', ...START, page(5, '6 0 R'), object(6, '/Filter /FlateDecode', damaged(line('Die obere Haelfte', 240))), END),
    pdf('a damaged piece.pdf', ...START, SECOND, UPPER, object(7, '/Filter /FlateDecode', damaged(line('Die untere Haelfte', 100))), END),
    pdf('a damaged stamp.pdf', ...START, ...stamp(damaged(LOOK)), END),
    pdf('a piece breaks inside.pdf', ...START, SECOND, UPPER, object(7, '/Filter /FlateDecode', damaged(line('Die untere Haelfte', 100), true)), END),
    pdf('a stamp breaks inside.pdf', ...START, ...stamp(damaged(LOOK, true)), END),
    pdf('contents break inside.pdf', ...START, page(5, '6 0 R'), object(6, '/Filter /FlateDecode', damaged(line('Die obere Haelfte', 240), true)), END), // in the pictures: the page says itself that it can't be shown
  ];
}
