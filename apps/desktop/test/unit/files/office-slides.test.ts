// Slide text order and DrawingML recognition (files/office-slides.ts): table paragraphs stay where the
// slide tree puts them, and a drawing namespace is recognised by its URI, whatever its prefix.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { officeText } from '../../../src/runtime/files/office.ts';
import { zip } from './office-fixture.ts';

const REL = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';

/** A one-slide deck whose slide tree is `body`; `d` is the DrawingML prefix. */
function deck(body: (d: string) => string, d = 'a'): Buffer {
  const slide = `<p:sld xmlns:p="${P}" xmlns:${d}="${A}"><p:cSld><p:spTree>${body(d)}</p:spTree></p:cSld></p:sld>`;
  return zip([
    { name: '_rels/.rels', data: `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${REL}/officeDocument" Target="ppt/presentation.xml"/></Relationships>` },
    { name: 'ppt/presentation.xml', data: `<p:presentation xmlns:p="${P}"/>` },
    { name: 'ppt/slides/slide1.xml', data: slide },
  ]);
}
const para = (d: string, text: string) => `<${d}:p><${d}:r><${d}:t>${text}</${d}:t></${d}:r></${d}:p>`;
const sp = (d: string, ph: string | undefined, ...texts: string[]) =>
  `<p:sp><p:nvSpPr><p:nvPr>${ph ? `<p:ph type="${ph}"/>` : ''}</p:nvPr></p:nvSpPr><p:txBody>${texts.map((t) => para(d, t)).join('')}</p:txBody></p:sp>`;
const table = (d: string, ...cells: string[]) =>
  `<p:graphicFrame><${d}:graphic><${d}:graphicData><${d}:tbl><${d}:tr>${cells.map((c) => `<${d}:tc><${d}:txBody>${para(d, c)}</${d}:txBody></${d}:tc>`).join('')}</${d}:tr></${d}:tbl></${d}:graphicData></${d}:graphic></p:graphicFrame>`;

test('pptx: a table keeps its place between the shapes around it', async () => {
  const text = await officeText(deck((d) => sp(d, 'ctrTitle', 'Launch review') + table(d, '900') + sp(d, undefined, 'Goals', 'Risks')), 'pptx');
  assert.equal(text.trim(), '# Slide 1: Launch review\n900\nGoals\nRisks');
});

test('pptx: two tables separated by a shape stay on their own sides of it', async () => {
  const text = await officeText(deck((d) => table(d, 'one') + sp(d, undefined, 'middle') + table(d, 'two')), 'pptx');
  assert.equal(text.trim(), '# Slide 1\none\nmiddle\ntwo');
});

test('pptx: another prefix for the drawing namespace reads like a:', async () => {
  const text = await officeText(deck((d) => sp(d, 'ctrTitle', 'Launch review') + sp(d, undefined, 'Goals', 'Risks') + table(d, '900'), 'draw'), 'pptx');
  assert.equal(text.trim(), '# Slide 1: Launch review\nGoals\nRisks\n900');
});
