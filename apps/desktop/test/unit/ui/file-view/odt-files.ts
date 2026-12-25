// A template and an OpenDocument with its own styles, history, notes and pictures. The lab opens these exact bytes too.
// Owns: made-up examples and package building. Never: needs a local document or a program to write it.

import { zip, type FixtureEntry } from '../../files/office-fixture.ts';
import { png, type MadeFile } from './word-files.ts';

const mime = 'application/vnd.oasis.opendocument.text';
const namespaces = ['office', 'text', 'style', 'table', 'draw', 'svg', 'fo']
  .map((key) => 'xmlns:' + key + '="urn:oasis:names:tc:opendocument:xmlns:' + (key === 'fo' ? 'xsl-fo-compatible' : key === 'svg' ? 'svg-compatible' : key) + ':1.0"').join(' ')
  + ' xmlns:xlink="http://www.w3.org/1999/xlink"';
const styles = `<office:document-styles ${namespaces}>
  <office:styles>
    <style:style style:name="Lead" style:family="paragraph">
      <style:paragraph-properties fo:margin-bottom="8pt"/>
      <style:text-properties fo:font-weight="bold" fo:color="#12545a"/>
    </style:style>
    <style:style style:name="Accent" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>
    <text:list-style style:name="Steps">
      <text:list-level-style-number text:level="1" style:num-format="1" style:num-suffix="." text:start-value="3"/>
      <text:list-level-style-number text:level="2" style:num-format="a" text:display-levels="2" style:num-suffix=")"/>
    </text:list-style>
  </office:styles>
  <office:master-styles><style:master-page style:name="Standard">
    <style:header><text:p>OPEN STUDIO   /   08</text:p></style:header>
    <style:footer><text:p>Workshop notes</text:p></style:footer>
  </style:master-page></office:master-styles>
</office:document-styles>`;
const automatic = `<style:style style:family="paragraph" style:parent-style-name="Lead" style:name="P1"><style:text-properties fo:font-size="19pt"/></style:style>
<style:style style:family="table-cell" style:name="Label"><style:table-cell-properties fo:background-color="#e2f5ee"/></style:style>`;

export function odt(text: string, extra: FixtureEntry[] = [], template = false): Uint8Array<ArrayBuffer> {
  const data = `<office:document-content ${namespaces}><office:automatic-styles>${automatic}</office:automatic-styles>
    <office:body><office:text>${text}</office:text></office:body></office:document-content>`;
  return new Uint8Array(zip([{ name: 'mimetype', data: template ? mime + '-template' : mime, store: true },
    { name: 'content.xml', data }, { name: 'styles.xml', data: styles }, ...extra]));
}

const body = `<text:tracked-changes><text:changed-region><text:deletion><text:p>Cancelled date</text:p></text:deletion></text:changed-region></text:tracked-changes>
<text:h text:style-name="P1" text:outline-level="1">Printing with leaves</text:h>
<text:p>Saturday<text:s text:c="2"/>·<text:tab/>10:00<text:line-break/>Room <text:span text:style-name="Accent">Grün</text:span>
<text:note text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p>Use the courtyard entrance.</text:p></text:note-body></text:note></text:p>
<text:p><draw:frame svg:width="132pt" svg:height="27pt"><draw:image xlink:href="Pictures/leaf.png"/><svg:title>Leaf print</svg:title></draw:frame></text:p>
<text:list text:style-name="Steps" xml:id="four"><text:list-item><text:p>Ink the leaves.</text:p>
  <text:list><text:list-item><text:p>Start with the veins.</text:p></text:list-item></text:list>
</text:list-item><text:list-item><text:p>Press into paper.</text:p></text:list-item></text:list>
<table:table><table:table-column table:number-columns-repeated="2"/>
  <table:table-header-rows><table:table-row><table:table-cell table:style-name="Label" table:number-columns-spanned="2"><text:p>Afternoon sessions</text:p></table:table-cell><table:covered-table-cell/></table:table-row></table:table-header-rows>
  <table:table-row><table:table-cell><text:p>13:00</text:p></table:table-cell><table:table-cell><text:p>15:00</text:p></table:table-cell></table:table-row>
  <table:table-row><table:table-cell table:number-columns-repeated="2"><text:p>Drop in</text:p></table:table-cell></table:table-row>
</table:table>
<text:p><text:a xlink:href="https://example.org/studio">Studio calendar</text:a></text:p>`;

export function files(): MadeFile[] {
  const image = png(264, 54, (x, y) => Math.abs(x % 66 - 33) + Math.abs(y - 27) < 26 ? [18, 84, 90, 255] : [226, 245, 238, 255]);
  return [
    { name: 'Workshop.odt', mime, bytes: odt(body, [{ name: 'Pictures/leaf.png', data: image }]) },
    { name: 'Invitation.ott', mime: mime + '-template', bytes: odt('<text:h text:style-name="P1">Invitation</text:h><text:p>Join us at the next workshop.</text:p>', [], true) },
    { name: 'Protected.odt', mime, bytes: odt('', [{ name: 'META-INF/manifest.xml', data: '<manifest:manifest><manifest:encryption-data/></manifest:manifest>' }]) },
    { name: 'Damaged.odt', mime, bytes: new Uint8Array(zip([{ name: 'content.xml', data: '<office:body>' }])) },
  ];
}
