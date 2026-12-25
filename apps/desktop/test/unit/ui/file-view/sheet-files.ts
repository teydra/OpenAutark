// The tables the sheet view is tried on, made by hand (24.12.2026): an ordinary budget, one workbook with everything in it, an
// OpenDocument table, lists as text, a very long one, and the ones that cannot be shown. The unit test and the pictures of the
// lab use the same bytes, so what a person sees there is what the test counts.
// Owns: small writers for .xlsx and .ods, and files(). Never: a real person's, customer's or company's words or numbers.

import { zip, type FixtureEntry } from '../../files/office-fixture.ts';
import { png } from './mail-files.ts';

type Bytes = Uint8Array<ArrayBuffer>;
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const MAIN = 'xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main"';
const HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>';
export const utf8 = (text: string): Bytes => new TextEncoder().encode(text);
const packed = (entries: FixtureEntry[]): Bytes => new Uint8Array(zip(entries)) as Bytes;
const escaped = (text: string): string => text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');

/** The day as Excel counts it. */
export const day = (year: number, month: number, date: number): number => Date.UTC(year, month - 1, date) / 86_400_000 + 25_569;

// ---- how cells look

const FORMATS = ['#,##0.00\\ "€";[Red]\\-#,##0.00\\ "€"', 'dd/mm/yyyy', '[$-407]dddd, d. mmmm yyyy', '#,##0.00_);[Red](#,##0.00)', '0.0%', 'dd/mm/yyyy hh:mm', '[h]:mm', '"No. "000', '[$-409]mmm d, yyyy'];
const format = (code: string): number => 164 + FORMATS.indexOf(code);
const FONTS = ['', '<b/>', '<b/><color rgb="FFFFFFFF"/>', '<b/><sz val="18"/><color rgb="FF1F3864"/>', '<color rgb="FFC00000"/>', '<i/><color rgb="FF808080"/>', '<u/><color theme="10"/>', '<color rgb="FFFFFF00"/>', '<strike/>', '<b/><color rgb="FF9C5700"/>'];
const FILLS = ['', '', 'FF1F3864', 'FFFFF2CC', 'FFE2EFDA', 'theme="4" tint="0.7999"', 'FFFF0000', 'FF000000', 'FFFFFFFF'];
const BORDERS = ['', 'thin', 'medium'];
interface Xf { num?: number; font?: number; fill?: number; border?: number; align?: string }
const LOOKS: Record<string, Xf> = {
  plain: {}, title: { font: 3, align: 'horizontal="center" vertical="center"' }, head: { font: 2, fill: 2, border: 1, align: 'horizontal="center"' }, date: { num: format('dd/mm/yyyy') }, short: { num: 14 },
  long: { num: format('[$-407]dddd, d. mmmm yyyy') }, money: { num: format(FORMATS[0]) }, brackets: { num: format(FORMATS[3]) }, share: { num: format('0.0%') }, whole: { num: 3 },
  stamp: { num: format('dd/mm/yyyy hh:mm') }, hours: { num: format('[h]:mm') }, clock: { num: 20 }, number: { num: format('"No. "000') }, english: { num: format(FORMATS[8]) }, power: { num: 11 }, text: { num: 49 },
  total: { num: format(FORMATS[0]), font: 1, fill: 3, border: 2 }, bold: { font: 1 }, red: { font: 4 }, grey: { font: 5 }, link: { font: 6 }, yellow: { font: 7 }, gone: { font: 8 },
  wrap: { align: 'wrapText="1" vertical="top"' }, up: { fill: 5, font: 1, align: 'textRotation="90" horizontal="center" vertical="center"' }, pale: { fill: 3 }, green: { fill: 4 }, theme: { fill: 5 }, loud: { fill: 6, font: 1 }, black: { fill: 7, font: 2 },
  white: { fill: 8 }, warm: { fill: 3, font: 9 }, boxed: { border: 1 }, right: { align: 'horizontal="right"' }, inset: { align: 'indent="2"' },
};
const NAMES = Object.keys(LOOKS);

function stylesXml(): string {
  const all = (tag: string, items: string[]): string => `<${tag} count="${items.length}">${items.join('')}</${tag}>`;
  const side = (name: string, kind: string): string => (kind ? `<${name} style="${kind}"><color ${kind === 'thin' ? 'rgb="FFBFBFBF"' : 'auto="1"'}/></${name}>` : `<${name}/>`);
  const fill = (color: string, at: number): string => (color ? `<fill><patternFill patternType="solid"><fgColor ${color.startsWith('theme') ? color : `rgb="${color}"`}/><bgColor indexed="64"/></patternFill></fill>` : `<fill><patternFill patternType="${at ? 'gray125' : 'none'}"/></fill>`);
  const xf = ({ num = 0, font = 0, fill: ground = 0, border = 0, align }: Xf): string => `<xf numFmtId="${num}" fontId="${font}" fillId="${ground}" borderId="${border}" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyBorder="1"${align ? ` applyAlignment="1"><alignment ${align}/></xf>` : '/>'}`;
  return `${HEAD}<styleSheet ${MAIN}>${all('numFmts', FORMATS.map((code) => `<numFmt numFmtId="${format(code)}" formatCode="${escaped(code)}"/>`))}`
    + all('fonts', FONTS.map((font) => `<font>${font}${font.includes('<sz') ? '' : '<sz val="11"/>'}<name val="Calibri"/></font>`)) + all('fills', FILLS.map(fill))
    + all('borders', BORDERS.map((kind) => `<border>${side('left', kind === 'medium' ? '' : kind)}${side('right', kind === 'medium' ? '' : kind)}${side('top', kind)}${side('bottom', kind)}<diagonal/></border>`))
    + `<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>${all('cellXfs', NAMES.map((name) => xf(LOOKS[name])))}</styleSheet>`;
}
const THEME = `${HEAD}<a:theme xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" name="Office"><a:themeElements><a:clrScheme name="Office"><a:dk1><a:sysClr val="windowText" lastClr="000000"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1>${[['dk2', '44546A'], ['lt2', 'E7E6E6'], ['accent1', '4472C4'], ['accent2', 'ED7D31'], ['accent3', 'A5A5A5'], ['accent4', 'FFC000'], ['accent5', '5B9BD5'], ['accent6', '70AD47'], ['hlink', '0563C1'], ['folHlink', '954F72']].map(([name, hex]) => `<a:${name}><a:srgbClr val="${hex}"/></a:${name}>`).join('')}</a:clrScheme></a:themeElements></a:theme>`;

// ---- a writer for workbooks

/** `v` with a look; `f` is its formula (without `v` nothing is stored); `error` and `rich` are written as they stand. */
interface Made { iso?: string; v?: string | number | boolean; s?: string; f?: string; error?: string; rich?: string }
type Value = Made | string | number | boolean | undefined;
interface MadeRow { cells: Value[]; attrs?: string }
interface MadeSheet { name: string; rows: (MadeRow | Value[])[]; cols?: string; view?: string; after?: string; state?: string; rels?: [type: string, target: string, external?: boolean][]; chart?: boolean }
interface MadeBook { sheets: MadeSheet[]; active?: number; calendar1904?: boolean; recount?: boolean; parts?: FixtureEntry[] }

export const letters = (col: number): string => (col < 26 ? '' : letters(Math.floor(col / 26) - 1)) + String.fromCharCode(65 + (col % 26));
const relsXml = (rels: [string, string, boolean?][]): string => `${HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${rels.map(([type, target, external], at) => `<Relationship Id="rId${at + 1}" Type="${REL}/${type}" Target="${escaped(target)}"${external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

export function workbook({ sheets, active = 0, calendar1904, recount, parts = [] }: MadeBook): Bytes {
  const words = new Map<string, number>();
  const word = (xml: string): number => words.get(xml) ?? (words.set(xml, words.size), words.size - 1);
  const cell = (value: Value, row: number, col: number): string => {
    if (value === undefined) return '';
    const { v, s, f, error, rich, iso }: Made = typeof value === 'object' ? value : { v: value };
    const start = `<c r="${letters(col)}${row}"${s ? ` s="${NAMES.indexOf(s)}"` : ''}`;
    if (iso) return `${start} t="d"><v>${escaped(iso)}</v></c>`;
    if (rich) return `${start} t="s"><v>${word(rich)}</v></c>`;
    const formula = f === undefined ? '' : `<f>${escaped(f)}</f>`;
    if (error) return `${start} t="e">${formula}<v>${error}</v></c>`;
    if (v === undefined) return formula ? `${start}>${formula}</c>` : `${start}/>`;
    if (typeof v === 'boolean') return `${start} t="b">${formula}<v>${v ? 1 : 0}</v></c>`;
    if (typeof v === 'number') return `${start}>${formula}<v>${v}</v></c>`;
    return f === undefined ? `${start} t="s"><v>${word(`<t xml:space="preserve">${escaped(v)}</t>`)}</v></c>` : `${start} t="str">${formula}<v>${escaped(v)}</v></c>`;
  };
  const sheetXml = ({ rows, cols, view, after }: MadeSheet): string => `${HEAD}<worksheet ${MAIN} xmlns:r="${REL}"><sheetViews>${view ?? '<sheetView workbookViewId="0"/>'}</sheetViews><sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>`
    + rows.map((row, at) => { const { cells, attrs = '' } = Array.isArray(row) ? { cells: row } : row; return `<row r="${at + 1}"${attrs && ` ${attrs}`}>${cells.map((value, col) => cell(value, at + 1, col)).join('')}</row>`; }).join('') + `</sheetData>${after ?? ''}</worksheet>`;
  const written = sheets.map((sheet) => (sheet.chart ? `${HEAD}<chartsheet ${MAIN}/>` : sheetXml(sheet)));
  const rels: [string, string][] = [...sheets.map((sheet, at): [string, string] => [sheet.chart ? 'chartsheet' : 'worksheet', `worksheets/sheet${at + 1}.xml`]), ['styles', 'styles.xml'], ['theme', 'theme/theme1.xml'], ['sharedStrings', 'sharedStrings.xml']];
  return packed([
    { name: '[Content_Types].xml', data: `${HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/></Types>` },
    { name: '_rels/.rels', data: relsXml([['officeDocument', 'xl/workbook.xml']]) },
    { name: 'xl/workbook.xml', data: `${HEAD}<workbook ${MAIN} xmlns:r="${REL}"><workbookPr${calendar1904 ? ' date1904="1"' : ''}/><bookViews><workbookView activeTab="${active}"/></bookViews><sheets>${sheets.map(({ name, state }, at) => `<sheet name="${escaped(name)}" sheetId="${at + 1}"${state ? ` state="${state}"` : ''} r:id="rId${at + 1}"/>`).join('')}</sheets>${recount ? '<calcPr calcId="0" fullCalcOnLoad="1"/>' : ''}</workbook>` },
    { name: 'xl/_rels/workbook.xml.rels', data: relsXml(rels) },
    { name: 'xl/styles.xml', data: stylesXml() }, { name: 'xl/theme/theme1.xml', data: THEME },
    { name: 'xl/sharedStrings.xml', data: `${HEAD}<sst ${MAIN}>${[...words.keys()].map((xml) => `<si>${xml}</si>`).join('')}</sst>` },
    ...written.map((data, at) => ({ name: `xl/worksheets/sheet${at + 1}.xml`, data })),
    ...sheets.flatMap(({ rels: own }, at) => (own ? [{ name: `xl/worksheets/_rels/sheet${at + 1}.xml.rels`, data: relsXml(own) }] : [])),
    ...parts,
  ]);
}

const col = (from: number, to: number, width: number, more = ''): string => `<col min="${from}" max="${to}" width="${width}" customWidth="1"${more}/>`;
const frozen = (rows: number, columns: number): string => `<sheetView workbookViewId="0"><pane${columns ? ` xSplit="${columns}"` : ''}${rows ? ` ySplit="${rows}"` : ''} topLeftCell="${letters(columns)}${rows + 1}" state="frozen"/></sheetView>`;

// ---- the workbooks

const ITEMS = ['Hall rent', 'Drinks for the summer party', 'New balls', 'Membership fees', 'Printer paper', 'Travel to the tournament', 'Insurance', 'Donation'];

/** What people send most: a title across, a head that stays, dates, money, a hidden row and column, a sum. */
export const budget = (): Bytes => workbook({
  active: 0,
  sheets: [
    {
      name: 'Budget', view: frozen(3, 1), cols: col(1, 1, 12) + col(2, 2, 26) + col(3, 3, 14) + col(4, 4, 9) + col(5, 5, 8) + col(6, 6, 10, ' hidden="1"') + col(7, 7, 38),
      after: '<mergeCells count="1"><mergeCell ref="A1:G1"/></mergeCells>',
      rows: [
        { cells: [{ v: 'Club budget 2026', s: 'title' }], attrs: 'ht="30" customHeight="1"' },
        ['As of', { v: day(2026, 12, 24), s: 'long' }],
        ['Date', 'Item', 'Amount', 'Share', 'Paid', 'Account', 'Remark'].map((v) => ({ v, s: 'head' })),
        ...Array.from({ length: 45 }, (_, at): MadeRow => ({
          cells: [{ v: day(2026, 1, 5 + at * 7), s: 'date' }, ITEMS[at % 8], { v: at % 8 === 3 || at % 8 === 7 ? 1250.5 + at : -(42.9 + at * 13.35), s: 'money' }, { v: 0.0125 * (at % 7), s: 'share' }, at % 3 !== 0, 4000 + at, at === 5 ? 'Two buses for the under-twelves, the driver wants to be paid in cash on the day itself' : at % 9 === 2 ? { v: 'to be checked', s: 'grey' } : undefined],
          ...(at === 4 ? { attrs: 'hidden="1"' } : {}),
        })),
        [{ v: 'Total', s: 'total' }, { s: 'total' }, { v: -8432.15, f: 'SUM(C4:C48)', s: 'total' }, { s: 'total' }, { s: 'total' }, { s: 'total' }, { s: 'total' }],
      ],
    },
    { name: 'Sums', rows: [['Income', { v: 14230.5, f: 'SUMIF(Budget!C4:C48,">0")', s: 'money' }], ['Spent', { v: -22662.65, f: 'SUMIF(Budget!C4:C48,"<0")', s: 'money' }], ['Not worked out', { f: 'SUM(A1:A9)' }], ['Text by formula', { v: 'ok & <fine>', f: 'IF(1,"ok")' }], ['Broken', { error: '#DIV/0!', f: '1/0' }], ['Total', { v: true, f: '1=1' }]] },
    { name: 'Old plan', state: 'hidden', rows: [['Nobody should see this first']] },
  ],
});

const NOTES = `${HEAD}<comments ${MAIN}><authors><author>A member</author></authors><commentList><comment ref="B2" authorId="0"><text><r><t>Asked twice, </t></r><r><t>no answer yet.</t></r></text></comment></commentList></comments>`;
const TABLE = `${HEAD}<table ${MAIN} id="1" name="Prices" displayName="Prices" ref="A1:C7" headerRowCount="1"><autoFilter ref="A1:C7"/><tableColumns count="3"><tableColumn id="1" name="Artikel"/><tableColumn id="2" name="Menge"/><tableColumn id="3" name="Preis"/></tableColumns><tableStyleInfo name="TableStyleMedium2" showRowStripes="1"/></table>`;
const spot = (tag: string, column: number, row: number): string => `<xdr:${tag}><xdr:col>${column}</xdr:col><xdr:colOff>0</xdr:colOff><xdr:row>${row}</xdr:row><xdr:rowOff>0</xdr:rowOff></xdr:${tag}>`;
const DRAWING = `${HEAD}<xdr:wsDr xmlns:xdr="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}">`
  + `<xdr:twoCellAnchor>${spot('from', 0, 2)}${spot('to', 3, 8)}<xdr:pic><xdr:nvPicPr><xdr:cNvPr id="2" name="Logo"/><xdr:cNvPicPr/></xdr:nvPicPr><xdr:blipFill><a:blip r:embed="rId1"/></xdr:blipFill><xdr:spPr/></xdr:pic><xdr:clientData/></xdr:twoCellAnchor>`
  + `<xdr:twoCellAnchor>${spot('from', 0, 10)}${spot('to', 3, 14)}<xdr:sp><xdr:nvSpPr><xdr:cNvPr id="3" name="Hint"/><xdr:cNvSpPr txBox="1"/></xdr:nvSpPr><xdr:spPr/><xdr:txBody><a:bodyPr/><a:p><a:r><a:t>Please return </a:t></a:r><a:r><a:t>by Friday.</a:t></a:r></a:p><a:p><a:r><a:t>Thank you!</a:t></a:r></a:p></xdr:txBody></xdr:sp><xdr:clientData/></xdr:twoCellAnchor>`
  + `<xdr:twoCellAnchor>${spot('from', 5, 2)}${spot('to', 9, 12)}<xdr:graphicFrame><xdr:nvGraphicFramePr><xdr:cNvPr id="4" name="Chart"/><xdr:cNvGraphicFramePr/></xdr:nvGraphicFramePr><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/chart"><c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="rId2"/></a:graphicData></a:graphic></xdr:graphicFrame><xdr:clientData/></xdr:twoCellAnchor></xdr:wsDr>`;
export const PICTURE = png(180, 120, [[30, 90, 150], [240, 200, 60], [30, 90, 150]]);

/** Whatever else a workbook may hold. */
export const everything = (): Bytes => workbook({
  active: 1,
  sheets: [
    {
      name: 'Überblick', cols: col(1, 1, 5) + col(2, 2, 20) + col(3, 3, 24) + col(4, 6, 13),
      after: '<mergeCells count="2"><mergeCell ref="A2:A6"/><mergeCell ref="D8:F9"/></mergeCells><hyperlinks><hyperlink ref="C2" r:id="rId2"/><hyperlink ref="C3" r:id="rId3"/></hyperlinks>',
      rels: [['comments', '../comments1.xml'], ['hyperlink', 'https://example.org/verein?a=1&b=2', true], ['hyperlink', 'javascript:alert(1)', true]],
      rows: [
        [undefined, { v: 'Größe & Maß', s: 'bold' }, { v: 'Straße', s: 'bold' }, { v: 'Dark blue', s: 'head' }, { v: 'Pale', s: 'pale' }, { v: 'Theme', s: 'theme' }],
        [{ v: 'Gruppe A', s: 'up' }, 'Remark here', { v: 'Our page', s: 'link' }, { v: 'Yellow words', s: 'yellow' }, { v: 'Red words', s: 'red' }, { v: 'Warm', s: 'warm' }],
        [{ s: 'up' }, 'Bad link', { v: 'Not a page', s: 'link' }, { v: 'Loud', s: 'loud' }, { v: 'Black', s: 'black' }, { v: 'White', s: 'white' }],
        [{ s: 'up' }, 'Linked by formula', { v: 'Search', f: 'HYPERLINK("https://example.org/search","Search")' }, { v: 'Green', s: 'green' }, { v: 'Gone', s: 'gone' }, { v: 'Framed', s: 'boxed' }],
        [{ s: 'up' }, { v: 'This text is wrapped inside its cell and needs several lines.', s: 'wrap' }, { rich: '<r><t xml:space="preserve">Two </t></r><r><rPr><b/></rPr><t>parts</t></r><rPh sb="0" eb="1"><t>spoken</t></rPh>' }, { v: 'Right', s: 'right' }, { v: 'Inset', s: 'inset' }],
        [{ s: 'up' }, 'This long text runs on over the empty cells beside it, as it does on a computer'],
        [undefined, 'This long text is cut by its neighbour', 'Neighbour'],
        [undefined, 'Two lines:\nabove and below', undefined, { v: 'Merged over three columns and two rows', s: 'pale' }, { s: 'pale' }, { s: 'pale' }],
      ],
    },
    { name: 'Preisliste', cols: col(1, 1, 22) + col(2, 3, 12), after: '<tableParts count="1"><tablePart r:id="rId1"/></tableParts>', rels: [['table', '../tables/table1.xml']], rows: [['Artikel', 'Menge', 'Preis'], ...['Äpfel', 'Birnen', 'Kürbis', 'Möhren', 'Nüsse', 'Öl'].map((name, at): Value[] => [name, 12 + at * 7, { v: 1.2 + at * 0.85, s: 'money' }])] },
    { name: 'Bild & Text', rows: [['The picture stands below']], after: '<drawing r:id="rId1"/>', rels: [['drawing', '../drawings/drawing1.xml']] },
    { name: 'Diagramm', rows: [], chart: true },
    {
      name: 'Formate', cols: col(1, 1, 24) + col(2, 2, 32),
      rows: ([['Short date', 46380, 'short'], ['Date and time', 46380.75, 'stamp'], ['Long date', 46380, 'long'], ['English date', 46380, 'english'], ['Time', 0.5625, 'clock'], ['Hours', 1.5, 'hours'], ['Thousands', 1234567, 'whole'], ['Minus in brackets', -1234.5, 'brackets'], ['Percent', 0.1234, 'share'], ['Own words', 7, 'number'], ['Power', 12345678, 'power'], ['Kept as text', '007', 'text'], ['Too long to store', 0.1 + 0.2, 'plain'], ['Very large', 123456789012345680, 'plain']] as const).map(([name, v, s]): Value[] => [name, { v, s }]),
    },
  ],
  parts: [
    { name: 'xl/comments1.xml', data: NOTES }, { name: 'xl/tables/table1.xml', data: TABLE }, { name: 'xl/drawings/drawing1.xml', data: DRAWING },
    { name: 'xl/drawings/_rels/drawing1.xml.rels', data: relsXml([['image', '../media/image1.png'], ['chart', '../charts/chart1.xml']]) }, { name: 'xl/media/image1.png', data: Buffer.from(PICTURE), store: true },
  ],
});

/** 100,000 rows of six columns: what an export from a program looks like. */
export const long = (rows = 100_000): Bytes => workbook({
  sheets: [{ name: 'Readings', view: frozen(1, 0), cols: col(1, 1, 10) + col(2, 2, 17) + col(3, 5, 11) + col(6, 6, 20), rows: [['Number', 'When', 'Inside', 'Outside', 'Open', 'Place'].map((v) => ({ v, s: 'head' })), ...Array.from({ length: rows - 1 }, (_, at): Value[] => [at + 1, { v: 46023 + at / 288, s: 'stamp' }, 18 + (at % 50) / 10, (at % 370) / 10 - 9, at % 5 === 0, ITEMS[at % 8]])] }],
});

// ---- OpenDocument

const ODS = ['office', 'table', 'text', 'style', 'number', 'draw', 'config'].map((name) => `xmlns:${name}="urn:oasis:names:tc:opendocument:xmlns:${name === 'number' ? 'datastyle' : name === 'draw' ? 'drawing' : name}:1.0"`).join(' ')
  + ' xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/"';
const said = (value: string, words: string, style = ''): string => `<table:table-cell${style && ` table:style-name="${style}"`} ${value}><text:p>${words}</text:p></table:table-cell>`;
const TEXT = 'office:value-type="string"';
const euro = (value: number, words: string): string => said(`office:value-type="currency" office:currency="EUR" office:value="${value}"`, words, 'money');

const ODS_CONTENT = `${HEAD}<office:document-content ${ODS}><office:automatic-styles>
<style:style style:name="wide" style:family="table-column"><style:table-column-properties style:column-width="5cm"/></style:style><style:style style:name="narrow" style:family="table-column"><style:table-column-properties style:column-width="2.5cm"/></style:style>
<style:style style:name="tall" style:family="table-row"><style:table-row-properties style:row-height="1cm" style:use-optimal-row-height="false"/></style:style><style:style style:name="off" style:family="table"><style:table-properties table:display="false"/></style:style>
<number:currency-style style:name="plus"><number:number/></number:currency-style><number:currency-style style:name="euro"><style:text-properties fo:color="#ff0000"/><number:number/><style:map style:condition="value()&gt;=0" style:apply-style-name="plus"/></number:currency-style>
<style:style style:name="head" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties fo:background-color="#1f3864" fo:border="0.74pt solid #000000"/><style:paragraph-properties fo:text-align="center"/><style:text-properties fo:color="#ffffff" fo:font-weight="bold" fo:font-size="12pt"/></style:style>
<style:style style:name="money" style:family="table-cell" style:parent-style-name="Default" style:data-style-name="euro"/><style:style style:name="wrap" style:family="table-cell" style:parent-style-name="Default"><style:table-cell-properties fo:wrap-option="wrap"/></style:style>
</office:automatic-styles><office:body><office:spreadsheet>
<table:table table:name="Reise"><table:table-column table:style-name="wide"/><table:table-column table:style-name="narrow" table:number-columns-repeated="2"/><table:table-column table:style-name="narrow" table:visibility="collapse"/><table:table-column table:style-name="wide"/><table:table-column table:number-columns-repeated="16379"/>
<table:table-header-rows><table:table-row table:style-name="tall">${['Station', 'Datum', 'Kosten', 'Intern', 'Notiz'].map((name) => said(TEXT, name, 'head')).join('')}<table:table-cell table:number-columns-repeated="16379"/></table:table-row></table:table-header-rows>
<table:table-row>${said(TEXT, 'Köln')}${said('office:value-type="date" office:date-value="2026-07-03"', '03.07.26')}${euro(129.5, '129,50 €')}${said('office:value-type="float" office:value="1"', '1')}${said(TEXT, '<text:a xlink:href="https://example.org/hotel">Hotel</text:a><text:s text:c="2"/>am Fluss')}</table:table-row>
<table:table-row>${said(TEXT, 'Rückgabe')}${said('office:value-type="date" office:date-value="2026-07-05T14:30:00"', '05.07.26 14:30')}${euro(-40, '-40,00 €')}<table:table-cell/><table:table-cell ${TEXT} table:style-name="wrap"><office:annotation><dc:date>2026-07-05T00:00:00</dc:date><text:p>Per Karte bezahlt</text:p></office:annotation><text:p>Pfand zurück,</text:p><text:p>zweite Zeile</text:p></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="3">${said(TEXT, 'Fahrkarte')}<table:table-cell office:value-type="percentage" office:value="0.5"/>${euro(19, '19,00 €')}</table:table-row>
<table:table-row table:visibility="collapse">${said(TEXT, 'Versteckt')}</table:table-row>
<table:table-row>${`<table:table-cell ${TEXT} table:number-columns-spanned="3" table:number-rows-spanned="1"><text:p>Zusammen über drei Spalten</text:p></table:table-cell><table:covered-table-cell table:number-columns-repeated="2"/>`}</table:table-row>
<table:table-row><table:table-cell table:formula="of:=SUM([.C2:.C6])" office:value-type="float"/><table:table-cell><draw:frame svg:width="3cm" svg:height="2cm" svg:x="0cm" svg:y="0cm"><draw:image xlink:href="Pictures/one.png"/></draw:frame></table:table-cell></table:table-row>
<table:table-row table:number-rows-repeated="1048566"><table:table-cell table:number-columns-repeated="16384"/></table:table-row></table:table>
<table:table table:name="Zweite"><table:table-column/><table:table-row>${said('office:value-type="float" office:value="1234.5"', '1.234,5')}</table:table-row></table:table>
<table:table table:name="Alt" table:style-name="off"><table:table-column/><table:table-row>${said(TEXT, 'alt')}</table:table-row></table:table>
</office:spreadsheet></office:body></office:document-content>`;
const item = (name: string, value: string | number): string => `<config:config-item config:name="${name}">${value}</config:config-item>`;
const ODS_SETTINGS = `${HEAD}<office:document-settings ${ODS}><office:settings><config:config-item-set config:name="ooo:view-settings"><config:config-item-map-indexed config:name="Views"><config:config-item-map-entry>${item('ViewId', 'view1')}<config:config-item-map-named config:name="Tables"><config:config-item-map-entry config:name="Reise">${item('HorizontalSplitMode', 0) + item('VerticalSplitMode', 2) + item('HorizontalSplitPosition', 0) + item('VerticalSplitPosition', 1) + item('ShowGrid', 'true')}</config:config-item-map-entry></config:config-item-map-named>${item('ActiveTable', 'Reise')}</config:config-item-map-entry></config:config-item-map-indexed></config:config-item-set></office:settings></office:document-settings>`;
const manifest = (inside: string): string => `${HEAD}<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml">${inside}</manifest:file-entry></manifest:manifest>`;
const ODS_KIND = { name: 'mimetype', data: 'application/vnd.oasis.opendocument.spreadsheet', store: true };

export const trip = (): Bytes => packed([ODS_KIND, { name: 'content.xml', data: ODS_CONTENT }, { name: 'settings.xml', data: ODS_SETTINGS }, { name: 'META-INF/manifest.xml', data: manifest('') }, { name: 'Pictures/one.png', data: Buffer.from(PICTURE), store: true }]);
export const lockedOds = (): Bytes => packed([ODS_KIND, { name: 'content.xml', data: Buffer.from([1, 2, 3, 4]) }, { name: 'META-INF/manifest.xml', data: manifest('<manifest:encryption-data/>') }]);

// ---- lists as text, and what cannot be shown

/** Text the way an older Windows program writes it. */
export const latin = (text: string): Bytes => Uint8Array.from(text, (letter) => (letter === '€' ? 0x80 : letter.charCodeAt(0)));
export const members = (): Bytes => latin(['Nr.;Name;Telefon;Beitrag;Bemerkung', '007;Müller;+43 660 0000000;1.000,50;"zahlt jährlich; per Rechnung"', '008;Größl;0660/0000001;-20,00;"erste Zeile\r\nzweite Zeile"', '009;"Der ""Neue""";;€ 15;'].join('\r\n'));
const orders = (rows: number): Bytes => utf8(['id,date,item,amount', ...Array.from({ length: rows }, (_, at) => `${String(at + 1).padStart(6, '0')},2026-${String(1 + (at % 12)).padStart(2, '0')}-${String(1 + (at % 28)).padStart(2, '0')},${ITEMS[at % 8]},${(at * 1.25).toFixed(2)}`)].join('\n'));

/** The old container with a locked workbook inside. */
export const locked = (): Bytes => {
  const bytes = new Uint8Array(1536);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  bytes.set(new Uint8Array(Buffer.from('EncryptedPackage', 'utf16le')), 1024);
  return bytes;
};
export const damaged = (): Bytes => budget().slice(0, 1800);

export function files(): { name: string; mime: string; bytes: Uint8Array }[] {
  const XLSX = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  return [
    { name: 'Club budget 2026.xlsx', mime: XLSX, bytes: budget() },
    { name: 'Everything at once.xlsx', mime: XLSX, bytes: everything() },
    { name: 'Readings.xlsx', mime: XLSX, bytes: long() },
    { name: 'Reise.ods', mime: 'application/vnd.oasis.opendocument.spreadsheet', bytes: trip() },
    { name: 'Mitglieder.csv', mime: 'text/csv', bytes: members() },
    { name: 'orders.csv', mime: 'text/csv', bytes: orders(5_000) },
    { name: 'stock.tsv', mime: 'text/tab-separated-values', bytes: utf8('Item\tShelf\tLeft\nBolts, small\tA-01\t0120\nNuts\tA-02\t85\n') },
    { name: 'Locked.xlsx', mime: XLSX, bytes: locked() },
    { name: 'Damaged.xlsx', mime: XLSX, bytes: damaged() },
  ];
}
