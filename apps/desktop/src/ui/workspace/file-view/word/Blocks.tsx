// What stands one under the other in a document: paragraphs and headings, tables, boxes, the place where a new page began
// (24.12.2026). A wide table scrolls sideways in a box of its own; a table that only sets text side by side comes apart on a
// narrow screen (looks.ts isLayout, file-view-word.css).
// Owns: drawing blocks. Never: makes the page itself wider than the screen.

import { useMemo, useState } from 'preact/hooks';
import { cellStyle, commonLook, edgeStyle, groundOf, groundStyle, isLayout, paragraphStyle, points, runStyle, sizeStyle, type Style } from './looks.ts';
import { WORD_LIMITS, isEmpty, type Block, type Box, type Inline, type Paragraph, type Row, type Table } from './model.ts';
import { spotKey } from './parts.ts';
import { Jump, Words, usePage, type Around } from './Words.tsx';

/** Cells of a table drawn at first, and by each tap on "Show more rows". */
const CELLS_SHOWN = 1_500;
/** The far side of a line stays beside its beginning when it is this short: a page number, a date. */
const SHORT = 16;

const textOf = (inlines: Inline[]): string => inlines.map((inline) => (inline.kind === 'text' ? inline.text : '')).join('');

/** The spot a whole line leads to, as in a table of contents: then all of it can be tapped. */
function wayOf(inlines: Inline[]): string | undefined {
  let way: string | undefined;
  for (const inline of inlines) {
    if (inline.kind === 'note' || (inline.kind === 'picture' && inline.link)) return undefined;
    if (inline.kind !== 'text' || !inline.text.trim()) continue;
    if (!inline.link?.startsWith('#') || (way && way !== inline.link)) return undefined;
    way = inline.link;
  }
  return way;
}

const split = (inlines: Inline[], kind: 'break' | 'gap'): Inline[][] => {
  const pieces: Inline[][] = [[]];
  for (const inline of inlines) if (inline.kind === kind) pieces.push([]); else pieces[pieces.length - 1].push(inline);
  return pieces;
};

/** "2014 – 2021 [tab] Carpenter" with a hanging first line: the words before the tab stand in the margin, like a list's mark. */
function labelOf(one: Paragraph): { label: Inline[]; rest: Inline[] } | null {
  if (one.mark || (one.first ?? 0) > -10) return null;
  for (const [index, inline] of one.inlines.entries()) {
    if (inline.kind === 'spot') continue;
    if (inline.kind !== 'text') return null;
    const tab = inline.text.indexOf('\t');
    if (tab >= 0) return { label: [...one.inlines.slice(0, index), { ...inline, text: inline.text.slice(0, tab) }], rest: [{ ...inline, text: inline.text.slice(tab + 1) }, ...one.inlines.slice(index + 1)] };
  }
  return null;
}

function ParagraphIn({ one, ground: below, joined }: { one: Paragraph; ground: string; joined: boolean }) {
  const { usual } = usePage();
  const common = commonLook(one);
  const around: Around = { size: common.size ?? usual.size, font: common.font ?? usual.font, ground: groundOf(one.ground, below) };
  const style: Style = { ...paragraphStyle(one, joined), ...sizeStyle(common, usual, usual) };
  const label = labelOf(one);
  const way = wayOf(one.inlines);
  let inlines = label?.rest ?? one.inlines;
  if (way) inlines = inlines.map((inline) => (inline.kind === 'text' ? { ...inline, link: undefined } : inline));
  const markStyle = one.mark && runStyle(one.mark.look, around, usual, around.ground);
  const mark = one.mark ? <span class={markStyle?.['--word-k'] ? 'word-mark word-size' : 'word-mark'} style={markStyle}>{one.mark.text}</span>
    : label && <span class="word-mark"><Words inlines={label.label} around={around} /></span>;
  const lines = one.inlines.some((inline) => inline.kind === 'gap') ? split(inlines, 'break').map((line) => split(line, 'gap')) : null;
  const words = lines ? lines.map((pieces, at) => (
    <span key={at} class={pieces.length > 1 && textOf(pieces[pieces.length - 1]).length <= SHORT ? 'word-apart word-keep' : 'word-apart'}>
      {pieces.map((piece, index) => <span key={index} class="word-piece">{at + index === 0 && mark}<Words inlines={piece} around={around} /></span>)}
    </span>
  )) : <>{mark}<Words inlines={inlines} around={around} /></>;
  const drawn = one.inlines.some((inline) => (inline.kind === 'text' ? inline.text !== '' : inline.kind !== 'spot'));
  const names = ['word-p'];
  if (style['--word-k']) names.push('word-size');
  if (one.align && one.align !== 'start') names.push(`word-${one.align}`);
  if (one.ground || one.edges) names.push('word-framed');
  if (/\S{28}/.test(textOf(one.inlines))) names.push('word-long');
  const Tag = one.level ? (`h${Math.min(Math.max(Math.round(one.level), 1), 6)}` as 'h1') : 'p';
  return (
    <Tag class={names.join(' ')} style={style} dir={one.rtl ? 'rtl' : undefined}>
      {way ? <Jump to={spotKey(way.slice(1))} class="word-way">{words}</Jump> : words}
      {!drawn && <br />}
    </Tag>
  );
}

/** How many rows, from `from` on, hold the next CELLS_SHOWN cells. */
function rowsAfter(rows: Row[], from: number): number {
  let at = from;
  for (let cells = 0; at < rows.length && cells < CELLS_SHOWN; at++) cells += Math.max(rows[at].cells.length, 1);
  return at;
}

function RowIn({ row, ground, rtl }: { row: Row; ground: string; rtl?: boolean }) {
  const Tag = row.header ? 'th' : 'td';
  return (
    <tr>
      {row.cells.map((cell, index) => (
        <Tag key={index} class={!cell.ground && isEmpty(cell.blocks) ? 'word-cell word-void' : 'word-cell'} colSpan={Math.min(cell.across, WORD_LIMITS.columns)} rowSpan={Math.min(cell.down, 65_534)} style={cellStyle(cell)} dir={rtl ? 'ltr' : undefined} scope={row.header ? 'col' : undefined}>
          <Blocks blocks={cell.blocks} ground={groundOf(cell.ground, ground)} inside />
        </Tag>
      ))}
    </tr>
  );
}

function TableIn({ table, ground, inside }: { table: Table; ground: string; inside?: boolean }) {
  const { doc } = usePage();
  const { rows, widths } = table;
  const [shown, setShown] = useState(() => rowsAfter(rows, 0));
  const layout = useMemo(() => isLayout(rows), [rows]);
  const headers = rows.findIndex((row) => !row.header);
  const head = Math.min(headers < 0 ? 0 : headers, shown); // rows that are all headers are a table without one
  const sum = widths.reduce((all, width) => all + width, 0);
  const share = inside || !sum ? 1 : sum / (doc.width ?? 453);
  const style: Style = { '--word-share': String(share > 0.9 ? 1 : Math.max(Math.round(share * 100) / 100, 0.05)) };
  return (
    <div class="word-scroll">
      <table class={`word-table${layout ? ' word-layout' : ''}${sum ? '' : ' word-free'}${table.align && table.align !== 'start' ? ` word-${table.align}` : ''}`} style={style} dir={table.rtl ? 'rtl' : undefined}>
        {sum > 0 && <colgroup>{widths.map((width, index) => <col key={index} style={{ width: `${Math.round((width / sum) * 10_000) / 100}%` }} />)}</colgroup>}
        {head > 0 && <thead>{rows.slice(0, head).map((row, index) => <RowIn key={index} row={row} ground={ground} rtl={table.rtl} />)}</thead>}
        <tbody>{rows.slice(head, shown).map((row, index) => <RowIn key={index} row={row} ground={ground} rtl={table.rtl} />)}</tbody>
      </table>
      {rows.length > shown && <button type="button" class="button secondary word-rows-more" onClick={() => setShown((n) => rowsAfter(rows, n))}>Show more rows</button>}
    </div>
  );
}

function BoxIn({ box, ground }: { box: Box; ground: string }) {
  const { edge, width, side } = box;
  const style: Style = { ...groundStyle(box.ground), ...(edge ? edgeStyle({ top: edge, right: edge, bottom: edge, left: edge }) : {}), ...(width ? { '--word-wide': points(width) } : {}) };
  return <div class={`word-box${edge || box.ground ? ' word-framed' : ''}${side ? ` word-${side}` : ''}`} style={style}><Blocks blocks={box.blocks} ground={groundOf(box.ground, ground)} inside /></div>;
}

/** `ground`: the colour below them. `inside`: they stand in a cell or a box. */
export function Blocks({ blocks, ground, inside }: { blocks: Block[]; ground: string; inside?: boolean }) {
  return (
    <>
      {blocks.map((block, index) => {
        switch (block.kind) {
          case 'paragraph': {
            const next = blocks[index + 1];
            return <ParagraphIn key={index} one={block} ground={ground} joined={block.ground !== undefined && next?.kind === 'paragraph' && next.ground === block.ground} />;
          }
          case 'table': return <TableIn key={index} table={block} ground={ground} inside={inside} />;
          case 'box': return <BoxIn key={index} box={block} ground={ground} />;
          case 'page': return <hr key={index} class="word-page" />;
          default: return null;
        }
      })}
    </>
  );
}
