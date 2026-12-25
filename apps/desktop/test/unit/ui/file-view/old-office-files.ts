// Files for unit tests and the phone lab. All records and messages are made here, including two edits
// to the same presentation and a string split across three workbook records.
// Owns: examples of each old Office format. Never: needs an Office installation or a real person's file.

import { packed } from '../../../../src/ui/workspace/file-view/old-office/attached.ts';
import { type Storage } from '../../../../src/ui/workspace/file-view/old-office/cfb.ts';
import type { Bytes } from '../../../../src/ui/workspace/file-view/old-office/binary.ts';
import { PICTURE } from './sheet-files.ts';

export const blank = (length: number): Bytes => new Uint8Array(length);
export const join = (...items: Bytes[]): Bytes => new Uint8Array(Buffer.concat(items));
const latin = (s: string) => new Uint8Array(Buffer.from(s, 'latin1'));
export const wide = (s: string) => new Uint8Array(Buffer.from(s, 'utf16le'));
export const word = (n: number) => Uint8Array.of(n, n >> 8);
export const num = (n: number) => join(word(n), word(n >> 16));
export const folder = (streams: Record<string, Bytes>, folders: Record<string, Storage> = {}): Storage =>
  ({ streams: new Map(Object.entries(streams)), folders: new Map(Object.entries(folders)) });

function record(type: number, ...data: Bytes[]): Bytes {
  const body = join(...data);
  return join(word(type), word(body.length), body);
}

const string = (s: string) => join(word(s.length), Uint8Array.of(0), latin(s));
export function workbook(biff5 = false): Bytes {
  const bof = (type: number) => record(0x809, word(biff5 ? 0x500 : 0x600), word(type), blank(12));
  const end = record(10);
  const tab = (at: number, name: string, hidden: number) => record(0x85, num(at), word(hidden), Uint8Array.of(name.length), blank(biff5 ? 0 : 1), latin(name));
  const cell = (row: number, col: number, xf = 0) => join(word(row), word(col), word(xf));
  const value = new Uint8Array(new Float64Array([24.75]).buffer);
  const heading = biff5 ? record(0x204, cell(0, 0), word(6), latin('Büro 1')) : record(0xfd, cell(0, 0), num(0));
  const tab1 = join(bof(16), record(0x7d, word(0), word(2), word(16 * 256), blank(6)),
    record(0x23e, word(10), blank(16)), record(0x41, word(0), word(1), blank(6)),
    heading, record(0xe5, word(1), word(0), word(0), word(0), word(2)),
    biff5 ? blank(0) : record(0xfd, cell(1, 0), num(1)),
    record(0xbd, word(1), word(1), word(0), num((3 << 2) + 2), word(0), num((-825 << 2) + 3), word(2)),
    record(0x27e, cell(2, 0, 1), num((45285 << 2) + 2)),
    record(0x203, cell(2, 1), value), record(6, cell(2, 2), value, blank(8)),
    record(6, cell(3, 0), blank(6), word(65535), blank(8)),
    record(0x207, biff5 ? join(word(4), latin('Paid')) : string('Paid')),
    biff5 ? join(record(0x204, cell(4, 0), word(0)), record(0x203, cell(4, 1), value),
      record(6, cell(4, 2), blank(6), word(65535), blank(8)), record(0x207, word(0)), record(0x203, cell(4, 3), value)) : blank(0), end);
  const tab2 = join(bof(16), record(0x203, cell(0, 0), value), end);
  const globals = (begin: number) => join(bof(5), tab(begin, 'Reise', 0), tab(begin + tab1.length, 'Old', 1),
    record(0xe0, blank(20)), record(0xe0, word(0), word(166), blank(16)),
    record(0x41e, word(166), biff5 ? join(Uint8Array.of(10), latin('yyyy-mm-dd')) : string('yyyy-mm-dd')),
    biff5 ? blank(0) : join(
      record(0xfc, num(2), num(2), word(9), Uint8Array.of(8), word(1), latin('Caf')),
      record(0x3c, Uint8Array.of(1), wide('é 旅')),
      record(0x3c, Uint8Array.of(0), latin(' 24'), blank(2)), record(0x3c, blank(2), string('Tickets'))), end);
  return packed(folder({ [biff5 ? 'Book' : 'Workbook']: join(globals(globals(0).length), tab1, tab2) }));
}

export function documentFile(encrypted = false): Bytes {
  const first = 'Weekend in Köln\r';
  const rest = 'Tickets\x07Price\x07\x07Train\x07€ 24.75\x07\x07Read the \x13 HYPERLINK "https://example.org/trip"\x14timetable\x15.\x02\r';
  const note = '\x02 Remember to bring your pass.\r\r';
  const total = first.length + rest.length + note.length;
  const list = join(num(0), num(first.length), num(total), word(0), num(0x40000000 + 2048 * 2), word(0), word(0), num(1024), word(0));
  const clx = join(Uint8Array.of(1, 1, 0, 0, 2), num(list.length), list);
  const main = blank(4096);
  main.set(join(word(0xa5ec), word(0xc1)));
  main.set(word(encrypted ? 0x300 : 0x200), 10);
  main.set(join(num(first.length + rest.length), num(note.length)), 76);
  main.set(latin(first), 2048);
  main.set(wide(rest + note), 1024);
  const table = blank(512);
  function put(index: number, offset: number, data: Bytes) {
    main.set(join(num(offset), num(data.length)), 154 + 8 * index);
    table.set(data, offset);
  }
  put(33, 100, clx);
  put(2, 200, join(num(first.length + rest.length - 2), num(first.length + rest.length), word(1)));
  put(3, 220, join(num(0), num(note.length - 1), num(note.length)));
  for (const [index, page] of [[12, 6], [13, 7]]) {
    put(index, page * 12, join(num(2048), num(2048 + first.length), num(page)));
    const at = page * 512;
    main.set(join(num(2048), num(2048 + first.length), Uint8Array.of(100)), at);
    main[at + 511] = 1;
    main.set(page === 6 ? Uint8Array.of(7, 0x35, 8, 1, 0x43, 0x4a, 36, 0) : Uint8Array.of(0, 1, 1, 0), at + 200);
  }
  return packed(folder({ WordDocument: main, '1Table': table }));
}

/** Paragraphs as Word marks them: 'cell' inside a table, 'row' the mark that ends a row. */
export function tableFile(lines: [text: string, place?: 'cell' | 'row'][]): Bytes {
  const text = lines.map(([one]) => one).join('');
  const list = join(num(0), num(text.length), word(0), num(0x40000000 + 2048 * 2), word(0));
  const main = blank(4096);
  main.set(join(word(0xa5ec), word(0xc1)));
  main.set(word(0x200), 10);
  main.set(num(text.length), 76);
  main.set(latin(text), 2048);
  const clx = join(Uint8Array.of(2), num(list.length), list);
  const table = join(clx, num(2048), num(2048 + text.length), num(7));
  main.set(join(num(0), num(clx.length)), 154 + 8 * 33);
  main.set(join(num(clx.length), num(12)), 154 + 8 * 13);
  const page = blank(512);
  page.set(Uint8Array.of(3, 0, 0, 0x16, 0x24, 1), 400);
  page.set(Uint8Array.of(5, 0, 0, 0x16, 0x24, 1, 0x17, 0x24, 1, 0), 420);
  let at = 2048;
  lines.forEach(([one, place], i) => {
    page.set(num(at), i * 4);
    page[4 * (lines.length + 1) + 13 * i] = place === 'cell' ? 200 : place === 'row' ? 210 : 0;
    at += one.length;
  });
  page.set(num(at), lines.length * 4);
  page[511] = lines.length;
  main.set(page, 7 * 512);
  return packed(folder({ WordDocument: main, '1Table': table }));
}

export function slides(): Bytes {
  const atom = (type: number, data: Bytes, flags = 0) => join(word(flags), word(type), num(data.length), data);
  const title = (id: number, name: string) => join(atom(1011, join(num(id), blank(8), num(id + 256), blank(4))), atom(4000, wide(name)));
  const shape = (text: string) => atom(1006, atom(1036, atom(0xf00d, atom(4008, latin(text))), 15), 15);
  const doc = atom(1000, atom(4080, join(title(3, 'Arrival'), title(2, 'The return trip')), 15), 15);
  const old = shape('Discarded');
  const first = shape('Meet at the bridge.\rWalk to the café.');
  const last = shape('Leave before sunset.');
  const dir = (id: number, ...offsets: number[]) => atom(6002, join(num(id + (offsets.length << 20)), ...offsets.map(num)));
  const edit = (previous: number, where: number) => atom(4085, join(blank(8), num(previous), num(where), num(1), blank(8)));
  const before = join(doc, last, old);
  const previous = join(before, dir(1, 0, doc.length, doc.length + last.length));
  const live = join(previous, edit(0, before.length));
  const tail = join(live, first, dir(3, live.length));
  const current = atom(4086, join(num(20), num(0xe391c05f), num(tail.length), blank(12)));
  return packed(folder({ 'PowerPoint Document': join(tail, edit(previous.length, live.length + first.length)), 'Current User': current }));
}

export function message(): Bytes {
  const key = '__properties_version1.0';
  const date = Buffer.alloc(8);
  date.writeBigUInt64LE((BigInt(Date.UTC(2020, 9, 4, 12)) + 11644473600000n) * 10000n);
  const nested = folder({ [key]: blank(24), '__substg1.0_0037001F': wide('Timetable'), '__substg1.0_1000001F': wide('Departure at ten.') });
  return packed(folder({
    [key]: join(blank(32), word(64), word(0x0039), blank(4), new Uint8Array(date)),
    '__substg1.0_0037001F': wide('Weekend in Köln'),
    '__substg1.0_0C1A001F': wide('Travel desk'),
    '__substg1.0_5D01001F': wide('desk@example.org'),
    '__substg1.0_10130102': latin('<p>Meet at the bridge.</p><img src="cid:map" width="160"><a href="https://example.org/trip">Route</a>'),
    '__substg1.0_1000001F': wide('Meet at the bridge.'),
  }, {
    '__recip_version1.0_#00000000': folder({ [key]: join(blank(8), word(3), word(0xc15), blank(4), num(1), blank(4)), '__substg1.0_3003001F': wide('group@example.org') }),
    '__attach_version1.0_#00000000': folder({ '__substg1.0_3707001F': wide('Map.png'), '__substg1.0_3712001F': wide('map'), '__substg1.0_37010102': PICTURE }),
    '__attach_version1.0_#00000001': folder({}, { '__substg1.0_3701000D': nested }),
    '__attach_version1.0_#00000002': folder({ '__substg1.0_3707001F': wide('Tickets.xls'), '__substg1.0_37010102': workbook() }),
  }));
}

export function files() {
  const xls = 'application/vnd.ms-excel';
  return [
    { name: 'Weekend.doc', mime: 'application/msword', bytes: documentFile() },
    { name: 'Budget.xls', mime: xls, bytes: workbook() },
    { name: 'Trip.pps', mime: 'application/vnd.ms-powerpoint', bytes: slides() },
    { name: 'Travel.msg', mime: 'application/vnd.ms-outlook', bytes: message() },
    { name: 'Export.xls', mime: xls, bytes: latin('<table><tr><th>Departure</th><td>12:15</td></tr></table>') },
    { name: 'Broken.xls', mime: xls, bytes: workbook().slice(0, 600) },
    { name: 'Private.doc', mime: 'application/msword', bytes: documentFile(true) },
  ];
}
