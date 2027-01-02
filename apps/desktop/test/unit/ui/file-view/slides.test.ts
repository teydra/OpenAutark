// Checks what the slides view reads out of a presentation: that a slide takes its places, sizes, fonts and colours from its
// layout, master and theme; that shapes, pictures, tables, charts and notes arrive; that nothing dangerous does; and that a
// broken, protected or endless file ends in a sentence or in a limit, never in a crash. The files are made in slides-files.ts.
// Owns: the checks of parse.ts, looks.ts, chart-plan.ts and sizes.ts. Never: draws – the lab photographs the screens.

import assert from 'node:assert/strict';
import { test } from 'node:test';
import { chartCell } from '../../../../src/ui/workspace/file-view/slides/chart-plan.ts';
import { SLIDE_LIMITS, type Chart, type Paragraph, type Shape, type Slide } from '../../../../src/ui/workspace/file-view/slides/model.ts';
import { parseDeck } from '../../../../src/ui/workspace/file-view/slides/parse.ts';
import { chartOf as pptxChart } from '../../../../src/ui/workspace/file-view/slides/pptx/chart.ts';
import { mapOf, themeOf } from '../../../../src/ui/workspace/file-view/slides/pptx/look.ts';
import { treeOf } from '../../../../src/ui/workspace/file-view/slides/tree.ts';
import { zip } from '../../files/office-fixture.ts';
import { BLANK, color, deck, files, holder, p, picture, r, shape, solid } from './slides-files.ts';

const bytesOf = (name: string): Uint8Array<ArrayBuffer> => {
  const found = files().find((one) => one.name === name);
  assert.ok(found, name);
  return found.bytes;
};
const open = async (name: string) => parseDeck(bytesOf(name));
const flat = (shapes: Shape[]): Shape[] => shapes.flatMap((one) => (one.kind === 'group' ? [one, ...flat(one.shapes)] : [one]));
const drawn = (slide: Slide) => flat(slide.shapes).filter((one) => one.kind === 'shape');
const lineOf = (one: Paragraph): string => one.runs.map((run) => run.text).join('');
const textOf = (shape: Shape): string => (shape.kind === 'shape' ? (shape.text?.paragraphs ?? []).map(lineOf).join('\n') : '');
const withText = (slide: Slide, text: string) => {
  const found = drawn(slide).find((one) => textOf(one).includes(text));
  assert.ok(found?.text, `a shape with "${text}"`);
  return { ...found, text: found.text };
};
const near = (is: number, should: number, what = ''): void => assert.ok(Math.abs(is - should) < 0.6, `${what} ${is} is not ${should}`);
const charts = (slide: Slide): Chart[] => flat(slide.shapes).flatMap((one) => (one.kind === 'chart' ? [one.chart] : []));

test('Pictures, their crop, links and tables arrive', async () => {
  const review = await open('Quarterly review.pptx');
  const shop = await review.slide(3);
  const photo = drawn(shop).find((one) => one.fill?.kind === 'picture');
  assert.ok(photo?.fill?.kind === 'picture');
  assert.equal(photo.alt, 'Hills and a lake');
  assert.ok((await review.picture(photo.fill.part))!.size > 100);
  assert.equal(withText(shop, 'Plans').text.paragraphs[2]!.runs[1]!.link, 'https://example.com/shop');
  const address = withText(await review.slide(5), 'team@example.com').text.paragraphs[0]!.runs[0]!;
  assert.equal(address.link, 'mailto:team@example.com');
  assert.equal(address.color, '#eef3f5', 'the writer gave the link a light colour on the dark ground');
  const costs = (await review.slide(4)).shapes.find((one) => one.kind === 'table');
  assert.ok(costs?.kind === 'table');
  assert.deepEqual([costs.rows.length, costs.columns.length], [5, 4]);
  const head = costs.rows[0]!.cells[0]!;
  assert.ok(head.fill?.kind === 'color');
  assert.equal(head.fill.color, '#0f6e78');
  assert.equal(head.text.paragraphs[0]!.runs[0]!.color, '#ffffff');
  assert.equal(head.text.paragraphs[0]!.runs[0]!.bold, true);

  const all = await open('Everything.pptx');
  const pictures = await all.slide(2);
  const cut = drawn(pictures).filter((one) => one.fill?.kind === 'picture');
  assert.ok(cut.some((one) => one.fill?.kind === 'picture' && Math.abs(one.fill.crop.left - 0.3) < 0.001 && Math.abs(one.fill.crop.right - 0.1375) < 0.001));
  assert.ok(cut.some((one) => one.box.flipX));
  const gone = await Promise.all(cut.map((one) => (one.fill?.kind === 'picture' ? all.picture(one.fill.part) : null)));
  assert.deepEqual(gone.map((one) => one === null), [false, false, false, true, false, false], 'a kind no browser draws keeps its place and has no picture');
  const film = cut.find((one) => one.media);
  assert.ok(film?.media);
  assert.equal((await all.media(film.media))?.mime, 'video/mp4');
  const joined = (await all.slide(3)).shapes.find((one) => one.kind === 'table');
  assert.ok(joined?.kind === 'table');
  assert.deepEqual(joined.rows.map((row) => row.cells.map((one) => [one.across, one.down])), [[[1, 1], [1, 1], [1, 1]], [[1, 1], [2, 1]], [[1, 2], [1, 1], [1, 1]], [[1, 1], [1, 1]]]);
});

test('Two PowerPoint lines on different scales become a table: 25% beside 80 orders, not 8,000%', () => {
  const look = { theme: themeOf(undefined, new Map()), map: mapOf(undefined) };
  const line = (axis: number, value: number, format = 'General') => `<c:lineChart><c:ser>
    <c:val><c:numRef><c:numCache><c:formatCode>${format}</c:formatCode><c:pt idx="0"><c:v>${value}</c:v></c:pt></c:numCache></c:numRef></c:val>
    </c:ser><c:axId val="1"/><c:axId val="${axis}"/></c:lineChart>`;
  const axis = (id: number, format: string) => `<c:valAx><c:axId val="${id}"/><c:numFmt formatCode="${format}"/></c:valAx>`;
  const read = (xml: string) => {
    const chart = pptxChart(treeOf(`<c:chartSpace><c:chart><c:plotArea>${xml}</c:plotArea></c:chart></c:chartSpace>`).root, look);
    assert.ok(chart);
    return [chart.form, ...chart.series.map((series) => chartCell(series, 0))];
  };
  const lines = line(2, 0.25) + line(3, 80);
  assert.deepEqual(read(lines + axis(2, '0%') + axis(3, '0')), ['words', '25%', '80']);
  assert.deepEqual(read(lines + axis(3, '0') + axis(2, '0%')), ['words', '25%', '80']);
  assert.deepEqual(read(line(2, 0.25, '0%') + line(3, 80) + axis(2, 'General')), ['words', '25%', '80']);
  assert.deepEqual(read(lines + axis(2, '0%')), ['words', '25%', '80'], 'an unknown axis cannot borrow a unit');
  assert.deepEqual(read(line(2, 0.25) + axis(2, '0%')), ['line', '25%']);
  assert.deepEqual(read(line(2, 80) + axis(2, '0&quot;%&quot;')), ['line', '80']);
  assert.deepEqual(read(line(2, 80) + axis(2, '#,##0_%')), ['line', '80'], 'a space as wide as a % is no %');
  const linked = axis(2, '0%').replace('/></c:valAx>', ' sourceLinked="1"/></c:valAx>');
  assert.deepEqual(read(line(2, 0.25, '0%') + line(2, 80, '0') + linked), ['words', '25%', '80'], 'an axis that copies its first series leaves the second its own unit');

  // Columns stacked to 100% have a 0% axis, but their cells still count orders.
  const full = (value: number, format?: string) => line(2, value, format).replaceAll('lineChart', 'barChart').replace('<c:ser>', '<c:grouping val="percentStacked"/><c:ser>');
  assert.deepEqual(read(full(40) + line(3, 80) + axis(2, '0%') + axis(3, '0')), ['words', '40', '80']);
  assert.deepEqual(read(full(40) + axis(2, '0%')), ['column', '40']);
});

test('Charts and drawn steps keep their words and numbers; a hidden slide is marked', async () => {
  const all = await open('Everything.pptx');
  const found = charts(await all.slide(4));
  assert.deepEqual(found.map((one) => one.form), ['bar', 'pie', 'line', 'words']);
  assert.equal(found[0]!.stacked, 'yes');
  assert.deepEqual(found[0]!.series.map((one) => [one.name, one.values]), [['Shop', [12, 18, 9]], ['Web', [22, 27, 31]]]);
  assert.equal(found[1]!.title, 'Where the money goes');
  assert.equal(found[2]!.series[0]!.values[2], null, 'a missing point stays missing');
  assert.deepEqual(found[3]!.labels, ['Speed', 'Price', 'Care']);
  const steps = await all.slide(5);
  for (const word of ['Plan', 'Build', 'Check']) withText(steps, word);
  const hidden = await all.slide(6);
  assert.equal(hidden.hidden, true);
  assert.equal(hidden.ground?.kind, 'gradient');
  assert.equal((await all.slide(5)).hidden, false);
});

test('An OpenDocument presentation is read the same way', async () => {
  const garden = await open('Everything.odp');
  near(garden.width, 793.7); near(garden.height, 446.5);
  assert.equal(garden.count, 5);
  const first = await garden.slide(0);
  assert.equal(first.ground?.kind, 'gradient');
  assert.deepEqual(first.notes, ['Say hello first.']);
  const title = withText(first, 'Garten für alle').text.paragraphs[0]!;
  assert.deepEqual([title.runs[0]!.size, title.runs[0]!.bold, title.align], [36, true, 'center']);
  assert.ok(!drawn(first).some((one) => /Garden club/.test(textOf(one))));

  const second = await garden.slide(1);
  assert.deepEqual(second.ground, { kind: 'color', color: '#ffffff', alpha: 1 });
  withText(second, 'Garden club, spring');
  assert.ok(drawn(second).some((one) => textOf(one) === '2'));
  const plants = withText(second, 'Beans').text.paragraphs;
  assert.deepEqual(plants.map((one) => one.bullet?.text ?? ''), ['●', '●', '1.', '2.', '●', '']);
  assert.equal(plants[0]!.runs[1]!.color, '#0f6e78');
  assert.ok((plants[4]!.runs[1]!.raise ?? 0) > 0);
  assert.equal(plants[5]!.runs[0]!.link, 'https://example.com/garden');
  const photo = drawn(second).find((one) => one.fill?.kind === 'picture');
  assert.ok(photo?.fill?.kind === 'picture' && photo.fill.crop.left > 0 && photo.alt === 'Hills and a lake');
  assert.ok((await garden.picture(photo.fill.part))!.size > 100);

  const third = await garden.slide(2);
  near(withText(third, 'Shed').box.x, 42.5);
  near(withText(third, '30°').box.turn, 330);
  const beds = third.shapes.find((one) => one.kind === 'table');
  assert.ok(beds?.kind === 'table');
  assert.deepEqual([beds.rows.length, beds.rows[2]!.cells[0]!.across], [3, 2]);
  const harvest = charts(await garden.slide(3));
  assert.deepEqual([harvest[0]?.form, harvest[0]?.title, harvest[0]?.labels, harvest[0]?.series[0]?.values], ['column', 'Kilos by month', ['June', 'July', 'August'], [4, 11, 8]]);
  assert.equal((await garden.slide(4)).hidden, true);
});

test('What cannot be read ends in one plain sentence', async () => {
  const refused = async (bytes: Uint8Array<ArrayBuffer>, words: RegExp) => assert.rejects(async () => { await (await parseDeck(bytes)).slide(0); }, words);
  await refused(new Uint8Array(0), /empty/);
  await refused(new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]), /damaged/);
  await refused(bytesOf('Damaged.pptx'), /damaged/);
  await refused(bytesOf('Protected.pptx'), /password/);
  await refused(bytesOf('Protected.odp'), /password/);
  await refused(new Uint8Array(zip([{ name: 'notes.txt', data: 'hello' }])), /no slides/);
  await refused(deck([]), /no slides/);
});

test('A very long deck opens at once and stays within its limits', async () => {
  const bytes = bytesOf('Very long.pptx');
  const started = performance.now();
  const long = await parseDeck(bytes);
  assert.deepEqual([long.count, long.more], [SLIDE_LIMITS.slides, 40]);
  assert.match(textOf(withText(await long.slide(1_999), 'Page 2000')), /Page 2000/);
  const crowded = await long.slide(2);
  assert.equal(crowded.left, true);
  assert.ok(flat(crowded.shapes).length <= SLIDE_LIMITS.shapes);
  assert.ok(performance.now() - started < 4_000, 'the other slides are not read');
});

test('Strange values never reach the page, and text without a place is not lost', async () => {
  const strange = await parseDeck(deck([
    { layout: BLANK, inside: shape('rect', [0, 0, 100, 40], [p(r('odd', 'sz="-5"', '<a:solidFill><a:srgbClr val="red;background:url(//x)"/></a:solidFill><a:latin typeface="x;}*{color:red"/>'))], { fill: '<a:solidFill><a:srgbClr val="expression(1)"/></a:solidFill>', line: '<a:ln w="99999999999"/>' })
      + shape('noSuchForm', [10, 60, 100, 40], ['unknown form'], { fill: solid('accent1') }) + picture('rId77', [0, 0, 50, 50]) + `<p:sp><p:nvSpPr><p:cNvPr id="1" name=""/><p:cNvSpPr/><p:nvPr/></p:nvSpPr><p:spPr/><p:txBody><a:bodyPr/>${p('nowhere')}</p:txBody></p:sp>` },
    { layout: BLANK, inside: `${'<p:grpSp><p:grpSpPr/>'.repeat(60)}${holder('', '', ['deep'])}${'</p:grpSp>'.repeat(60)}` },
  ]));
  const slide = await strange.slide(0);
  const odd = withText(slide, 'odd').text.paragraphs[0]!.runs[0]!;
  assert.match(odd.color, /^#[0-9a-f]{6}$/);
  assert.doesNotMatch(odd.font, /[;{}]/);
  assert.ok(odd.size > 0);
  withText(slide, 'unknown form');
  assert.deepEqual(slide.words, ['nowhere']);
  assert.doesNotMatch(JSON.stringify(slide), /url\(|expression|color:red/);
  await strange.slide(1);
  assert.match(color('accent1'), /schemeClr/);
});
