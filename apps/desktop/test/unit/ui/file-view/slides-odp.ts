// The OpenDocument presentation for the test of the slides view and its lab, as LibreOffice writes one: a master page with a bar
// and a footer, a title slide on a colour, lists, shapes, a picture, a table, a chart, notes, and a slide left out of the show.
// All names and numbers in it are made up.
// Owns: that file and the protected one. Never: writes one to the disk; is found by the lab itself (slides-files.ts lists it).

import { zip } from '../../files/office-fixture.ts';

const MIME = 'application/vnd.oasis.opendocument.presentation';
const OASIS = 'urn:oasis:names:tc:opendocument:xmlns';
const NS = `${['office', 'style', 'text', 'table', 'presentation', 'chart', 'manifest'].map((name) => `xmlns:${name}="${OASIS}:${name}:1.0"`).join(' ')} xmlns:draw="${OASIS}:drawing:1.0" xmlns:fo="${OASIS}:xsl-fo-compatible:1.0" xmlns:svg="${OASIS}:svg-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink"`;

const own = (buffer: Buffer): Uint8Array<ArrayBuffer> => new Uint8Array(buffer) as Uint8Array<ArrayBuffer>;
const at = (x: number, y: number, w: number, h: number): string => `svg:x="${x}cm" svg:y="${y}cm" svg:width="${w}cm" svg:height="${h}cm"`;
const p = (text: string, style = ''): string => `<text:p${style && ` text:style-name="${style}"`}>${text}</text:p>`;
const list = (...items: string[]): string => `<text:list text:style-name="L1">${items.map((one) => `<text:list-item>${one}</text:list-item>`).join('')}</text:list>`;
const box = (attrs: string, inside: string): string => `<draw:frame ${attrs}><draw:text-box>${inside}</draw:text-box></draw:frame>`;
const style = (name: string, family: string, inside: string, parent = ''): string => `<style:style style:name="${name}" style:family="${family}"${parent && ` style:parent-style-name="${parent}"`}>${inside}</style:style>`;
const notes = (text: string): string => `<presentation:notes><draw:page-thumbnail ${at(1, 1, 8, 5)}/>${box(`presentation:class="notes" ${at(2, 13, 17, 12)}`, p(text))}</presentation:notes>`;
const cell = (text: string, attrs = 'table:style-name="ce1"'): string => `<table:table-cell ${attrs}>${p(text)}</table:table-cell>`;

const STYLES = `<office:document-styles ${NS}><office:font-face-decls><style:font-face style:name="Liberation Sans" svg:font-family="'Liberation Sans'" style:font-family-generic="swiss"/></office:font-face-decls><office:styles>
<style:default-style style:family="graphic"><style:graphic-properties draw:fill-color="#729fcf" svg:stroke-color="#3465a4"/><style:text-properties fo:color="#1c2830" style:font-name="Liberation Sans" fo:font-size="18pt"/></style:default-style>
${style('standard', 'graphic', '<style:graphic-properties svg:stroke-width="0cm" draw:textarea-vertical-align="middle" fo:padding-top="0.125cm" fo:padding-bottom="0.125cm" fo:padding-left="0.25cm" fo:padding-right="0.25cm"/>')}
${style('Plain-title', 'presentation', '<style:graphic-properties draw:stroke="none" draw:fill="none" draw:textarea-vertical-align="middle"/><style:paragraph-properties fo:text-align="start"/><style:text-properties fo:color="#1f3a4d" fo:font-size="36pt" fo:font-weight="bold"/>')}
${style('Plain-outline1', 'presentation', '<style:graphic-properties draw:stroke="none" draw:fill="none"/><style:paragraph-properties fo:margin-top="0.35cm"/><style:text-properties fo:font-size="24pt"/>')}
${style('Plain-outline2', 'presentation', '<style:text-properties fo:font-size="20pt"/>', 'Plain-outline1')}
<draw:gradient draw:name="Warm" draw:style="linear" draw:start-color="#f2c14e" draw:end-color="#e07a3f" draw:angle="450"/></office:styles>
<office:automatic-styles><style:page-layout style:name="PM1"><style:page-layout-properties fo:page-width="28cm" fo:page-height="15.75cm"/></style:page-layout>
${style('Mdp1', 'drawing-page', '<style:drawing-page-properties draw:fill="solid" draw:fill-color="#ffffff"/>')}${style('Mgr1', 'graphic', '<style:graphic-properties draw:stroke="none" draw:fill="solid" draw:fill-color="#0f6e78"/>', 'standard')}${style('Mfoot', 'graphic', '<style:graphic-properties draw:stroke="none" draw:fill="none"/>', 'standard')}${style('MP1', 'paragraph', '<style:paragraph-properties fo:text-align="center"/><style:text-properties fo:color="#5b6b75" fo:font-size="12pt"/>')}</office:automatic-styles>
<office:master-styles><style:master-page style:name="Plain" style:page-layout-name="PM1" draw:style-name="Mdp1"><draw:rect draw:style-name="Mgr1" ${at(0, 0, 28, 0.4)}/>
${box(`presentation:style-name="Plain-title" presentation:class="title" presentation:placeholder="true" ${at(1.5, 0.9, 25, 2.2)}`, '')}
${box(`draw:style-name="Mfoot" presentation:class="footer" ${at(9, 14.4, 10, 1)}`, p('<presentation:footer/>', 'MP1'))}${box(`draw:style-name="Mfoot" presentation:class="page-number" ${at(22, 14.4, 4.5, 1)}`, p('<text:page-number>&lt;number&gt;</text:page-number>', 'MP1'))}</style:master-page></office:master-styles></office:document-styles>`;

const page = (name: string, inside: string, look = 'dp1'): string => `<draw:page draw:name="${name}" draw:style-name="${look}" draw:master-page-name="Plain" presentation:use-footer-name="ftr1">${inside}</draw:page>`;
const title = (text: string): string => box(`presentation:style-name="Plain-title" presentation:class="title" ${at(1.5, 0.9, 25, 2.2)}`, p(text));

const CONTENT = `<office:document-content ${NS}><office:automatic-styles>
${style('dp1', 'drawing-page', '<style:drawing-page-properties presentation:display-footer="true" presentation:display-page-number="true"/>')}
${style('dp2', 'drawing-page', '<style:drawing-page-properties draw:fill="gradient" draw:fill-gradient-name="Warm" presentation:background-objects-visible="false"/>')}
${style('dp3', 'drawing-page', '<style:drawing-page-properties presentation:visibility="hidden" presentation:display-footer="true"/>')}
${style('gr1', 'graphic', '<style:graphic-properties draw:fill-color="#e07a3f" svg:stroke-color="#8a3f16" svg:stroke-width="0.08cm"/>', 'standard')}${style('gr2', 'graphic', '<style:graphic-properties draw:fill="none" draw:stroke="dash" svg:stroke-width="0.1cm" svg:stroke-color="#0f6e78" draw:marker-end="Arrow"/>', 'standard')}${style('gr3', 'graphic', '<style:graphic-properties draw:stroke="none" draw:fill="none" fo:clip="rect(0cm, 3cm, 0cm, 3cm)"/>', 'standard')}
${style('P1', 'paragraph', '<style:paragraph-properties fo:text-align="center"/>')}${style('T1', 'text', '<style:text-properties fo:font-weight="bold" fo:color="#0f6e78"/>')}${style('T2', 'text', '<style:text-properties style:text-position="33% 58%"/>')}
${style('co1', 'table-column', '<style:table-column-properties style:column-width="8cm"/>')}${style('ro1', 'table-row', '<style:table-row-properties style:row-height="1.4cm"/>')}${style('ce1', 'table-cell', '<style:graphic-properties draw:fill="solid" draw:fill-color="#eef3f5"/><style:paragraph-properties fo:border="0.03cm solid #8fa7b3"/>')}${style('ce2', 'table-cell', '<style:graphic-properties draw:fill="solid" draw:fill-color="#0f6e78"/><style:text-properties fo:color="#ffffff" fo:font-weight="bold"/>')}
<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="●"><style:list-level-properties text:space-before="0.3cm" text:min-label-width="0.9cm"/><style:text-properties fo:color="#e07a3f" fo:font-size="45%"/></text:list-level-style-bullet><text:list-level-style-number text:level="2" style:num-format="1" style:num-suffix="."><style:list-level-properties text:space-before="1.5cm" text:min-label-width="0.9cm"/></text:list-level-style-number></text:list-style></office:automatic-styles>
<office:body><office:presentation><presentation:footer-decl presentation:name="ftr1">Garden club, spring</presentation:footer-decl>
${page('one', `${box(`presentation:style-name="Plain-title" presentation:class="title" ${at(3, 5, 22, 3)}`, p('Garten für alle', 'P1'))}${box(`presentation:style-name="Plain-outline1" presentation:class="subtitle" ${at(3, 8.4, 22, 2)}`, p('Größe, Maß und Übung', 'P1'))}${notes('Say hello first.')}`, 'dp2')}
${page('two', `${title('What we plant')}${box(`presentation:style-name="Plain-outline1" presentation:class="outline" ${at(1.5, 3.6, 13, 10)}`, `${list(p('Beans along the <text:span text:style-name="T1">south wall</text:span>'), `${p('Herbs')}<text:list><text:list-item>${p('Thyme')}</text:list-item><text:list-item>${p('Sage')}</text:list-item></text:list>`, p('20 m<text:span text:style-name="T2">2</text:span> of flowers'))}${p('<text:a xlink:href="https://example.com/garden">The plan</text:a>')}`)}
<draw:frame draw:style-name="gr3" ${at(15.5, 3.8, 10.5, 7.2)}><draw:image xlink:href="Pictures/photo.png"/><svg:title>Hills and a lake</svg:title></draw:frame>`)}
${page('three', `${title('Shapes and a table')}<draw:rect draw:style-name="gr1" ${at(1.5, 4, 5, 2.4)}>${p('Shed', 'P1')}</draw:rect><draw:ellipse draw:style-name="gr1" ${at(7.5, 4, 4, 2.4)}>${p('Pond', 'P1')}</draw:ellipse>
<draw:custom-shape draw:style-name="gr1" ${at(12.5, 4, 5, 2.4)}>${p('Path', 'P1')}<draw:enhanced-geometry svg:viewBox="0 0 21600 21600" draw:type="right-arrow" draw:modifiers="16200 5400" draw:enhanced-path="M 0 $1 L $0 $1 $0 0 21600 10800 $0 21600 $0 ?f0 0 ?f0 Z N"><draw:equation draw:name="f0" draw:formula="21600-$1"/></draw:enhanced-geometry></draw:custom-shape>
<draw:line draw:style-name="gr2" svg:x1="18.5cm" svg:y1="4cm" svg:x2="26cm" svg:y2="6.4cm"/><draw:g><draw:polygon draw:style-name="gr1" ${at(19, 9, 3, 3)} svg:viewBox="0 0 100 100" draw:points="50,0 100,100 0,100"/><draw:rect draw:style-name="gr1" svg:width="3cm" svg:height="2cm" draw:transform="rotate (0.5236) translate (22.8cm 11.6cm)">${p('30°', 'P1')}</draw:rect></draw:g>
<draw:frame ${at(1.5, 8, 16, 4.2)}><table:table><table:table-column table:style-name="co1" table:number-columns-repeated="2"/><table:table-row table:style-name="ro1">${cell('Bed', 'table:style-name="ce2"')}${cell('Who', 'table:style-name="ce2"')}</table:table-row><table:table-row table:style-name="ro1">${cell('North')}${cell('Group A')}</table:table-row><table:table-row table:style-name="ro1">${cell('Closed', 'table:style-name="ce1" table:number-columns-spanned="2"')}<table:covered-table-cell/></table:table-row></table:table></draw:frame>`)}
${page('four', `${title('Harvest')}<draw:frame ${at(3, 3.8, 22, 10)}><draw:object xlink:href="./Object 1"/><draw:image xlink:href="./ObjectReplacements/Object 1"/></draw:frame>`)}
${page('five', `${title('Only when asked')}${box(`draw:style-name="Mfoot" ${at(1.5, 4, 25, 3)}`, p('This slide is not in the show.'))}`, 'dp3')}
</office:presentation></office:body></office:document-content>`;

const number = (value: number): string => `<table:table-cell office:value-type="float" office:value="${value}">${p(String(value))}</table:table-cell>`;
const CHART = `<office:document-content ${NS}><office:body><office:chart><chart:chart chart:class="chart:bar"><chart:title>${p('Kilos by month')}</chart:title><chart:plot-area><chart:axis chart:dimension="x"><chart:categories/></chart:axis><chart:axis chart:dimension="y"/><chart:series chart:values-cell-range-address="local-table.$B$2:.$B$4" chart:label-cell-address="local-table.$B$1" chart:class="chart:bar"/></chart:plot-area>
<table:table table:name="local-table"><table:table-header-columns><table:table-column/></table:table-header-columns><table:table-header-rows><table:table-row><table:table-cell>${p('')}</table:table-cell><table:table-cell office:value-type="string">${p('Beans')}</table:table-cell></table:table-row></table:table-header-rows><table:table-rows>${([['June', 4], ['July', 11], ['August', 8]] as const).map(([month, value]) => `<table:table-row><table:table-cell office:value-type="string">${p(month)}</table:table-cell>${number(value)}</table:table-row>`).join('')}</table:table-rows></table:table></chart:chart></office:chart></office:body></office:document-content>`;

const manifest = (inside = ''): string => `<manifest:manifest ${NS}><manifest:file-entry manifest:full-path="/" manifest:media-type="${MIME}"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml">${inside}</manifest:file-entry></manifest:manifest>`;

export const everythingOdp = (photo: Buffer): Uint8Array<ArrayBuffer> => own(zip([
  { name: 'mimetype', data: MIME, store: true }, { name: 'META-INF/manifest.xml', data: manifest() }, { name: 'styles.xml', data: STYLES }, { name: 'content.xml', data: CONTENT }, { name: 'Pictures/photo.png', data: photo }, { name: 'Object 1/content.xml', data: CHART },
]));

/** With a password every part is there, but only as noise; the list of parts says so. */
export const lockedOdp = (): Uint8Array<ArrayBuffer> => own(zip([
  { name: 'mimetype', data: MIME, store: true }, { name: 'META-INF/manifest.xml', data: manifest('<manifest:encryption-data manifest:checksum="x"/>') }, { name: 'content.xml', data: Buffer.from([7, 200, 31, 9, 88, 140]) },
]));
