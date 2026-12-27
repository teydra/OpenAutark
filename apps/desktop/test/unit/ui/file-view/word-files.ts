// Word documents made for the test of the Word view and for the lab that photographs it: a letter with a logo in its header, a CV
// on a dark side column, a contract that holds everything the reader knows, an order form with a wide table, and the ones that
// must be refused or cut: damaged, protected, very long. All names and numbers in them are made up.
// Owns: these files. Never: writes one to the disk.

import { crc32, deflateSync } from 'node:zlib';
import { zip, type FixtureEntry } from '../../files/office-fixture.ts';

export interface MadeFile { name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }

const MIME = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
const NS = ['w=http://schemas.openxmlformats.org/wordprocessingml/2006/main', 'r=http://schemas.openxmlformats.org/officeDocument/2006/relationships', 'mc=http://schemas.openxmlformats.org/markup-compatibility/2006',
  'wp=http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing', 'a=http://schemas.openxmlformats.org/drawingml/2006/main', 'pic=http://schemas.openxmlformats.org/drawingml/2006/picture',
  'wps=http://schemas.microsoft.com/office/word/2010/wordprocessingShape', 'w14=http://schemas.microsoft.com/office/word/2010/wordml', 'm=http://schemas.openxmlformats.org/officeDocument/2006/math',
  'c=http://schemas.openxmlformats.org/drawingml/2006/chart', 'v=urn:schemas-microsoft-com:vml', 'o=urn:schemas-microsoft-com:office:office'].map((one) => { const cut = one.indexOf('='); return `xmlns:${one.slice(0, cut)}="${one.slice(cut + 1)}"`; }).join(' ');
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';

const own = (buffer: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(buffer) as Uint8Array<ArrayBuffer>;
const esc = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

/** A small picture: `paint` gives the red, green, blue and opacity of each point. */
export function png(width: number, height: number, paint: (x: number, y: number) => [number, number, number, number]): Buffer {
  const chunk = (name: string, data: Buffer): Buffer => {
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(name, 'latin1'), data]);
    const check = Buffer.alloc(4); check.writeUInt32BE(crc32(body));
    return Buffer.concat([head, body, check]);
  };
  const size = Buffer.alloc(13); size.writeUInt32BE(width, 0); size.writeUInt32BE(height, 4); size.set([8, 6, 0, 0, 0], 8);
  const rows = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rows.set(paint(x, y), y * (width * 4 + 1) + 1 + x * 4);
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', size), chunk('IDAT', deflateSync(rows)), chunk('IEND', Buffer.alloc(0))]);
}

const LOGO = png(240, 80, (x, y) => (Math.hypot(x - 40, y - 40) < 34 ? [15, 110, 120, 255] : x > 90 && y > 26 && y < 54 ? [40, 60, 90, 255] : [0, 0, 0, 0]));
const PORTRAIT = png(160, 160, (x, y) => (Math.hypot(x - 80, y - 62) < 28 || Math.hypot(x - 80, y - 160) < 58 ? [238, 206, 180, 255] : [120, 160, 190, 255]));
const LANDSCAPE = png(320, 180, (x, y) => (y > 120 + 18 * Math.sin(x / 34) ? [70, 130, 80, 255] : [150 + y / 2, 190 + y / 4, 235, 255]));

const run = (text: string, look = ''): string => `<w:r>${look && `<w:rPr>${look}</w:rPr>`}<w:t xml:space="preserve">${esc(text)}</w:t></w:r>`;
const para = (inside: string, shape = ''): string => `<w:p>${shape && `<w:pPr>${shape}</w:pPr>`}${inside.startsWith('<') ? inside : run(inside)}</w:p>`;
const styled = (style: string, inside: string, shape = ''): string => para(inside, `<w:pStyle w:val="${style}"/>${shape}`);
const listed = (list: number, depth: number, inside: string): string => para(inside, `<w:pStyle w:val="ListParagraph"/><w:numPr><w:ilvl w:val="${depth}"/><w:numId w:val="${list}"/></w:numPr>`);
const cell = (inside: string, shape = ''): string => `<w:tc>${shape && `<w:tcPr>${shape}</w:tcPr>`}${inside.startsWith('<') ? inside : para(inside)}</w:tc>`;
const row = (cells: string[], shape = ''): string => `<w:tr>${shape && `<w:trPr>${shape}</w:trPr>`}${cells.join('')}</w:tr>`;
const table = (rows: string[], widths: number[], shape = '<w:tblStyle w:val="TableGrid"/>'): string => `<w:tbl><w:tblPr>${shape}</w:tblPr><w:tblGrid>${widths.map((width) => `<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>${rows.join('')}</w:tbl>`;
const EMU = 12_700;
const blip = (id: string, width: number, height: number, form = 'rect', cut = ''): string => `<a:graphic><a:graphicData uri="p"><pic:pic><pic:nvPicPr><pic:cNvPr id="1" name="p"/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${id}"/>${cut}</pic:blipFill><pic:spPr><a:xfrm><a:ext cx="${width * EMU}" cy="${height * EMU}"/></a:xfrm><a:prstGeom prst="${form}"/></pic:spPr></pic:pic></a:graphicData></a:graphic>`;
const inline = (id: string, width: number, height: number, alt: string, form?: string, cut?: string): string => `<w:r><w:drawing><wp:inline><wp:extent cx="${width * EMU}" cy="${height * EMU}"/><wp:docPr id="1" name="p" descr="${esc(alt)}"/>${blip(id, width, height, form, cut)}</wp:inline></w:drawing></w:r>`;
const beside = (id: string, width: number, height: number, side: string): string => `<w:r><w:drawing><wp:anchor><wp:positionH relativeFrom="margin"><wp:align>${side}</wp:align></wp:positionH><wp:extent cx="${width * EMU}" cy="${height * EMU}"/><wp:wrapSquare wrapText="bothSides"/><wp:docPr id="2" name="p"/>${blip(id, width, height)}</wp:anchor></w:drawing></w:r>`;
const field = (code: string, shown: string): string => `<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ${esc(code)} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>${shown}<w:r><w:fldChar w:fldCharType="end"/></w:r>`;
const box = (width: number, fill: string, inside: string): string => {
  const words = `<w:txbxContent>${inside}</w:txbxContent>`;
  return `<w:r><mc:AlternateContent><mc:Choice Requires="wps"><w:drawing><wp:anchor><wp:extent cx="${width * EMU}" cy="${60 * EMU}"/><wp:docPr id="3" name="t"/><a:graphic><a:graphicData uri="s"><wps:wsp><wps:spPr><a:solidFill><a:srgbClr val="${fill}"/></a:solidFill><a:ln w="9525"><a:solidFill><a:srgbClr val="2E74B5"/></a:solidFill></a:ln></wps:spPr><wps:txbx>${words}</wps:txbx></wps:wsp></a:graphicData></a:graphic></wp:anchor></w:drawing></mc:Choice><mc:Fallback><w:pict><v:shape style="width:${width}pt"><v:textbox>${words}</v:textbox></v:shape></w:pict></mc:Fallback></mc:AlternateContent></w:r>`;
};

const THEME = `<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main"><a:themeElements><a:clrScheme name="o"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="44546A"/></a:dk2><a:lt2><a:srgbClr val="E7E6E6"/></a:lt2><a:accent1><a:srgbClr val="4472C4"/></a:accent1><a:accent2><a:srgbClr val="ED7D31"/></a:accent2><a:accent3><a:srgbClr val="A5A5A5"/></a:accent3><a:accent4><a:srgbClr val="FFC000"/></a:accent4><a:accent5><a:srgbClr val="5B9BD5"/></a:accent5><a:accent6><a:srgbClr val="70AD47"/></a:accent6><a:hlink><a:srgbClr val="0563C1"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="o"><a:majorFont><a:latin typeface="Calibri Light"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme></a:themeElements></a:theme>`;
const style = (type: string, id: string, inside: string, basedOn = 'Normal'): string => `<w:style w:type="${type}" w:styleId="${id}"><w:name w:val="${id.replace(/^(Heading|TOC)(\d)$/, (_all, name: string, level: string) => `${name.toLowerCase()} ${level}`)}"/>${basedOn && `<w:basedOn w:val="${basedOn}"/>`}${inside}</w:style>`;
const heading = (level: number, size: number, shade: string): string => style('paragraph', `Heading${level}`, `<w:pPr><w:keepNext/>${level === 2 ? '<w:numPr><w:numId w:val="3"/></w:numPr>' : ''}<w:spacing w:before="${level === 1 ? 240 : 120}" w:after="40"/><w:outlineLvl w:val="${level - 1}"/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi"/><w:color w:val="2F5496" w:themeColor="accent1" w:themeShade="${shade}"/><w:sz w:val="${size}"/></w:rPr>`);
const lines = (names: string[], colour = 'auto'): string => names.map((name) => `<w:${name} w:val="single" w:sz="4" w:space="0" w:color="${colour}"/>`).join('');
const ALL = ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'];
const STYLES = `<w:styles ${NS}><w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:asciiTheme="minorHAnsi" w:hAnsiTheme="minorHAnsi"/><w:sz w:val="22"/><w:szCs w:val="22"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="160" w:line="259" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>`
  + style('paragraph', 'Normal', '', '').replace('w:type="paragraph"', 'w:type="paragraph" w:default="1"') + heading(1, 32, 'BF') + heading(2, 26, 'BF') + heading(3, 24, '7F')
  + style('paragraph', 'Title', '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/><w:contextualSpacing/></w:pPr><w:rPr><w:rFonts w:asciiTheme="majorHAnsi"/><w:sz w:val="56"/></w:rPr>')
  + style('paragraph', 'ListParagraph', '<w:pPr><w:ind w:left="720"/><w:contextualSpacing/></w:pPr>') + style('paragraph', 'NoSpacing', '<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>')
  + style('paragraph', 'TOC1', '<w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9062"/></w:tabs><w:spacing w:after="100"/></w:pPr>') + style('paragraph', 'TOC2', '<w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="9062"/></w:tabs><w:spacing w:after="100"/><w:ind w:left="220"/></w:pPr>')
  + style('paragraph', 'Clause', '<w:pPr><w:numPr><w:ilvl w:val="1"/><w:numId w:val="3"/></w:numPr><w:jc w:val="both"/></w:pPr>')
  + style('character', 'Hyperlink', '<w:rPr><w:color w:val="0563C1" w:themeColor="hyperlink"/><w:u w:val="single"/></w:rPr>', '') + style('character', 'Strong', '<w:rPr><w:b/><w:bCs/></w:rPr>', '')
  + style('table', 'TableNormal', '<w:tblPr><w:tblCellMar><w:left w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr>', '') + style('table', 'TableGrid', `<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblBorders>${lines(ALL)}</w:tblBorders></w:tblPr>`, 'TableNormal')
  + style('table', 'GridBlue', `<w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:tblPr><w:tblStyleRowBandSize w:val="1"/><w:tblBorders>${lines(ALL, '8EAADB')}</w:tblBorders></w:tblPr><w:tblStylePr w:type="firstRow"><w:rPr><w:b/><w:color w:val="FFFFFF" w:themeColor="background1"/></w:rPr><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="4472C4" w:themeFill="accent1"/></w:tcPr></w:tblStylePr><w:tblStylePr w:type="lastRow"><w:rPr><w:b/></w:rPr></w:tblStylePr><w:tblStylePr w:type="band1Horz"><w:tcPr><w:shd w:val="clear" w:color="auto" w:fill="D9E2F3" w:themeFill="accent1" w:themeFillTint="33"/></w:tcPr></w:tblStylePr>`, 'TableNormal') + '</w:styles>';
const level = (depth: number, kind: string, text: string, look = '', more = ''): string => `<w:lvl w:ilvl="${depth}"><w:start w:val="1"/><w:numFmt w:val="${kind}"/>${more}<w:lvlText w:val="${text}"/><w:lvlJc w:val="left"/><w:pPr><w:ind w:left="${720 * (depth + 1)}" w:hanging="360"/></w:pPr>${look && `<w:rPr>${look}</w:rPr>`}</w:lvl>`;
const NUMBERING = `<w:numbering ${NS}><w:abstractNum w:abstractNumId="0">${level(0, 'bullet', '\uf0b7', '<w:rFonts w:ascii="Symbol" w:hAnsi="Symbol"/>')}${level(1, 'bullet', 'o', '<w:rFonts w:ascii="Courier New"/>')}</w:abstractNum><w:abstractNum w:abstractNumId="1">${level(0, 'decimal', '%1.')}${level(1, 'lowerLetter', '%2)')}${level(2, 'lowerRoman', '%3.')}</w:abstractNum><w:abstractNum w:abstractNumId="2">${level(0, 'decimal', '§ %1', '<w:b/>', '<w:pStyle w:val="Heading2"/>').replace('w:left="720" w:hanging="360"', 'w:left="567" w:hanging="567"')}${level(1, 'decimal', '%1.%2', '', '<w:pStyle w:val="Clause"/>').replace('w:left="1440" w:hanging="360"', 'w:left="567" w:hanging="567"')}</w:abstractNum><w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num><w:num w:numId="3"><w:abstractNumId w:val="2"/></w:num><w:num w:numId="4"><w:abstractNumId w:val="1"/><w:lvlOverride w:ilvl="0"><w:startOverride w:val="1"/></w:lvlOverride></w:num></w:numbering>`;
const PAGE = '<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1417" w:right="1417" w:bottom="1134" w:left="1417"/>';

type Rel = [id: string, type: string, target: string];
const relations = (list: Rel[]): string => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${REL}/${type}" Target="${esc(target)}"${/^(?:https?|mailto|javascript|file):/.test(target) ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

/** A whole document out of its body; `parts`: more files in "word/", or others in place of the usual ones, each with what it refers to. */
export function word(body: string, list: Rel[] = [], parts: { name: string; data: string | Buffer; rels?: Rel[] }[] = []): Uint8Array<ArrayBuffer> {
  const entries: FixtureEntry[] = [
    { name: '[Content_Types].xml', data: '<Types/>' }, { name: '_rels/.rels', data: relations([['rId1', 'officeDocument', 'word/document.xml']]) },
    { name: 'word/document.xml', data: `<?xml version="1.0" encoding="UTF-8"?><w:document ${NS}><w:body>${body}</w:body></w:document>` },
    { name: 'word/_rels/document.xml.rels', data: relations([['s1', 'styles', 'styles.xml'], ['s2', 'numbering', 'numbering.xml'], ['s3', 'theme', 'theme/theme1.xml'], ...list]) },
    { name: 'word/styles.xml', data: STYLES }, { name: 'word/numbering.xml', data: NUMBERING }, { name: 'word/theme/theme1.xml', data: THEME },
  ];
  for (const part of parts) {
    const usual = entries.find((entry) => entry.name === `word/${part.name}`);
    if (usual) usual.data = part.data; else entries.push({ name: `word/${part.name}`, data: part.data });
    if (part.rels) entries.push({ name: `word/_rels/${part.name}.rels`, data: relations(part.rels) });
  }
  return own(zip(entries));
}

function letter(): Uint8Array<ArrayBuffer> {
  const small = '<w:color w:val="595959"/><w:sz w:val="16"/>';
  const header = `<w:hdr ${NS}>${para(`${inline('rId1', 120, 40, 'Logo')}<w:r><w:tab/></w:r>${run('Musterweg 12 · 1010 Wien', small)}`, `<w:tabs><w:tab w:val="right" w:pos="9072"/></w:tabs><w:pBdr>${lines(['bottom'], '0F6E78')}</w:pBdr>`)}</w:hdr>`;
  const column = (rows: string[]): string => cell(rows.map((text) => styled('NoSpacing', run(text, small))).join(''));
  const footer = `<w:ftr ${NS}>${table([row([column(['Beispiel GmbH', 'Musterweg 12', '1010 Wien']), column(['Tel. 01 000 00 00', 'office@example.com']), column(['Musterbank', 'AT00 0000 0000 0000 0000'])])], [3024, 3024, 3024], '')}${para(`${run('Seite ', small)}${field('PAGE', run('1', small))}${run(' von ', small)}${field('NUMPAGES', run('1', small))}`, '<w:jc w:val="center"/>')}</w:ftr>`;
  const body = ['Frau', 'Erika Beispiel', 'Grüner Weg 3', '8010 Graz'].map((text) => styled('NoSpacing', text)).join('') + para('') + para('Wien, 24. Dezember 2026', '<w:jc w:val="right"/>')
    + para(run('Angebot für die neue Küche – Übersicht der Möglichkeiten', '<w:b/><w:sz w:val="26"/>')) + para('Sehr geehrte Frau Beispiel,')
    + para(`${run('vielen Dank für Ihr Vertrauen. Wie besprochen, bieten wir Ihnen die Küche in ')}${run('zwei Größen', '<w:b/>')}${run(' an. Alle Preise gelten bis ')}${run('31. Jänner 2027', '<w:u w:val="single"/>')}${run(' und enthalten die Lieferung.')}`)
    + table([row(['Leistung', 'Menge', 'Preis'].map((text) => cell(text)), '<w:tblHeader/>'), row([cell('Küchenzeile, Eiche geölt'), cell('1'), cell(para('4.850,00 €', '<w:jc w:val="right"/>'))]), row([cell('Montage und Anschluss'), cell('1'), cell(para('620,00 €', '<w:jc w:val="right"/>'))]), row([cell('Summe', '<w:gridSpan w:val="2"/>'), cell(para('5.470,00 €', '<w:jc w:val="right"/>'))])], [5400, 1300, 2372], '<w:tblStyle w:val="GridBlue"/><w:tblLook w:val="0460"/>')
    + para('') + para('Was wir noch von Ihnen brauchen:') + listed(1, 0, 'die genauen Maße des Raumes') + listed(1, 0, 'ein Foto der Anschlüsse') + listed(1, 1, 'Wasser') + listed(1, 1, 'Strom')
    + para('Bei Fragen erreichen Sie uns jederzeit.', '<w:spacing w:before="160"/>') + para('Mit freundlichen Grüßen') + para('') + para('Alex Muster') + `<w:sectPr><w:headerReference w:type="default" r:id="h1"/><w:footerReference w:type="default" r:id="f1"/>${PAGE}</w:sectPr>`;
  return word(body, [['h1', 'header', 'header1.xml'], ['f1', 'footer', 'footer1.xml']], [{ name: 'header1.xml', data: header, rels: [['rId1', 'image', 'media/logo.png']] }, { name: 'footer1.xml', data: footer }, { name: 'media/logo.png', data: LOGO }]);
}

function cv(): Uint8Array<ArrayBuffer> {
  const white = '<w:color w:val="FFFFFF"/>';
  const left = para(inline('p1', 110, 110, 'Portrait', 'ellipse'), '<w:jc w:val="center"/>') + ['Contact', 'alex@example.com', '+43 000 000 000', 'Vienna'].map((text, index) => styled('NoSpacing', run(text, index ? white : `<w:b/>${white}<w:sz w:val="26"/>`))).join('')
    + para(run('Languages', `<w:b/>${white}<w:sz w:val="26"/>`), '<w:spacing w:before="240" w:after="40"/>') + ['German, English', 'some Français'].map((text) => styled('NoSpacing', run(text))).join('');
  const job = (what: string, when: string, text: string): string => para(`${run(what, '<w:b/>')}<w:r><w:tab/></w:r>${run(when, '<w:color w:val="7F7F7F"/>')}`, '<w:tabs><w:tab w:val="right" w:pos="6200"/></w:tabs><w:spacing w:before="160" w:after="20"/>') + para(text);
  const right = styled('Title', 'Alex Sample') + para(run('Carpenter and kitchen planner', '<w:i/><w:color w:val="0F6E78"/><w:sz w:val="28"/>')) + styled('Heading1', 'Work') + job('Head of workshop', '2021 – today', 'Plans and builds kitchens, leads a team of six.') + job('Carpenter', '2014 – 2021', 'Furniture, stairs and doors for private homes.')
    + styled('Heading1', 'Education') + job('Master school', '2013', 'Passed with distinction.');
  return word(table([row([cell(left, '<w:shd w:val="clear" w:color="auto" w:fill="1F3A5F"/>'), cell(right, '<w:tcMar><w:left w:w="300"/></w:tcMar>')])], [2900, 6400], '') + para('') + `<w:sectPr>${PAGE}</w:sectPr>`, [['p1', 'image', 'media/portrait.png']], [{ name: 'media/portrait.png', data: PORTRAIT }]);
}

function contract(): Uint8Array<ArrayBuffer> {
  const mark = (name: string, inside: string): string => `<w:bookmarkStart w:id="1" w:name="${name}"/>${inside}<w:bookmarkEnd w:id="1"/>`;
  const entry = (depth: number, name: string, text: string, page: string): string => styled(`TOC${depth}`, `<w:hyperlink w:anchor="${name}">${run(text)}<w:r><w:tab/></w:r>${field(`PAGEREF ${name} \\h`, run(page))}</w:hyperlink>`);
  const tracked = `${run('The price is ')}<w:del w:id="1" w:author="A">${run('900').replace(/w:t(?=[ >])/g, 'w:delText')}</w:del><w:ins w:id="2" w:author="A">${run('1,000')}</w:ins>${run(' euros, due within ')}${run('30 days', '<w:highlight w:val="yellow"/>')}<w:r><w:rPr><w:vertAlign w:val="superscript"/></w:rPr><w:footnoteReference w:id="2"/></w:r>${run('.')}<w:r><w:commentReference w:id="0"/></w:r>`;
  const merged = table([
    row([cell('Part'), cell('Due', '<w:gridSpan w:val="2"/>')], '<w:tblHeader/>'), row([cell('Kitchen', '<w:vMerge w:val="restart"/>'), cell('Plan'), cell('3 March')]), row([cell('', '<w:vMerge/>'), cell('Built'), cell(run('28 April', '<w:strike/>') + run(' 5 May', '<w:color w:val="C00000"/>'), '<w:vAlign w:val="center"/>').replace('</w:tcPr>', '</w:tcPr><w:p>').replace('</w:tc>', '</w:p></w:tc>')]),
    row([cell('Garden house'), cell(table([row([cell('inside'), cell('a cell')])], [900, 900]) + para('')), cell('June')]),
  ], [3000, 3000, 3000], '<w:tblStyle w:val="GridBlue"/><w:tblLook w:val="0420"/>');
  const maths = '<w:p><m:oMathPara><m:oMath><m:r><m:t>a</m:t></m:r><m:sSup><m:e><m:r><m:t>x</m:t></m:r></m:e><m:sup><m:r><m:t>2</m:t></m:r></m:sup></m:sSup><m:r><m:t>+</m:t></m:r><m:f><m:num><m:r><m:t>b</m:t></m:r></m:num><m:den><m:r><m:t>2</m:t></m:r></m:den></m:f></m:oMath></m:oMathPara></w:p>';
  const body = styled('Title', mark('_Top', run('Agreement on works'))) + para(`${run('between ')}${run('Sample Works', '<w:smallCaps/><w:b/>')}${run(' and ')}<w:sdt><w:sdtPr><w:alias w:val="Client"/></w:sdtPr><w:sdtContent>${run('the client')}</w:sdtContent></w:sdt>`)
    + `<w:sdt><w:sdtContent>${entry(1, '_Toc1', 'Scope', '1')}${entry(1, '_Toc2', 'Price', '2')}${entry(2, '_Toc3', 'Annex', '3')}</w:sdtContent></w:sdt>`
    + styled('Heading2', mark('_Toc1', run('Scope'))) + styled('Clause', 'The works cover the kitchen and the garden house as drawn in the annex. Everything that is not listed there needs a new written agreement.') + styled('Clause', `${run('Plans lie at ')}<w:hyperlink r:id="web">${run('example.com/plans', '<w:rStyle w:val="Hyperlink"/>')}</w:hyperlink>${run(' and ')}<w:hyperlink r:id="bad">${run('this one')}</w:hyperlink>${run(' stays plain text.')}`)
    + styled('Heading2', mark('_Toc2', run('Price'))) + styled('Clause', tracked) + styled('Clause', `${field('HYPERLINK "mailto:office@example.com"', run('Write to us', '<w:rStyle w:val="Hyperlink"/>'))}${run(' for the bank details. H')}${run('2', '<w:vertAlign w:val="subscript"/>')}${run('O and ')}${run('ALREADY BIG', '<w:caps/>')}${run('.')}`)
    + listed(2, 0, 'First of a list') + listed(2, 1, 'below it') + listed(2, 1, 'and one more') + listed(2, 0, 'Second') + listed(4, 0, 'A list that starts again')
    + para(box(220, 'DEEAF6', para(run('Please note', '<w:b/>')) + para('This stands in a text box.'))) + merged + para('')
    + para(`${beside('p1', 150, 84, 'right')}${run('A picture stands beside this text. '.repeat(8))}`) + para(`<w:r><w:sym w:font="Wingdings" w:char="F0FE"/></w:r>${run(' I agree  ')}<w:r><w:sym w:font="Symbol" w:char="F061"/></w:r>${run(' stands for the angle.')}`)
    + maths + para('<w:r><w:rPr><w:rtl/></w:rPr><w:t>هذا نص من اليمين إلى اليسار.</w:t></w:r>', '<w:bidi/>') + para(`${run('An old drawing: ')}${inline('p2', 90, 60, 'Floor plan')}`)
    + `<w:p><w:r><w:br w:type="page"/></w:r></w:p>` + styled('Heading1', mark('_Toc3', run('Annex')), '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>') + para(inline('p1', 440, 248, 'View over the hills', 'rect', '<a:srcRect l="10000" r="10000" t="0" b="20000"/>'), '<w:jc w:val="center"/>')
    + para('<w:r><w:drawing><wp:inline><wp:extent cx="5000000" cy="2500000"/><wp:docPr id="5" name="c"/><a:graphic><a:graphicData uri="c"><c:chart r:id="c1"/></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>')
    + `<w:sectPr><w:headerReference w:type="default" r:id="h1"/><w:headerReference w:type="first" r:id="h2"/><w:footerReference w:type="default" r:id="f1"/>${PAGE}<w:titlePg/></w:sectPr>`;
  const points = (values: string[]): string => values.map((value, index) => `<c:pt idx="${index}"><c:v>${value}</c:v></c:pt>`).join('');
  const chart = `<c:chartSpace ${NS}><c:chart><c:title><c:tx><c:rich><a:p><a:r><a:t>Hours of work</a:t></a:r></a:p></c:rich></c:tx></c:title><c:plotArea><c:barChart><c:ser><c:tx><c:strRef><c:strCache>${points(['Hours'])}</c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:strCache>${points(['March', 'April'])}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:numCache>${points(['120', '80.30000000000001'])}</c:numCache></c:numRef></c:val></c:ser></c:barChart></c:plotArea></c:chart></c:chartSpace>`;
  return word(body, [['web', 'hyperlink', 'https://example.com/plans?a=1&b=2'], ['bad', 'hyperlink', 'javascript:alert(1)'], ['p1', 'image', 'media/hills.png'], ['p2', 'image', 'media/plan.emf'], ['c1', 'chart', 'charts/chart1.xml'], ['n1', 'footnotes', 'footnotes.xml'], ['n2', 'comments', 'comments.xml'], ['h1', 'header', 'header1.xml'], ['h2', 'header', 'header2.xml'], ['f1', 'footer', 'footer1.xml']], [
    { name: 'media/hills.png', data: LANDSCAPE }, { name: 'media/plan.emf', data: Buffer.from([1, 0, 0, 0, 108, 0, 0, 0, 1, 2, 3, 4]) }, { name: 'charts/chart1.xml', data: chart },
    { name: 'footnotes.xml', data: `<w:footnotes ${NS}><w:footnote w:type="separator" w:id="-1">${para('')}</w:footnote><w:footnote w:id="2">${para(`<w:r><w:footnoteRef/></w:r>${run(' Counted from the day of the invoice.')}`)}</w:footnote></w:footnotes>` },
    { name: 'comments.xml', data: `<w:comments ${NS}><w:comment w:id="0" w:author="Reader">${para('Is this price final?')}</w:comment></w:comments>` },
    { name: 'header1.xml', data: `<w:hdr ${NS}>${para('Agreement on works, sheet for all pages')}</w:hdr>` }, { name: 'header2.xml', data: `<w:hdr ${NS}>${para('Draft of 24 December', '<w:jc w:val="right"/>')}</w:hdr>` }, { name: 'footer1.xml', data: `<w:ftr ${NS}>${para(`${run('Page ')}${field('PAGE', run('2'))}`)}</w:ftr>` },
  ]);
}

function form(): Uint8Array<ArrayBuffer> {
  const months = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
  const label = '<w:shd w:val="clear" w:color="auto" w:fill="EDEDED"/>';
  const check = (on: boolean, text: string): string => `<w:sdt><w:sdtPr><w14:checkbox><w14:checked w14:val="${on ? 1 : 0}"/></w14:checkbox></w:sdtPr><w:sdtContent>${run(on ? '☒' : '☐')}</w:sdtContent></w:sdt>${run(` ${text}    `)}`;
  return word(styled('Heading1', 'Order form') + table([row([cell('Name', label), cell('Alex Sample'), cell('Date', label), cell('24 Dec 2026')]), row([cell('Delivery', label), cell(para(check(true, 'by truck') + check(false, 'pick up')), '<w:gridSpan w:val="3"/>')]), row([cell('Remarks', label), cell(para('') + para(''), '<w:gridSpan w:val="3"/>')])], [1500, 3200, 1200, 3100])
    + styled('Heading2', 'Hours by month', '<w:numPr><w:ilvl w:val="0"/><w:numId w:val="0"/></w:numPr>') + table([row(['Person', ...months, 'Year'].map((text) => cell(text)), '<w:tblHeader/>'), ...['Workshop', 'Montage', 'Office'].map((name, at) => row([cell(name), ...months.map((_month, index) => cell(String(120 + at * 9 + index * 3))), cell(String(1700 + at * 100))]))], [1100, ...months.map(() => 640), 700], '<w:tblStyle w:val="GridBlue"/><w:tblLook w:val="0420"/>') + `<w:sectPr>${PAGE}</w:sectPr>`);
}

/** What a new Office file with a password looks like from outside: the old container with the locked package in it. */
function locked(): Uint8Array<ArrayBuffer> {
  const bytes = Buffer.alloc(4_096);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  bytes.write('EncryptedPackage', 1_024, 'utf16le');
  return own(bytes);
}

const long = (): Uint8Array<ArrayBuffer> => word(Array.from({ length: 41_000 }, (_none, index) => para(`Line ${index + 1} of a very long document.`)).join('') + `<w:sectPr>${PAGE}</w:sectPr>`);

let made: MadeFile[] | undefined;
export function files(): MadeFile[] {
  const whole = letter();
  return made ??= [
    { name: 'Offer letter.docx', mime: MIME, bytes: whole }, { name: 'CV.docx', mime: MIME, bytes: cv() }, { name: 'Contract with everything.docx', mime: MIME, bytes: contract() }, { name: 'Order form.docx', mime: MIME, bytes: form() },
    { name: 'Very long.docx', mime: MIME, bytes: long() }, { name: 'Damaged.docx', mime: MIME, bytes: whole.slice(0, whole.length - 900) }, { name: 'Protected.docx', mime: MIME, bytes: locked() },
  ];
}
