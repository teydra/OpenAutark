// Files for the views that need no reader of their own (24.12.2026): zips (one as a craftsman would send it, one with 700 files,
// one with a password, a damaged one), text (an old Windows one, a long log), a web page, Markdown, a picture, and data nothing
// here draws. The unit test reads them, and the pictures of the views show them.
// Owns: those files. Never: holds a real document or a real name.

import { crc32, deflateSync } from 'node:zlib';
import { zip } from '../../files/office-fixture.ts';
import { files as pdfs, type MadeFile } from './pdf-samples-files.ts';

const utf8 = (text: string): Buffer => Buffer.from(text, 'utf8');

/** A picture of `wide` × `high`: a sky, a hill and a sun. */
function photo(wide: number, high: number): Buffer {
  const rows = Buffer.alloc((wide * 3 + 1) * high);
  for (let y = 0; y < high; y += 1) for (let x = 0; x < wide; x += 1) {
    const hill = y / high > 0.62 + 0.12 * Math.sin((x / wide) * 5);
    const sun = Math.hypot(x / wide - 0.75, (y / high - 0.28) * (high / wide)) < 0.07;
    rows.set(hill ? [60, 120 + Math.round((y / high) * 40), 70] : sun ? [250, 215, 90] : [120 + Math.round((y / high) * 90), 175, 230], y * (wide * 3 + 1) + 1 + x * 3);
  }
  const part = (type: string, body: Buffer) => {
    const head = Buffer.concat([Buffer.from(type, 'latin1'), body]);
    const out = Buffer.alloc(head.length + 8);
    out.writeUInt32BE(body.length, 0); head.copy(out, 4); out.writeUInt32BE(crc32(head), head.length + 4);
    return out;
  };
  const size = Buffer.alloc(13);
  size.writeUInt32BE(wide, 0); size.writeUInt32BE(high, 4); size.set([8, 2, 0, 0, 0], 8);
  return Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), part('IHDR', size), part('IDAT', deflateSync(rows)), part('IEND', Buffer.alloc(0))]);
}

const README = `# Übergabe der Wohnung

Hier liegt alles für den **24. Dezember**. Fragen gern an [das Büro](https://example.com/buero).

## Was noch fehlt

- [x] Schlüssel gezählt
- [ ] Zählerstände für Strom, Gas und Wasser
- [ ] Protokoll unterschrieben

| Raum | Zustand | Kosten |
| --- | --- | ---: |
| Küche | Kratzer an der Arbeitsplatte | 120,00 € |
| Bad | in Ordnung | 0,00 € |
| Wohnzimmer mit Balkon | Türgriff lose, Boden an der Schwelle abgenutzt | 1.480,50 € |

> Bitte nichts wegwerfen, bevor die Liste abgehakt ist.

\`\`\`bash
tar -czf uebergabe.tgz --exclude='*.tmp' fotos/ protokoll.pdf liste-der-schluessel-und-zaehlerstaende.txt
\`\`\`
`;

const PAGE = `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>Angebot</title>
<style>body{font:16px/1.5 Georgia,serif;color:#222;margin:24px}h1{color:#1f5130}table{border-collapse:collapse;width:100%}td,th{border-bottom:1px solid #ccc;padding:6px;text-align:left}</style>
<link rel="stylesheet" href="https://example.com/other.css"></head>
<body onload="document.body.innerHTML='A SCRIPT RAN'"><h1>Angebot für die Gartenpflege</h1><p>Sehr geehrte Damen und Herren, gerne bieten wir Ihnen an:</p>
<table><tr><th>Leistung</th><th>Preis</th></tr><tr><td>Hecke schneiden, 40 m</td><td>320,00 €</td></tr><tr><td>Rasen mähen, je Monat</td><td>85,00 €</td></tr></table>
<p><img src="https://example.com/pixel.png" alt="Bild von außen"></p><p><a href="https://example.com/angebot" target="_top">Angebot annehmen</a></p>
<script>document.body.innerHTML = 'A SCRIPT RAN'</script></body></html>`;

/** An evening's log, long enough for "Show more". */
const log = (): string => Array.from({ length: 6000 }, (_, n) => `2026-12-24 ${String(6 + Math.floor(n / 600)).padStart(2, '0')}:${String(Math.floor(n / 10) % 60).padStart(2, '0')}:${String((n * 6) % 60).padStart(2, '0')} ${n % 97 ? 'info ' : 'error'} request ${n + 1} answered in ${(n * 37) % 400} ms`).join('\n');

export function files(): MadeFile[] {
  const file = (name: string, mime: string, bytes: Uint8Array): MadeFile => ({ name, mime, bytes: new Uint8Array(bytes) });
  const picture = photo(640, 420);
  const invoice = pdfs().find((each) => each.name === 'invoice.pdf')!;
  const delivery = zip([
    { name: 'Übergabe/', data: '', store: true }, // an empty folder of its own entry, then files under it
    { name: 'Übergabe/Fotos/Balkon.png', data: picture, store: true }, { name: 'Übergabe/Fotos/Küche.png', data: picture, store: true },
    { name: 'Übergabe/Rechnung 2026-0042.pdf', data: Buffer.from(invoice.bytes) },
    { name: 'Leer/', data: '', store: true },
    { name: 'Lies mich.md', data: README }, { name: 'Angebot.html', data: PAGE }, { name: 'Notiz.txt', data: 'Der Schlüssel liegt beim Nachbarn.\n' },
    { name: 'Alte Fassungen.zip', data: zip([{ name: 'Notiz (alt).txt', data: 'Der Schlüssel liegt unter der Matte.\n' }]) },
    { name: 'Protokoll_der_gemeinsamen_Begehung_mit_allen_Beteiligten_am_24-12-2026_endgültig_unterschrieben(3).txt', data: 'Alles in Ordnung.\n' },
    { name: '__MACOSX/._Notiz.txt', data: 'x' },
  ]);
  return [
    file('delivery.zip', 'application/zip', delivery),
    file('700 files.zip', 'application/octet-stream', zip(Array.from({ length: 700 }, (_, n) => ({ name: `Bild ${n + 1}.txt`, data: `Bild ${n + 1}` })))),
    file('locked.zip', 'application/zip', zip([{ name: 'Gehalt.txt', data: 'x', flags: 0x801 }])),
    file('damaged.zip', 'application/zip', delivery.subarray(0, 4000)),
    file('note from an old PC.txt', 'text/plain', Buffer.from('Grüße aus München!\r\n\r\nDie Straße ist gesperrt, bitte über die Brücke fahren.\r\n\tKennwort für das Tor: siehe Zettel\r\n', 'latin1')),
    file('server.log', 'application/octet-stream', utf8(log())),
    file('settings.json', 'application/json', utf8(JSON.stringify({ name: 'Übung', port: 8080, folders: ['a', 'b'], deep: { on: true, note: 'x'.repeat(180) } }, null, 2))),
    file('empty.txt', 'text/plain', new Uint8Array(0)),
    file('offer.html', 'text/html', utf8(PAGE)),
    file('read me.md', 'text/markdown', utf8(README)),
    file('photo.png', 'image/png', picture),
    file('program.bin', 'application/octet-stream', Buffer.from(Array.from({ length: 5000 }, (_, n) => (n * 73) % 256))),
  ];
}
