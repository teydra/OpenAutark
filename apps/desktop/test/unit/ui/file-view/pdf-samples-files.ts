// PDFs made here for the PDF view (24.12.2026), each the kind a person is really sent: an invoice with a table, umlauts and an
// embedded font, a contract of 60 pages, pages of different size and direction, pictures (a plain one and a scanner's), fonts the
// file does not bring, a file behind a password, one with broken parts, a damaged one. The unit test reads them, and the pictures of the view show them.
// Owns: those files and the small PDF writer behind them. Never: holds a real document or a real name.

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { deflateSync } from 'node:zlib';

export interface MadeFile { name: string; mime: string; bytes: Uint8Array }
/** What opens `locked.pdf`. */
export const PASSWORD = 'winter';

const FONTS = path.join(import.meta.dirname, '../../../../node_modules/pdfjs-dist/standard_fonts');
const latin = (text: string): Buffer => Buffer.from(text.replaceAll('€', '\x80').replaceAll('–', '\x96'), 'latin1'); // as WinAnsiEncoding has them

// ---- the writer
/** An object's dictionary (or any value) as PDF text, with a stream's bytes when it has one. */
interface Part { dict: string; stream?: Buffer }
type Lock = (id: number, bytes: Buffer) => Buffer;

/** Objects 1, 2, 3 … as a whole file; object 1 is the catalogue. */
function write(parts: Part[], trailer = '', lock?: Lock): Uint8Array {
  const out: Buffer[] = [Buffer.from('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n', 'latin1')];
  let at = out[0]!.length;
  const push = (bytes: Buffer) => { out.push(bytes); at += bytes.length; };
  const starts = parts.map(({ dict, stream }, index) => {
    const start = at;
    const body = stream && lock ? lock(index + 1, stream) : stream;
    push(latin(`${index + 1} 0 obj\n${body ? dict.replace(/>>$/, ` /Length ${body.length} >>`) : dict}\n`));
    if (body) { push(latin('stream\n')); push(body); push(latin('\nendstream\n')); }
    push(latin('endobj\n'));
    return start;
  });
  const table = at;
  push(latin(`xref\n0 ${parts.length + 1}\n0000000000 65535 f \n${starts.map((start) => `${String(start).padStart(10, '0')} 00000 n \n`).join('')}`));
  push(latin(`trailer\n<< /Size ${parts.length + 1} /Root 1 0 R ${trailer} >>\nstartxref\n${table}\n%%EOF\n`));
  return new Uint8Array(Buffer.concat(out));
}
const packed = (bytes: Buffer, dict = '<< >>'): Part => ({ dict: dict.replace(/>>$/, '/Filter /FlateDecode >>'), stream: deflateSync(bytes) });

interface Sheet { width?: number; height?: number; rotate?: number; content: string; links?: { to: string; box: [number, number, number, number] }[] }
const web = (url: string): string => `/A << /S /URI /URI (${url}) >>`;
const pageObject = (n: number): number => 3 + n * 2; // the page counted from 0
/** A document out of `sheets`; `shared` are objects every page may use, named in `resources` by their number after `first`; `names` are places with a name. */
function book(sheets: Sheet[], resources: (first: number) => string, shared: Part[], trailer = '', lock?: Lock, names = ''): Uint8Array {
  const first = 3 + sheets.length * 2; // 1 catalogue, 2 page list, then page and content by turns
  const parts: Part[] = [
    { dict: `<< /Type /Catalog /Pages 2 0 R /Dests << ${names} >> >>` },
    { dict: `<< /Type /Pages /Count ${sheets.length} /Kids [${sheets.map((_, n) => `${pageObject(n)} 0 R`).join(' ')}] >>` },
  ];
  sheets.forEach((sheet, n) => {
    const notes = (sheet.links ?? []).map(({ to, box }) => `<< /Type /Annot /Subtype /Link /Rect [${box.join(' ')}] /Border [0 0 0] ${to} >>`).join(' ');
    parts.push({ dict: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${sheet.width ?? 595} ${sheet.height ?? 842}] /Rotate ${sheet.rotate ?? 0} /Resources << ${resources(first)} >> /Contents ${4 + n * 2} 0 R /Annots [${notes}] >>` });
    parts.push(packed(latin(sheet.content)));
  });
  return write([...parts, ...shared], trailer, lock);
}

const text = (font: string, size: number, x: number, y: number, words: string): string => `BT /${font} ${size} Tf ${x} ${y} Td (${words.replace(/[\\()]/g, '\\$&')}) Tj ET\n`;
const line = (x1: number, y1: number, x2: number, y2: number, wide = 0.6): string => `${wide} w ${x1} ${y1} m ${x2} ${y2} l S\n`;

/** An embedded TrueType font as three objects; the first is the font. Widths are read out of the font itself. */
function embedded(file: string, name: string, number: number): Part[] {
  const bytes = fs.readFileSync(path.join(FONTS, file));
  const tables = new Map(Array.from({ length: bytes.readUInt16BE(4) }, (_, n) => [bytes.toString('latin1', 12 + n * 16, 16 + n * 16), bytes.readUInt32BE(20 + n * 16)]));
  const units = bytes.readUInt16BE(tables.get('head')! + 18);
  const long = bytes.readUInt16BE(tables.get('hhea')! + 34);
  const cmap = tables.get('cmap')!;
  const sub = Array.from({ length: bytes.readUInt16BE(cmap + 2) }, (_, n) => cmap + bytes.readUInt32BE(cmap + 8 + n * 8)).find((at) => bytes.readUInt16BE(at) === 4)!;
  const segments = bytes.readUInt16BE(sub + 6) / 2;
  const glyph = (code: number): number => {
    for (let n = 0; n < segments; n += 1) {
      if (bytes.readUInt16BE(sub + 14 + n * 2) < code) continue;
      const start = bytes.readUInt16BE(sub + 16 + segments * 2 + n * 2);
      if (start > code) return 0;
      const offsetAt = sub + 16 + segments * 6 + n * 2;
      const offset = bytes.readUInt16BE(offsetAt);
      const delta = bytes.readUInt16BE(sub + 16 + segments * 4 + n * 2);
      if (!offset) return (code + delta) & 0xffff;
      const found = bytes.readUInt16BE(offsetAt + offset + (code - start) * 2);
      return found ? (found + delta) & 0xffff : 0;
    }
    return 0;
  };
  const widths = Array.from({ length: 224 }, (_, n) => {
    const code = n + 32 === 0x80 ? 0x20ac : n + 32 === 0x96 ? 0x2013 : n + 32;
    return Math.round((bytes.readUInt16BE(tables.get('hmtx')! + Math.min(glyph(code), long - 1) * 4) * 1000) / units);
  });
  return [
    { dict: `<< /Type /Font /Subtype /TrueType /BaseFont /ABCDEF+${name} /Encoding /WinAnsiEncoding /FirstChar 32 /LastChar 255 /Widths [${widths.join(' ')}] /FontDescriptor ${number + 1} 0 R >>` },
    { dict: `<< /Type /FontDescriptor /FontName /ABCDEF+${name} /Flags 32 /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 905 /Descent -212 /CapHeight 716 /StemV 80 /FontFile2 ${number + 2} 0 R >>` },
    packed(bytes, `<< /Length1 ${bytes.length} >>`),
  ];
}

// ---- the documents
function invoice(): Uint8Array {
  const rows: [string, string, string, string][] = [
    ['Türgriff, gebürstet', '4', '18,50 €', '74,00 €'], ['Schließblech (verzinkt)', '4', '6,20 €', '24,80 €'],
    ['Außenlampe für die Einfahrt', '2', '89,90 €', '179,80 €'], ['Montage, Arbeitszeit in Stunden', '3,5', '58,00 €', '203,00 €'], ['Anfahrt', '1', '35,00 €', '35,00 €'],
  ];
  let page = `0.12 0.32 0.62 rg 0 790 595 52 re f 1 1 1 rg\n${text('B', 20, 50, 808, 'Beispiel Handwerk')}0 0 0 rg 0 0 0 RG\n`;
  page += ['Musterkunde', 'Übungsstraße 12', '1010 Wien'].map((words, n) => text('R', 11, 50, 740 - n * 15, words)).join('');
  page += text('B', 18, 50, 650, 'Rechnung 2026-0042') + text('R', 11, 400, 740, 'Datum: 24.12.2026') + text('R', 11, 400, 725, 'Fällig: 07.01.2027');
  page += '0.92 0.94 0.97 rg 50 600 495 22 re f 0 0 0 rg\n';
  page += text('B', 10, 56, 607, 'Leistung') + text('B', 10, 320, 607, 'Menge') + text('B', 10, 390, 607, 'Einzelpreis') + text('B', 10, 490, 607, 'Summe');
  rows.forEach((row, n) => {
    const y = 582 - n * 24;
    page += [56, 320, 390, 490].map((x, at) => text('R', 10, x, y, row[at]!)).join('') + line(50, y - 8, 545, y - 8, 0.4);
  });
  page += text('R', 11, 390, 440, 'Netto') + text('R', 11, 490, 440, '516,60 €') + text('R', 11, 390, 424, '20 % USt.') + text('R', 11, 490, 424, '103,32 €');
  page += line(390, 416, 545, 416, 1.2) + text('B', 13, 390, 398, 'Gesamt') + text('B', 13, 484, 398, '619,92 €');
  page += text('R', 10, 50, 340, 'Bitte überweisen Sie den Betrag bis zum Fälligkeitstag. Vielen Dank für Ihren Auftrag!');
  page += `0.1 0.35 0.8 rg ${text('R', 10, 50, 320, 'https://example.com/rechnung')}0 0 0 rg `;
  // a colour of the profile, as PDF/A invoices have them
  page += `/P cs 0.85 0.33 0.1 sc 50 270 120 24 re f 0 0 0 rg ${text('R', 8, 50, 40, 'Seite 1 von 1 – Beispiel Handwerk – Kleingedrucktes in acht Punkt, das auf dem Handy lesbar werden soll')}`;
  const shared = (first: number): Part[] => [...embedded('LiberationSans-Regular.ttf', 'LiberationSans', first), ...embedded('LiberationSans-Bold.ttf', 'LiberationSans-Bold', first + 3), packed(colours(), '<< /N 3 /Alternate /DeviceRGB >>')];
  return book([{ content: page, links: [{ to: web('https://example.com/rechnung'), box: [50, 316, 200, 332] }] }],
    (first) => `/Font << /R ${first} 0 R /B ${first + 3} 0 R >> /ColorSpace << /P [/ICCBased ${first + 6} 0 R] >>`, shared(5));
}

/** An sRGB-like colour profile: three primaries and one curve. */
function colours(): Buffer {
  const fixed = (value: number) => { const bytes = Buffer.alloc(4); bytes.writeInt32BE(Math.round(value * 65536)); return bytes; };
  const xyz = (x: number, y: number, z: number) => Buffer.concat([Buffer.from('XYZ \0\0\0\0', 'latin1'), fixed(x), fixed(y), fixed(z)]);
  const curve = Buffer.concat([Buffer.from('curv\0\0\0\0\0\0\0\x01\x02\x33\0\0', 'latin1')]); // a gamma of 2.2
  const words = (sign: string, said: string) => Buffer.concat([Buffer.from(`${sign}\0\0\0\0${said}`, 'latin1'), Buffer.alloc(4 - (said.length % 4))]);
  const name = Buffer.concat([Buffer.from('desc\0\0\0\0\0\0\0\x05test\0', 'latin1'), Buffer.alloc(79)]);
  const tags: [string, Buffer][] = [
    ['desc', name], ['cprt', words('text', 'none')], ['wtpt', xyz(0.9642, 1, 0.8249)], ['rXYZ', xyz(0.4361, 0.2225, 0.0139)],
    ['gXYZ', xyz(0.3851, 0.7169, 0.0971)], ['bXYZ', xyz(0.1431, 0.0606, 0.7141)], ['rTRC', curve], ['gTRC', curve], ['bTRC', curve],
  ];
  const list = Buffer.alloc(4 + tags.length * 12);
  list.writeUInt32BE(tags.length);
  let at = 128 + list.length;
  tags.forEach(([sign, body], n) => { list.write(sign, 4 + n * 12, 'latin1'); list.writeUInt32BE(at, 8 + n * 12); list.writeUInt32BE(body.length, 12 + n * 12); at += body.length; });
  const head = Buffer.alloc(128);
  head.writeUInt32BE(at, 0); head.writeUInt32BE(0x02100000, 8); head.write('mntrRGB XYZ ', 12, 'latin1'); head.write('acsp', 36, 'latin1');
  fixed(0.9642).copy(head, 68); fixed(1).copy(head, 72); fixed(0.8249).copy(head, 76);
  return Buffer.concat([head, list, ...tags.map(([, body]) => body)]);
}

const HELVETICA: Part[] = [
  { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>' },
  { dict: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>' },
];
const helvetica = (first: number): string => `/Font << /R ${first} 0 R /B ${first + 1} 0 R >>`;

function contract(): Uint8Array {
  const said = ['Die Vertragsparteien vereinbaren die folgenden Bedingungen für die Übergabe und die spätere Prüfung.', 'Änderungen bedürfen der Schriftform. Mündliche Nebenabreden bestehen nicht und werden nicht nachgereicht.', 'Die Größe der Flächen ergibt sich aus dem Plan im Anhang; geringe Abweichungen bleiben ohne Folgen.'];
  // the first page lists the sections; section 30 is reached by its page and height, the end by its name, the last line leads nowhere
  const list = [2, 10, 20, 30, 40, 50, 60].map((section, n) => ({ words: `Abschnitt ${section}`, to: `/Dest [${pageObject(section - 1)} 0 R /XYZ 0 790 null]`, y: 640 - n * 30 }))
    .concat({ words: 'Unterschriften', to: '/Dest /ende', y: 430 }, { words: 'Anhang (fehlt)', to: '/Dest /anhang', y: 400 });
  const contents: Sheet = {
    content: text('B', 22, 60, 760, 'Mietvertrag') + text('B', 14, 60, 690, 'Inhalt') + list.map(({ words, y }) => text('R', 12, 60, y, words) + line(60, y - 8, 535, y - 8, 0.4)).join('') + text('R', 9, 270, 40, 'Seite 1 von 60'),
    links: list.map(({ to, y }) => ({ to, box: [60, y - 8, 535, y + 18] })),
  };
  return book(Array.from({ length: 60 }, (_, n) => {
    if (n === 0) return contents;
    let page = text('B', 18, 60, 770, `Abschnitt ${n + 1}`);
    for (let row = 0; row < 40; row += 1) page += text('R', 10.5, 60, 735 - row * 16, row % 8 === 7 ? '' : `${n + 1}.${row + 1}  ${said[(n + row) % 3]}`);
    return { content: page + text('R', 9, 270, 40, `Seite ${n + 1} von 60`) };
  }), helvetica, HELVETICA, '', undefined, `/ende [${pageObject(59)} 0 R /FitH 421]`);
}

const directions = (): Uint8Array => book([
  { content: `${text('B', 22, 60, 760, 'Hochformat')}${line(60, 750, 535, 750)}${text('R', 12, 60, 720, 'Diese Seite ist hoch, die nächste liegt quer.')}` },
  { width: 842, height: 595, content: `${text('B', 22, 60, 520, 'Querformat: Übersicht nach Monaten')}${Array.from({ length: 12 }, (_, n) => `0.2 0.45 0.75 rg ${70 + n * 60} 100 40 ${60 + ((n * 67) % 300)} re f 0 0 0 rg ${text('R', 10, 80 + n * 60, 84, String(n + 1))}`).join('')}` },
  { rotate: 90, content: `${text('B', 22, 60, 760, 'Gedreht gespeichert')}${text('R', 12, 60, 720, 'Ein Scanner legt eine Seite oft so ab und vermerkt die Drehung.')}` },
  { width: 226, height: 600, content: `${text('B', 14, 20, 560, 'Kassenbon')}${['Milch 1,59', 'Brot 3,20', 'Käse 4,85'].map((words, n) => text('R', 10, 20, 530 - n * 16, words)).join('')}` },
], helvetica, HELVETICA);

/** A picture as a scanner packs it (JBIG2, one black bar on white), and the same width as a plain colour picture. */
function pictures(): Uint8Array {
  const wide = 160; const high = 120;
  const colour = Buffer.alloc(wide * high * 3);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) colour.set([Math.round((x / wide) * 255), Math.round((y / high) * 255), (x + y) % 40 < 20 ? 200 : 90], (y * wide + x) * 3);
  // one line "16 white, 32 black, the rest white", 63 lines the same as the one above it, the end
  const bits = `001${'101010'}${'000001101010'}1${'111'.repeat(63)}${'000000000001'.repeat(2)}`;
  const fax = Buffer.from(Array.from({ length: Math.ceil(bits.length / 8) }, (_, n) => Number.parseInt(bits.slice(n * 8, n * 8 + 8).padEnd(8, '0'), 2)));
  const long = (...values: number[]) => { const bytes = Buffer.alloc(values.length * 4); values.forEach((value, n) => bytes.writeUInt32BE(value, n * 4)); return bytes; };
  const segment = (number: number, type: number, body: Buffer) => Buffer.concat([long(number), Buffer.from([type, 0, 1]), long(body.length), body]);
  const scan = Buffer.concat([segment(0, 48, Buffer.concat([long(64, 64, 0, 0), Buffer.from([0, 0, 0])])), segment(1, 38, Buffer.concat([long(64, 64, 0, 0), Buffer.from([0, 1]), fax]))]);
  const content = `${text('B', 20, 60, 770, 'Fotos zur Übergabe')}q 320 0 0 240 60 500 cm /A Do Q\n${text('R', 11, 60, 480, 'Bild 1: Farbverlauf')}q 160 0 0 160 60 290 cm /S Do Q\n${line(60, 290, 220, 290)}${text('R', 11, 60, 270, 'Bild 2: ein schwarzer Balken in der Mitte, vom Scanner')}`;
  return book([{ content }], (first) => `${helvetica(first)} /XObject << /A ${first + 2} 0 R /S ${first + 3} 0 R >>`, [...HELVETICA,
    packed(colour, `<< /Type /XObject /Subtype /Image /Width ${wide} /Height ${high} /ColorSpace /DeviceRGB /BitsPerComponent 8 >>`),
    { dict: '<< /Type /XObject /Subtype /Image /Width 64 /Height 64 /ColorSpace /DeviceGray /BitsPerComponent 1 /Filter /JBIG2Decode >>', stream: scan }]);
}

/** A4 scanned at 300 and 600 dpi: the same black stripe on white, no text or other drawing on either page. */
function scans(): Uint8Array {
  const pictures = [1, 2].map((factor) => {
    const width = 2480 * factor;
    const height = 3508 * factor;
    const pixels = Buffer.alloc((width / 8) * height, 255);
    pixels.fill(0, pixels.length / 4, pixels.length * 3 / 4);
    return packed(pixels, `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceGray /BitsPerComponent 1 >>`);
  });
  return book([{ content: 'q 595 0 0 842 0 0 cm /A Do Q' }, { content: 'q 595 0 0 842 0 0 cm /B Do Q' }],
    (first) => `/XObject << /A ${first} 0 R /B ${first + 1} 0 R >>`, pictures);
}

/** Each page a sentence and one thing pdf.js cannot draw: a photo cut to pieces, a stamp that is none, letters without their font. The last page is whole. */
function broken(): Uint8Array {
  const said = (n: number) => text('R', 12, 60, 720, `Dieser Satz auf Seite ${n} bleibt lesbar.`);
  return book([
    { content: `${text('B', 20, 60, 770, 'Ein Foto fehlt')}${said(1)}q 320 0 0 240 60 440 cm /A Do Q` }, { content: `${text('B', 20, 60, 770, 'Ein Stempel fehlt')}${said(2)}/S Do\n` },
    { content: `${text('B', 20, 60, 770, 'Eine Schrift fehlt')}${said(3)}${text('X', 12, 60, 690, 'ohne Schrift')}` }, { content: said(4) },
  ], (first) => `/Font << /R ${first} 0 R /B ${first + 1} 0 R /X ${first + 2} 0 R >> /XObject << /A ${first + 3} 0 R /S ${first + 4} 0 R >>`, [...HELVETICA,
    { dict: '<< /Type /Font /Subtype /Type0 /BaseFont /Nirgends /Encoding /Identity-H >>' },
    { dict: '<< /Type /XObject /Subtype /Image /Width 640 /Height 480 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode >>', stream: Buffer.from('ffd8ffe000104a464946', 'hex') },
    { dict: '<< /Type /XObject /Subtype /Form >>' }]);
}

/** Fonts the file only names: an office font, a serif one, a typewriter, and Japanese through one of Adobe's character maps. */
function borrowed(): Uint8Array {
  const plain = (name: string, flags: number): string => `<< /Type /Font /Subtype /TrueType /BaseFont /${name} /Encoding /WinAnsiEncoding /FontDescriptor << /Type /FontDescriptor /FontName /${name} /Flags ${flags} /FontBBox [-200 -300 1200 1000] /ItalicAngle 0 /Ascent 900 /Descent -200 /CapHeight 700 /StemV 80 >> >>`;
  const japanese = '<< /Type /Font /Subtype /Type0 /BaseFont /HeiseiKakuGo-W5 /Encoding /90ms-RKSJ-H /DescendantFonts [<< /Type /Font /Subtype /CIDFontType0 /BaseFont /HeiseiKakuGo-W5 /CIDSystemInfo << /Registry (Adobe) /Ordering (Japan1) /Supplement 2 >> /DW 1000 /FontDescriptor << /Type /FontDescriptor /FontName /HeiseiKakuGo-W5 /Flags 4 /FontBBox [-92 -250 1010 922] /ItalicAngle 0 /Ascent 752 /Descent -221 /CapHeight 709 /StemV 114 >> >>] >>';
  const content = `${text('A', 20, 60, 770, 'Büroschrift: Größe, Maß, Übung')}${text('S', 16, 60, 730, 'Serifenschrift: Größe, Maß, Übung')}${text('M', 14, 60, 690, 'Schreibmaschine: 1.234,50 €')}BT /J 20 Tf 60 640 Td <93FA967B8CEA82CC95B68F91> Tj ET\n`;
  return book([{ content }], (first) => `/Font << /A ${first} 0 R /S ${first + 1} 0 R /M ${first + 2} 0 R /J ${first + 3} 0 R >>`,
    [{ dict: plain('Calibri', 32) }, { dict: plain('TimesNewRomanPSMT', 34) }, { dict: plain('CourierNewPSMT', 33) }, { dict: japanese }]);
}

/** RC4 with a 40-bit key, the oldest lock a PDF can have and the shortest to write down. */
function locked(): Uint8Array {
  const md5 = (...parts: Buffer[]) => createHash('md5').update(Buffer.concat(parts)).digest();
  const rc4 = (key: Buffer, bytes: Buffer): Buffer => {
    const box = Array.from({ length: 256 }, (_, n) => n);
    for (let i = 0, j = 0; i < 256; i += 1) { j = (j + box[i]! + key[i % key.length]!) & 255; [box[i], box[j]] = [box[j]!, box[i]!]; }
    let i = 0; let j = 0;
    return Buffer.from(bytes.map((byte) => { i = (i + 1) & 255; j = (j + box[i]!) & 255; [box[i], box[j]] = [box[j]!, box[i]!]; return byte ^ box[(box[i]! + box[j]!) & 255]!; }));
  };
  const FILL = Buffer.from('28bf4e5e4e758a4164004e56fffa01082e2e00b6d0683e802f0ca9fe6453697a', 'hex');
  const fill = (password: string) => Buffer.concat([Buffer.from(password, 'latin1'), FILL]).subarray(0, 32);
  const id = md5(Buffer.from('file-view'));
  const owner = rc4(md5(fill('owner')).subarray(0, 5), fill(PASSWORD));
  const rights = Buffer.alloc(4); rights.writeInt32LE(-4);
  const key = md5(fill(PASSWORD), owner, rights, id).subarray(0, 5);
  const user = rc4(key, FILL);
  const lock: Lock = (object, bytes) => rc4(md5(key, Buffer.from([object & 255, object >> 8, 0, 0, 0])).subarray(0, 10), bytes);
  return book([{ content: `${text('B', 20, 60, 770, 'Vertrauliche Abrechnung')}${text('R', 12, 60, 740, 'Dieser Text steht erst da, wenn das Passwort stimmt.')}` }], helvetica, HELVETICA,
    `/ID [<${id.toString('hex')}> <${id.toString('hex')}>] /Encrypt << /Filter /Standard /V 1 /R 2 /Length 40 /P -4 /O <${owner.toString('hex')}> /U <${user.toString('hex')}> >>`, lock);
}

export function files(): MadeFile[] {
  const pdf = (name: string, bytes: Uint8Array): MadeFile => ({ name, mime: 'application/pdf', bytes });
  return [
    pdf('invoice.pdf', invoice()), pdf('contract, 60 pages.pdf', contract()), pdf('high and wide.pdf', directions()), pdf('pictures.pdf', pictures()), pdf('scans.pdf', scans()),
    pdf('borrowed fonts.pdf', borrowed()), pdf('locked.pdf', locked()), pdf('broken parts.pdf', broken()), pdf('damaged.pdf', invoice().slice(0, 300)),
  ];
}
