// Small books, a comic, saved previews and archives for the parser tests and the phone lab. All pictures are made here.
// Owns: generated example bytes. Never: reads a document or a picture from disk.

import { crc32, deflateSync, gzipSync } from 'node:zlib';
import { zip } from '../../files/office-fixture.ts';
import { files as pdfs } from './pdf-samples-files.ts';

const word = (n: number) => { const b = Buffer.alloc(4); b.writeUInt32BE(n); return b; };
const chunk = (tag: string, data: Buffer) => {
  const part = Buffer.concat([Buffer.from(tag), data]);
  return Buffer.concat([word(data.length), part, word(crc32(part))]);
};

/** A sunset over hills. The sun changes position between the comic pages. */
function picture(sun: number): Buffer {
  const rows = Buffer.alloc(640 * 1201);
  for (let y = 0; y < 640; y++) {
    for (let x = 0; x < 400; x++) {
      const hills = Math.sin(x / 60) * 70;
      const rgb = y > 500 - hills ? 0x17444d : y > 390 + hills ? 0x31818a :
        (x - sun) ** 2 + (y - 230) ** 2 < 72 ** 2 ? 0xfff1a3 : 0xe99373 + (Math.floor(y / 8) << 8);
      rows.writeUIntBE(rgb, y * 1201 + 1 + x * 3, 3);
    }
  }
  return Buffer.concat([
    Buffer.from('89504e470d0a1a0a', 'hex'),
    chunk('IHDR', Buffer.concat([word(400), word(640), Buffer.from([8, 2, 0, 0, 0])])),
    chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

export function record(name: string, data: string, type = '0', prefix = '') {
  const h = Buffer.alloc(512);
  const bytes = Buffer.from(data);
  h.write(name, 0, 100);
  h.write(bytes.length.toString(8).padStart(11, '0'), 124);
  h.fill(32, 148, 156);
  h.write(type, 156);
  h.write('ustar', 257);
  h.write(prefix, 345);
  h.write(h.reduce((n, b) => n + b, 0).toString(8).padStart(6, '0') + '\0 ', 148);
  return Buffer.concat([h, bytes, Buffer.alloc((512 - (bytes.length % 512)) % 512)]);
}

export function makeBook() {
  return [
    { name: 'META-INF/container.xml', data: '<container><rootfiles><rootfile full-path="Book/main.opf"/></rootfiles></container>' },
    { name: 'Book/main.opf', data: `<package><metadata><dc:title>Hills &amp; Valleys</dc:title></metadata><manifest>
      <item id="art" properties="cover-image" href="art/day.png" media-type="image/png"/>
      <item id="n" href="nav.xhtml" properties="nav"/>
      <item id="sunset" href="text/evening.xhtml"/>
      <item id="sunrise" href="text/dawn%201.xhtml"/></manifest>
      <spine><itemref idref="sunrise"/><itemref idref="sunset"/></spine></package>` },
    { name: 'Book/nav.xhtml', data: `<nav epub:type="toc"><ol><li><a href="text/dawn%201.xhtml#up">The <b>climb</b></a></li>
      <li><a href="text/evening.xhtml">Sonnenuntergang</a></li></ol></nav>` },
    { name: 'Book/text/dawn 1.xhtml', data: `<html><head><link rel="stylesheet" href="../reader.css"/></head>
      <body><h1>The climb</h1><p class="verse">Before the sun, the first light on the ridges.</p>
      <p>We start in the valley. The river is quiet, the air still cool. Above us the path disappears into the clouds.</p>
      <table><tr><th>Stop</th><th>Height</th></tr><tr><td>Brücke</td><td>930 m</td></tr></table>
      <a href="https://example.invalid">Trail guide</a><script>hiddenCode()</script>
      <img src="../art/day.png" alt="Dawn"/></body></html>` },
    { name: 'Book/text/evening.xhtml', data: '<body><h1>Sonnenuntergang</h1><p>Über den Hügeln wird es still.</p></body>' },
    { name: 'Book/reader.css', data: '.verse {font-style: italic; background:url(https://example.invalid/a);color:red}' },
    { name: 'Book/art/day.png', data: picture(120) },
  ];
}

const example = (name: string, data: Buffer, mime = 'application/octet-stream') => ({ name, bytes: new Uint8Array(data), mime });

export function files() {
  const book = makeBook();
  const cover = book[book.length - 1].data;
  const tar = Buffer.concat([record('./Notes/Trails.txt', 'The northern path'), record('View.txt', 'Sunrise'), Buffer.alloc(1024)]);
  return [
    example('Hills.epub', zip(book), 'application/epub+zip'),
    example('Locked.epub', zip([...book, { name: 'META-INF/rights.xml', data: '<rights/>' }])),
    example('Incomplete.epub', Buffer.from('unreadable')),
    example('Morning.cbz', zip([10, 2, 1, 3, 4, 5].map((n) => ({ name: n + '.png', data: picture(70 + 22 * n) })))),
    example('Travel.pages', zip([{ name: 'preview.png', data: cover }])),
    example('Details.key', zip([{ name: 'QuickLook/Preview.pdf', data: Buffer.from(pdfs()[0].bytes) }])),
    example('Costs.numbers', zip([{ name: 'Index/Sheet.iwa', data: '' }])),
    example('Trips.tar.gz', gzipSync(tar)),
    example('Notes.txt.gz', gzipSync(Buffer.from('Sunrise over the mountains.'))),
    example('Broken.tgz', Buffer.from('not an archive')),
  ];
}
