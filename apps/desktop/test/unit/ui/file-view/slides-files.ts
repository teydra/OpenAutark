// Presentations made for the test of the slides view and for the lab that photographs it: a quarterly review as an office would
// write it, one deck that holds everything the reader knows, a tall one, one of the OpenDocument kind (slides-odp.ts), and the
// ones that must be refused or cut: damaged, protected, very long. All names and numbers in them are made up.
// Owns: these files, and `deck` to make another. Never: writes one to the disk.

import { zip, type FixtureEntry } from '../../files/office-fixture.ts';
import { everythingOdp, lockedOdp } from './slides-odp.ts';
import { png } from './word-files.ts';

export interface MadeFile { name: string; mime: string; bytes: Uint8Array<ArrayBuffer> }

const PPTX = 'application/vnd.openxmlformats-officedocument.presentationml.presentation';
const ODP = 'application/vnd.oasis.opendocument.presentation';
const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const NS = `xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:r="${REL}" xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" xmlns:p14="http://schemas.microsoft.com/office/powerpoint/2010/main"`;
const EMU = 12_700;

const own = (buffer: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(buffer) as Uint8Array<ArrayBuffer>;
const esc = (text: string): string => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('"', '&quot;');

const PHOTO = png(480, 270, (x, y) => (Math.hypot(x - 380, y - 60) < 34 ? [250, 220, 120, 255] : y > 180 + 24 * Math.sin(x / 40) ? [60, 120, 90, 255] : y > 150 + 30 * Math.sin(x / 70 + 2) ? [110, 150, 160, 255] : [150 + y / 3, 190 + y / 5, 235, 255]));
const LOGO = png(160, 160, (x, y) => (Math.hypot(x - 80, y - 80) < 76 && Math.hypot(x - 80, y - 80) > 44 ? [15, 110, 120, 255] : [0, 0, 0, 0]));

// ---- the pieces of a slide; lengths in points

/** Letters of one look: `attrs` as a:rPr has them, `inside` its elements. */
export const r = (text: string, attrs = '', inside = ''): string => `<a:r><a:rPr lang="en-GB"${attrs && ` ${attrs}`}>${inside}</a:rPr><a:t>${esc(text)}</a:t></a:r>`;
export const p = (inside: string, attrs = '', more = ''): string => `<a:p><a:pPr${attrs && ` ${attrs}`}>${more}</a:pPr>${inside.startsWith('<') ? inside : r(inside)}</a:p>`;
export const color = (name: string, change = ''): string => (/^[0-9A-F]{6}$/.test(name) ? `<a:srgbClr val="${name}">${change}</a:srgbClr>` : `<a:schemeClr val="${name}">${change}</a:schemeClr>`);
export const solid = (name: string, change = ''): string => `<a:solidFill>${color(name, change)}</a:solidFill>`;
const xfrm = (x: number, y: number, w: number, h: number, attrs = '', more = ''): string => `<a:xfrm${attrs && ` ${attrs}`}><a:off x="${x * EMU}" y="${y * EMU}"/><a:ext cx="${w * EMU}" cy="${h * EMU}"/>${more}</a:xfrm>`;
const words = (paragraphs: string[], body = '<a:bodyPr/>', list = ''): string => `<p:txBody>${body}<a:lstStyle>${list}</a:lstStyle>${paragraphs.map((one) => (one.startsWith('<') ? one : p(one))).join('')}</p:txBody>`;

/** A placeholder; without `place` it lies where its layout or master says. */
export const holder = (type: string, idx: string, paragraphs: string[], place = '', body?: string, list?: string): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="2" name="x"/><p:cNvSpPr/><p:nvPr><p:ph${type && ` type="${type}"`}${idx && ` idx="${idx}"`}/></p:nvPr></p:nvSpPr><p:spPr>${place}</p:spPr>${words(paragraphs, body, list)}</p:sp>`;

interface Look { fill?: string; line?: string; style?: string; body?: string; attrs?: string; more?: string }
export const shape = (form: string, [x, y, w, h]: [number, number, number, number], paragraphs: string[] = [], look: Look = {}): string =>
  `<p:sp><p:nvSpPr><p:cNvPr id="3" name="x"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(x, y, w, h, look.attrs)}<a:prstGeom prst="${form}"><a:avLst/></a:prstGeom>${look.fill ?? ''}${look.line ?? ''}${look.more ?? ''}</p:spPr>${look.style ?? ''}${paragraphs.length ? words(paragraphs, look.body) : ''}</p:sp>`;
export const picture = (id: string, [x, y, w, h]: [number, number, number, number], { cut = '', form = 'rect', nv = '', alt = '', attrs = '' } = {}): string =>
  `<p:pic><p:nvPicPr><p:cNvPr id="4" name="x" descr="${esc(alt)}"/><p:cNvPicPr/><p:nvPr>${nv}</p:nvPr></p:nvPicPr><p:blipFill><a:blip r:embed="${id}"/>${cut}<a:stretch><a:fillRect/></a:stretch></p:blipFill><p:spPr>${xfrm(x, y, w, h, attrs)}<a:prstGeom prst="${form}"><a:avLst/></a:prstGeom></p:spPr></p:pic>`;
const frame = ([x, y, w, h]: [number, number, number, number], inside: string): string =>
  `<p:graphicFrame><p:nvGraphicFramePr><p:cNvPr id="5" name="x"/><p:cNvGraphicFramePr/><p:nvPr/></p:nvGraphicFramePr>${xfrm(x, y, w, h).replaceAll('a:xfrm', 'p:xfrm')}<a:graphic><a:graphicData>${inside}</a:graphicData></a:graphic></p:graphicFrame>`;
const chartRef = (id: string): string => `<c:chart xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" r:id="${id}"/>`;
/** The style PowerPoint gives a new shape: its first colour, a thin darker line, white letters. */
const FRESH = `<p:style><a:lnRef idx="2"><a:schemeClr val="accent1"><a:shade val="50000"/></a:schemeClr></a:lnRef><a:fillRef idx="1"><a:schemeClr val="accent1"/></a:fillRef><a:effectRef idx="0"><a:schemeClr val="accent1"/></a:effectRef><a:fontRef idx="minor"><a:schemeClr val="lt1"/></a:fontRef></p:style>`;
const MIDDLE = '<a:bodyPr anchor="ctr"/>';

export function table(widths: number[], height: number, rows: string[][], pr = 'firstRow="1" bandRow="1"'): string {
  const cell = (text: string): string => (text.startsWith('<a:tc') ? text : `<a:tc><a:txBody><a:bodyPr/><a:lstStyle/>${p(text)}</a:txBody><a:tcPr/></a:tc>`);
  return `<a:tbl><a:tblPr ${pr}><a:tableStyleId>{5C22544A-7EE6-4342-B048-85BDC9FD1C3A}</a:tableStyleId></a:tblPr><a:tblGrid>${widths.map((width) => `<a:gridCol w="${width * EMU}"/>`).join('')}</a:tblGrid>${rows.map((row) => `<a:tr h="${height * EMU}">${row.map(cell).join('')}</a:tr>`).join('')}</a:tbl>`;
}

export function chart(kind: string, labels: string[], series: [name: string, values: (number | null)[]][], inside = '', title = ''): string {
  const points = (list: (string | number | null)[]): string => `<c:ptCount val="${list.length}"/>${list.map((one, at) => (one === null ? '' : `<c:pt idx="${at}"><c:v>${typeof one === 'string' ? esc(one) : one}</c:v></c:pt>`)).join('')}`;
  const all = series.map(([name, values], at) => `<c:ser><c:idx val="${at}"/><c:tx><c:strRef><c:f>S!$B$1</c:f><c:strCache>${points([name])}</c:strCache></c:strRef></c:tx><c:cat><c:strRef><c:f>S!$A$2</c:f><c:strCache>${points(labels)}</c:strCache></c:strRef></c:cat><c:val><c:numRef><c:f>S!$B$2</c:f><c:numCache><c:formatCode>General</c:formatCode>${points(values)}</c:numCache></c:numRef></c:val></c:ser>`).join('');
  return `<c:chartSpace xmlns:c="http://schemas.openxmlformats.org/drawingml/2006/chart" ${NS}><c:chart>${title && `<c:title><c:tx><c:rich><a:bodyPr/>${p(title)}</c:rich></c:tx></c:title>`}<c:plotArea><c:layout/><c:${kind}>${inside}${all}</c:${kind}><c:valAx><c:numFmt formatCode="General"/></c:valAx></c:plotArea></c:chart></c:chartSpace>`;
}

// ---- what every deck here stands on: theme, master, four layouts

const THEME = `<a:theme ${NS}><a:themeElements><a:clrScheme name="o"><a:dk1><a:sysClr val="windowText" lastClr="1C2830"/></a:dk1><a:lt1><a:sysClr val="window" lastClr="FFFFFF"/></a:lt1><a:dk2><a:srgbClr val="1F3A4D"/></a:dk2><a:lt2><a:srgbClr val="EEF3F5"/></a:lt2><a:accent1><a:srgbClr val="0F6E78"/></a:accent1><a:accent2><a:srgbClr val="E07A3F"/></a:accent2><a:accent3><a:srgbClr val="8FA7B3"/></a:accent3><a:accent4><a:srgbClr val="F2C14E"/></a:accent4><a:accent5><a:srgbClr val="4C7DB5"/></a:accent5><a:accent6><a:srgbClr val="6FA36A"/></a:accent6><a:hlink><a:srgbClr val="1B6FB5"/></a:hlink><a:folHlink><a:srgbClr val="954F72"/></a:folHlink></a:clrScheme><a:fontScheme name="o"><a:majorFont><a:latin typeface="Georgia"/></a:majorFont><a:minorFont><a:latin typeface="Calibri"/></a:minorFont></a:fontScheme>`
  + `<a:fmtScheme name="o"><a:fillStyleLst>${solid('phClr')}<a:gradFill><a:gsLst><a:gs pos="0">${color('phClr', '<a:tint val="50000"/>')}</a:gs><a:gs pos="100000">${color('phClr')}</a:gs></a:gsLst><a:lin ang="5400000"/></a:gradFill>${solid('phClr')}</a:fillStyleLst><a:lnStyleLst>${[6_350, 12_700, 19_050].map((width) => `<a:ln w="${width}">${solid('phClr')}</a:ln>`).join('')}</a:lnStyleLst><a:effectStyleLst><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst/></a:effectStyle><a:effectStyle><a:effectLst><a:outerShdw blurRad="57150" dist="38100" dir="5400000">${color('000000', '<a:alpha val="50000"/>')}</a:outerShdw></a:effectLst></a:effectStyle></a:effectStyleLst><a:bgFillStyleLst>${solid('phClr')}${solid('phClr')}${solid('phClr')}</a:bgFillStyleLst></a:fmtScheme></a:themeElements></a:theme>`;

const level = (at: number, size: number, left: number, sign: string): string => `<a:lvl${at}pPr marL="${left * EMU}" indent="${-18 * EMU}"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:spcBef><a:spcPts val="${at === 1 ? 1_000 : 500}"/></a:spcBef><a:buClr>${color('accent2')}</a:buClr><a:buFont typeface="Arial"/><a:buChar char="${sign}"/><a:defRPr sz="${size * 100}">${solid('tx1')}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl${at}pPr>`;
const small = (align: string): string => `<a:lvl1pPr algn="${align}"><a:defRPr sz="1200">${solid('tx1', '<a:lumMod val="60000"/><a:lumOff val="40000"/>')}</a:defRPr></a:lvl1pPr>`;
const sheet = (tag: string, inside: string, bg = '', attrs = '', more = ''): string => `<p:${tag} ${NS}${attrs}><p:cSld>${bg && `<p:bg>${bg}</p:bg>`}<p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/></p:nvGrpSpPr><p:grpSpPr/>${inside}</p:spTree></p:cSld>${more}</p:${tag}>`;

/** `w`, `h`: the slide; everything on the master is measured from them, as a program does when it makes a new one. */
function master(w: number, h: number): string {
  const wide = w - 120;
  return sheet('sldMaster', shape('rect', [0, 0, 12, h], [], { fill: solid('accent1') })
    + holder('title', '', ['Click to edit'], xfrm(60, 28, wide, 80), '<a:bodyPr anchor="ctr"><a:normAutofit/></a:bodyPr>') + holder('body', '1', ['Click to edit'], xfrm(60, 124, wide, h - 184), '<a:bodyPr><a:normAutofit/></a:bodyPr>')
    + holder('dt', '2', ['1/1/2026'], xfrm(60, h - 40, 160, 28), MIDDLE, small('l')) + holder('ftr', '3', [], xfrm(w / 2 - 140, h - 40, 280, 28), MIDDLE, small('ctr')) + holder('sldNum', '4', [], xfrm(w - 220, h - 40, 160, 28), MIDDLE, small('r')),
  `<p:bgRef idx="1001">${color('bg1')}</p:bgRef>`, '', `<p:clrMap bg1="lt1" tx1="dk1" bg2="lt2" tx2="dk2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/><p:txStyles><p:titleStyle><a:lvl1pPr algn="l"><a:lnSpc><a:spcPct val="90000"/></a:lnSpc><a:buNone/><a:defRPr sz="4000">${solid('tx2')}<a:latin typeface="+mj-lt"/></a:defRPr></a:lvl1pPr></p:titleStyle><p:bodyStyle>${level(1, 28, 18, '•')}${level(2, 24, 54, '–')}${level(3, 20, 90, '•')}</p:bodyStyle><p:otherStyle><a:lvl1pPr><a:defRPr sz="1800">${solid('tx1')}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:otherStyle></p:txStyles>`);
}

const TITLE = 1; const CONTENT = 2; const TWO = 3; export const BLANK = 4;
const layouts = (w: number, h: number): string[] => [
  sheet('sldLayout', holder('ctrTitle', '', ['Click'], xfrm(w / 8, h * 0.2, w * 0.75, h * 0.3), '<a:bodyPr anchor="b"/>', '<a:lvl1pPr algn="ctr"><a:defRPr sz="5400"/></a:lvl1pPr>') + holder('subTitle', '1', ['Click'], xfrm(w / 8, h * 0.54, w * 0.75, h * 0.2), undefined, '<a:lvl1pPr marL="0" indent="0" algn="ctr"><a:buNone/><a:defRPr sz="2400"/></a:lvl1pPr>'),
    `<p:bgPr>${solid('bg1')}</p:bgPr>`, ' showMasterSp="0"', '<p:clrMapOvr><a:overrideClrMapping bg1="dk2" tx1="lt1" bg2="dk1" tx2="lt2" accent1="accent1" accent2="accent2" accent3="accent3" accent4="accent4" accent5="accent5" accent6="accent6" hlink="hlink" folHlink="folHlink"/></p:clrMapOvr>'),
  sheet('sldLayout', holder('title', '', ['Click']) + holder('', '1', ['Click']) + holder('ftr', '11', []) + holder('sldNum', '12', [])),
  sheet('sldLayout', holder('title', '', ['Click']) + holder('', '1', ['Click'], xfrm(60, 124, w / 2 - 70, h - 184)) + holder('', '2', ['Click'], xfrm(w / 2 + 10, 124, w / 2 - 70, h - 184)) + holder('ftr', '11', []) + holder('sldNum', '12', [])),
  sheet('sldLayout', holder('sldNum', '12', [])),
];

export type Rel = [id: string, type: string, target: string];
export interface MadeSlide { inside: string; layout?: number; rels?: Rel[]; attrs?: string; bg?: string; notes?: string[]; more?: string }
const relations = (list: Rel[]): string => `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${list.map(([id, type, target]) => `<Relationship Id="${id}" Type="${type.includes('/') ? type : `${REL}/${type}`}" Target="${esc(target)}"${/^(?:https?|mailto|javascript|file):/.test(target) ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`;

/** A whole deck out of its slides; `parts`: more files in "ppt/" with what they hold. Slides name them with "../". */
export function deck(slides: MadeSlide[], { size = [960, 540] as [number, number], parts = {} as Record<string, string | Buffer>, attrs = '' } = {}): Uint8Array<ArrayBuffer> {
  const entries: FixtureEntry[] = [
    { name: '[Content_Types].xml', data: '<Types/>' }, { name: '_rels/.rels', data: relations([['rId1', 'officeDocument', 'ppt/presentation.xml']]) },
    { name: 'ppt/presentation.xml', data: `<p:presentation ${NS}${attrs}><p:sldIdLst>${slides.map((_one, at) => `<p:sldId id="${256 + at}" r:id="s${at + 1}"/>`).join('')}</p:sldIdLst><p:sldSz cx="${size[0] * EMU}" cy="${size[1] * EMU}"/><p:defaultTextStyle><a:lvl1pPr><a:defRPr sz="1800">${solid('tx1')}<a:latin typeface="+mn-lt"/></a:defRPr></a:lvl1pPr></p:defaultTextStyle></p:presentation>` },
    { name: 'ppt/_rels/presentation.xml.rels', data: relations([['m1', 'slideMaster', 'slideMasters/slideMaster1.xml'], ...slides.map((_one, at): Rel => [`s${at + 1}`, 'slide', `slides/slide${at + 1}.xml`])]) },
    { name: 'ppt/theme/theme1.xml', data: THEME }, { name: 'ppt/slideMasters/slideMaster1.xml', data: master(...size) }, { name: 'ppt/slideMasters/_rels/slideMaster1.xml.rels', data: relations([['t1', 'theme', '../theme/theme1.xml']]) },
  ];
  for (const [at, xml] of layouts(...size).entries()) entries.push({ name: `ppt/slideLayouts/slideLayout${at + 1}.xml`, data: xml }, { name: `ppt/slideLayouts/_rels/slideLayout${at + 1}.xml.rels`, data: relations([['m1', 'slideMaster', '../slideMasters/slideMaster1.xml']]) });
  for (const [at, one] of slides.entries()) {
    const rels: Rel[] = [['l1', 'slideLayout', `../slideLayouts/slideLayout${one.layout ?? CONTENT}.xml`], ...one.rels ?? []];
    if (one.notes) {
      rels.push(['n1', 'notesSlide', `../notesSlides/notesSlide${at + 1}.xml`]);
      entries.push({ name: `ppt/notesSlides/notesSlide${at + 1}.xml`, data: sheet('notes', holder('sldImg', '', []) + holder('body', '1', one.notes) + holder('sldNum', '10', [String(at + 1)])) });
    }
    entries.push({ name: `ppt/slides/slide${at + 1}.xml`, data: sheet('sld', one.inside, one.bg, one.attrs, one.more) }, { name: `ppt/slides/_rels/slide${at + 1}.xml.rels`, data: relations(rels) });
  }
  for (const [name, data] of Object.entries(parts)) entries.push({ name: `ppt/${name}`, data });
  return own(zip(entries));
}

const foot = holder('ftr', '11', ['Quarterly review']) + holder('sldNum', '12', ['<a:p><a:fld id="{1}" type="slidenum"><a:rPr/><a:t>‹#›</a:t></a:fld></a:p>']);

function review(): Uint8Array<ArrayBuffer> {
  return deck([
    { layout: TITLE, inside: holder('ctrTitle', '', ['Quarterly review']) + holder('subTitle', '1', ['Results, plans and open questions', '24 December 2026']) + picture('rId2', [40, 36, 64, 64], { alt: 'Logo' }), rels: [['rId2', 'image', '../media/logo.png']], notes: ['Welcome everybody.', '', 'Keep it to 20 minutes – questions at the end.'] },
    { inside: holder('title', '', ['What we reached']) + holder('', '1', ['Sales grew by 12 % against last year', p('Mostly in Austria and Switzerland', 'lvl="1"'), p('Two new shops: Graz and Zürich', 'lvl="1"'), p(`${r('Returns fell to ')}${r('3.4 %', 'b="1"', solid('accent2'))}${r(', the lowest so far')}`), 'The new order page is online']) + foot, notes: ['Mention the team in Graz.'] },
    { inside: holder('title', '', ['Sales by region']) + frame([60, 124, 840, 356], chartRef('rId2')) + foot, rels: [['rId2', 'chart', '../charts/chart1.xml']] },
    { layout: TWO, inside: holder('title', '', ['The new shop in Zürich']) + holder('', '1', ['120 m² in the old town', 'Opens on 1 March', p(`${r('Plans: ')}${r('example.com/shop', '', '<a:hlinkClick r:id="rId3"/>')}`)]) + picture('rId2', [500, 134, 400, 225], { alt: 'Hills and a lake' }) + foot, rels: [['rId2', 'image', '../media/photo.png'], ['rId3', 'hyperlink', 'https://example.com/shop']] },
    { inside: holder('title', '', ['Costs in detail']) + frame([60, 130, 840, 240], table([360, 160, 160, 160], 40, [['Item', 'Q3', 'Q4', 'Change'], ['Rent and energy', '48,200 €', '49,100 €', '+1.9 %'], ['Wages', '212,000 €', '218,400 €', '+3.0 %'], ['Advertising', '18,900 €', '12,300 €', '−34.9 %'], ['Transport', '31,450 €', '30,980 €', '−1.5 %']])) + foot },
    { layout: TITLE, inside: holder('ctrTitle', '', ['Thank you!']) + holder('subTitle', '1', [p(r('team@example.com', '', solid('EEF3F5') + '<a:hlinkClick r:id="rId2"/>'))]), rels: [['rId2', 'hyperlink', 'mailto:team@example.com']] },
  ], { parts: { 'media/logo.png': LOGO, 'media/photo.png': PHOTO, 'charts/chart1.xml': chart('barChart', ['Austria', 'Switzerland', 'Germany', 'Italy'], [['2025', [42, 31, 55, 12]], ['2026', [51, 44, 58, 9.5]]], '<c:barDir val="col"/><c:grouping val="clustered"/>', 'Sales in 1,000 €') } });
}

function everything(): Uint8Array<ArrayBuffer> {
  const fresh = (form: string, at: [number, number, number, number], text = '', more: Look = {}): string => shape(form, at, text ? [p(text, 'algn="ctr"')] : [], { style: FRESH, body: MIDDLE, ...more });
  const line = (width: number, more = '', name = 'tx1'): string => `<a:ln w="${width * EMU}">${solid(name)}${more}</a:ln>`;
  const outlined = { fill: '<a:noFill/>', line: line(2) };
  const forms = ['rect', 'roundRect', 'ellipse', 'triangle', 'rightArrow', 'diamond', 'hexagon', 'chevron', 'star5', 'cloud', 'wedgeRoundRectCallout', 'can'];
  const gradient = `<a:gradFill><a:gsLst><a:gs pos="0">${color('accent4')}</a:gs><a:gs pos="100000">${color('accent2')}</a:gs></a:gsLst><a:lin ang="2700000"/></a:gradFill>`;
  const free = '<a:custGeom><a:avLst/><a:pathLst><a:path w="100" h="100"><a:moveTo><a:pt x="0" y="60"/></a:moveTo><a:cubicBezTo><a:pt x="20" y="0"/><a:pt x="60" y="120"/><a:pt x="100" y="30"/></a:cubicBezTo><a:lnTo><a:pt x="100" y="100"/></a:lnTo><a:lnTo><a:pt x="0" y="100"/></a:lnTo><a:close/></a:path></a:pathLst></a:custGeom>';
  const group = `<p:grpSp><p:nvGrpSpPr><p:cNvPr id="9" name="g"/></p:nvGrpSpPr><p:grpSpPr>${xfrm(480, 300, 200, 100, 'rot="900000"', `<a:chOff x="0" y="0"/><a:chExt cx="${400 * EMU}" cy="${200 * EMU}"/>`)}</p:grpSpPr>${fresh('rect', [0, 0, 180, 200], 'A')}${fresh('ellipse', [220, 0, 180, 200], 'B', { fill: solid('accent2') })}</p:grpSp>`;
  const joined = (attrs: string, text = ''): string => `<a:tc ${attrs}><a:txBody><a:bodyPr/><a:lstStyle/>${p(text || r(''))}</a:txBody><a:tcPr anchor="ctr"/></a:tc>`;
  const video = '<a:videoFile r:link="rId5"/><p:extLst><p:ext uri="{D}"><p14:media r:embed="rId5"/></p:ext></p:extLst>';
  const diagram = '<dgm:relIds xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" r:dm="rId2" r:lo="rId9" r:qs="rId9" r:cs="rId9"/>';
  const step = (at: number, text: string): string => `<dsp:sp><dsp:nvSpPr><dsp:cNvPr id="0" name=""/><dsp:cNvSpPr/></dsp:nvSpPr><dsp:spPr>${xfrm(at * 210, 60, 190, 90)}<a:prstGeom prst="homePlate"><a:avLst/></a:prstGeom>${solid('accent1')}</dsp:spPr><dsp:txBody>${MIDDLE}<a:lstStyle/>${p(r(text, 'sz="1800"', solid('lt1')), 'algn="ctr"')}</dsp:txBody></dsp:sp>`;
  return deck([
    { inside: holder('title', '', ['Shapes – gerade, gedreht, gefüllt']) + forms.map((form, at) => fresh(form, [40 + (at % 6) * 108, 130 + Math.floor(at / 6) * 86, 96, 70], at < 4 ? form : '')).join('')
      + shape('rect', [48, 316, 120, 60], [p('turned', 'algn="ctr"')], { fill: gradient, body: MIDDLE, attrs: 'rot="1200000"', more: '<a:effectLst><a:outerShdw blurRad="63500" dist="50800" dir="2700000"><a:srgbClr val="000000"><a:alpha val="45000"/></a:srgbClr></a:outerShdw></a:effectLst>' })
      + shape('straightConnector1', [200, 316, 120, 60], [], { line: line(3, '<a:prstDash val="dash"/><a:tailEnd type="triangle"/>', 'accent2') }) + shape('line', [200, 396, 120, 0], [], { line: line(1.5, '<a:headEnd type="oval"/><a:tailEnd type="arrow"/>') })
      + shape('rect', [340, 316, 40, 130], ['upwards'], { ...outlined, body: '<a:bodyPr vert="vert270" anchor="ctr"/>' }) + shape('rect', [396, 316, 40, 130], ['downwards'], { ...outlined, body: '<a:bodyPr vert="vert" anchor="ctr"/>' })
      + `<p:sp><p:nvSpPr><p:cNvPr id="7" name="f"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr>${xfrm(48, 420, 270, 80)}${free}${solid('accent5', '<a:lumMod val="40000"/><a:lumOff val="60000"/>')}${line(1.5, '', 'accent5')}</p:spPr></p:sp>` + group, notes: ['Alle Formen, auch gedrehte.'] },
    { inside: holder('title', '', ['Text with a very long heading that the program made smaller so that it fits into its two lines'], '', '<a:bodyPr anchor="ctr"><a:normAutofit fontScale="70000" lnSpcReduction="10000"/></a:bodyPr>')
      + shape('rect', [48, 124, 300, 360], [p('First', 'marL="342900" indent="-342900"', '<a:buFont typeface="+mj-lt"/><a:buAutoNum type="arabicPeriod"/>'), p('Second, which is longer and goes on in a second line', 'marL="342900" indent="-342900"', '<a:buAutoNum type="arabicPeriod"/>'), p('Letter', 'marL="685800" indent="-342900" lvl="1"', '<a:buAutoNum type="alphaLcParenR"/>'), p('Third', 'marL="342900" indent="-342900"', '<a:buAutoNum type="arabicPeriod"/>'), p('Wingdings', 'marL="342900" indent="-342900"', '<a:buFont typeface="Wingdings"/><a:buChar char="ü"/>'),
        p(`${r('bold ', 'b="1"')}${r('italic ', 'i="1"')}${r('underlined', 'u="sng"')}${r(' ')}${r('struck', 'strike="sngStrike"')}${r(' H')}${r('2', 'baseline="-25000"')}${r('O, m')}${r('2', 'baseline="30000"')}`), p(`${r('small capitals', 'cap="small"')}${r(' and ')}${r('all', 'cap="all"')}${r(' and ')}${r('marked', '', '<a:highlight><a:srgbClr val="FFF2A8"/></a:highlight>')}`), p('مرحبا بالعالم', 'rtl="1" algn="r"')], { fill: solid('bg2') })
      + shape('rect', [368, 124, 304, 150], [p(`${r('Links: ')}${r('the web', '', '<a:hlinkClick r:id="rId2"/>')}${r(', ')}${r('a script', '', '<a:hlinkClick r:id="rId3"/>')}`), p('centred', 'algn="ctr"'), p('to the right', 'algn="r"'), p(`${r('one line')}<a:br/>${r('and the next')}`)], outlined)
      + shape('rect', [368, 290, 304, 190], ['Two columns take the text from the foot of the first to the head of the second, as in a newspaper. Größe, Maß, Übung and façade stand here for the letters of other languages.'], { ...outlined, body: '<a:bodyPr numCol="2" spcCol="152400"/>' }), rels: [['rId2', 'hyperlink', 'https://example.com/'], ['rId3', 'hyperlink', 'javascript:alert(1)']] },
    { inside: holder('title', '', ['Pictures']) + picture('rId2', [48, 130, 300, 169], { alt: 'Hills and a lake' }) + picture('rId2', [368, 130, 169, 169], { cut: '<a:srcRect l="30000" r="13750"/>', form: 'ellipse' }) + picture('rId2', [556, 130, 116, 65], { attrs: 'flipH="1"' }) + picture('rId3', [48, 320, 200, 130])
      + picture('rId4', [268, 320, 230, 130], { nv: video, alt: 'A film' }) + shape('roundRect', [520, 320, 152, 130], [], { fill: '<a:blipFill><a:blip r:embed="rId2"><a:alphaModFix amt="60000"/></a:blip><a:stretch><a:fillRect/></a:stretch></a:blipFill>', line: line(2) }), rels: [['rId2', 'image', '../media/photo.png'], ['rId3', 'image', '../media/drawing.emf'], ['rId4', 'image', '../media/photo.png'], ['rId5', 'video', '../media/film.mp4']] },
    { inside: holder('title', '', ['A table with joined cells']) + frame([48, 130, 624, 240], table([208, 208, 208], 48, [['Place', 'Day', 'People'], ['Graz', joined('gridSpan="2"', 'closed all week'), joined('hMerge="1"')], [joined('rowSpan="2"', 'Zürich'), 'Monday', '14'], [joined('vMerge="1"'), 'Tuesday', '9']])) },
    { inside: holder('title', '', ['Charts']) + frame([48, 116, 300, 190], chartRef('rId2')) + frame([372, 116, 300, 190], chartRef('rId3')) + frame([48, 316, 300, 190], chartRef('rId4')) + frame([372, 316, 300, 190], chartRef('rId5')), rels: [['rId2', 'chart', '../charts/bar.xml'], ['rId3', 'chart', '../charts/pie.xml'], ['rId4', 'chart', '../charts/line.xml'], ['rId5', 'chart', '../charts/odd.xml']] },
    { inside: holder('title', '', ['Steps']) + frame([46, 160, 628, 210], diagram), rels: [['rId2', 'diagramData', '../diagrams/data1.xml'], ['rId3', 'http://schemas.microsoft.com/office/2007/relationships/diagramDrawing', '../diagrams/drawing1.xml']] },
    { attrs: ' show="0"', inside: holder('title', '', ['Left out of the show']) + holder('', '1', ['Kept for questions']), bg: `<p:bgPr>${gradient}</p:bgPr>` },
  ], { size: [720, 540], parts: {
    'media/photo.png': PHOTO, 'media/drawing.emf': Buffer.from([1, 0, 0, 0, 108, 0, 0, 0]), 'media/film.mp4': Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypisom0000isommp42', 'latin1')]),
    'charts/bar.xml': chart('barChart', ['Spring', 'Summer', 'Autumn'], [['Shop', [12, 18, 9]], ['Web', [22, 27, 31]]], '<c:barDir val="bar"/><c:grouping val="stacked"/>'), 'charts/pie.xml': chart('pieChart', ['Rent', 'Wages', 'Goods', 'Other'], [['Costs', [18, 42, 30, 10]]], '', 'Where the money goes'),
    'charts/line.xml': chart('lineChart', ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun'], [['Visits', [1200, 1350, null, 1500, 1720, 1690]], ['Orders', [300, 280, 340, 390, 410, 460]]], '<c:grouping val="standard"/>'), 'charts/odd.xml': chart('radarChart', ['Speed', 'Price', 'Care'], [['Us', [4, 3, 5]], ['Others', [3, 4, 3]]]),
    'diagrams/data1.xml': `<dgm:dataModel xmlns:dgm="http://schemas.openxmlformats.org/drawingml/2006/diagram" ${NS}><dgm:ptLst>${['Plan', 'Build', 'Check'].map((text) => `<dgm:pt><dgm:t><a:bodyPr/><a:lstStyle/>${p(text)}</dgm:t></dgm:pt>`).join('')}</dgm:ptLst></dgm:dataModel>`,
    'diagrams/drawing1.xml': `<dsp:drawing xmlns:dsp="http://schemas.microsoft.com/office/drawing/2008/diagram" ${NS}><dsp:spTree>${['Plan', 'Build', 'Check'].map((text, at) => step(at, text)).join('')}</dsp:spTree></dsp:drawing>`,
  } });
}

const poster = (): Uint8Array<ArrayBuffer> => deck([{ layout: BLANK, bg: `<p:bgPr>${solid('bg2')}</p:bgPr>`, inside: picture('rId2', [0, 0, 540, 304]) + shape('rect', [40, 330, 460, 120], [p(r('Summer party', 'sz="6000" b="1"', '<a:latin typeface="+mj-lt"/>'), 'algn="ctr"')]) + shape('rect', [40, 470, 460, 200], [p(r('Saturday, 12 June, from 4 pm', 'sz="2800"'), 'algn="ctr"'), p(r('Garden behind the shop. Bring a cake, a chair and good mood.', 'sz="2400"'), 'algn="ctr"')]), rels: [['rId2', 'image', '../media/photo.png']] }], { size: [540, 960], parts: { 'media/photo.png': PHOTO } });

/** More slides than are shown, a picture on each, and one slide with more shapes than anybody can see. */
const MANY = 2_040;
const long = (): Uint8Array<ArrayBuffer> => deck(Array.from({ length: MANY }, (_one, at): MadeSlide => (at === 2
  ? { layout: BLANK, inside: Array.from({ length: 2_600 }, (_, i) => shape('rect', [(i % 60) * 16, Math.floor(i / 60) * 12, 14, 10], [], { fill: solid(`accent${(i % 6) + 1}`) })).join('') }
  : { inside: holder('title', '', [`Page ${at + 1} of many`]) + holder('', '1', ['One line of text', 'Another line of text']) + picture('rId2', [560, 200, 340, 191]) + foot, rels: [['rId2', 'image', `../media/photo${at % 40}.png`]] })), { parts: Object.fromEntries(Array.from({ length: 40 }, (_, at) => [`media/photo${at}.png`, PHOTO])) });

/** What PowerPoint writes for a presentation with a password: no zip, but an old container around an encrypted one. */
function locked(): Uint8Array<ArrayBuffer> {
  const bytes = Buffer.alloc(4_096);
  bytes.set([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
  bytes.write('EncryptedPackage', 1_024, 'utf16le');
  return own(bytes);
}

let made: MadeFile[] | undefined;
export function files(): MadeFile[] {
  return made ??= [
    { name: 'Quarterly review.pptx', mime: PPTX, bytes: review() }, { name: 'Everything.pptx', mime: PPTX, bytes: everything() }, { name: 'Poster.pptx', mime: PPTX, bytes: poster() },
    { name: 'Everything.odp', mime: ODP, bytes: everythingOdp(PHOTO) }, { name: 'Very long.pptx', mime: PPTX, bytes: long() },
    { name: 'Damaged.pptx', mime: PPTX, bytes: review().slice(0, 3_000) }, { name: 'Protected.pptx', mime: PPTX, bytes: locked() }, { name: 'Protected.odp', mime: ODP, bytes: lockedOdp() },
  ];
}
