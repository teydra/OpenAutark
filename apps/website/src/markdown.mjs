// Turns a guide of the repository's docs folder into the HTML of a page, so that website and repository say the same.
// It knows what such a guide uses: headings, paragraphs, lists, tables, code blocks, `code`, **bold**, *italic*, [links].
// Anything else (a picture, a list inside a list, raw HTML) stops the build instead of standing on the page as signs.
// Owns: that. Never: the guide's words (docs/*.md) or the page around them.
import { esc } from './layout.mjs';
import { release } from './config.mjs';

/** The address of a heading, by GitHub's rule: a link to it works in the repository and on the website. */
export const anchor = (heading) => heading.toLowerCase().replace(/[^\p{L}\p{N}\s_-]/gu, '').trim().replace(/\s/g, '-');

/** A link as the website has it: to a place on the page, to another site, or to a file of the repository on GitHub. */
function address(href) {
  if (/^(#|https:\/\/)/.test(href)) return href;
  if (href.startsWith('../')) return `${release.repoUrl}/blob/main/${href.slice(3)}`;
  throw new Error(`markdown: a link this page cannot follow: ${href}`);
}

const plain = (text) => {
  if (/[`*]|\]\(|<\/?[a-z]/.test(text)) throw new Error(`markdown: signs left over in: ${text}`);
  return esc(text);
};
const MARKS = /`([^`]+)`|\[((?:`[^`]+`|[^\]`])+)\]\(([^)\s]+)\)|\*\*([^*]+)\*\*|\*([^*]+)\*/g;
function inline(text) {
  let html = '';
  let done = 0;
  for (const found of text.matchAll(MARKS)) {
    const [whole, code, words, href, bold, italic] = found;
    html += plain(text.slice(done, found.index));
    if (code) html += `<code>${esc(code)}</code>`;
    else if (words) html += `<a href="${esc(address(href))}"${href.startsWith('#') ? '' : ' rel="noopener"'}>${inline(words)}</a>`;
    else html += bold ? `<strong>${inline(bold)}</strong>` : `<em>${inline(italic)}</em>`;
    done = found.index + whole.length;
  }
  return html + plain(text.slice(done));
}

const cells = (line) => line.replace(/^\|/, '').replace(/\|\s*$/, '').split('|').map((cell) => cell.trim());

/** Rows under an empty head are name and explanation; every other table keeps its head. */
function table([head, , ...rows]) {
  const top = cells(head);
  if (top.length === 2 && top.every((cell) => !cell)) {
    return `<dl class="kv">${rows.map((row) => { const [name, words] = cells(row); return `<dt>${inline(name)}</dt><dd>${inline(words)}</dd>`; }).join('')}</dl>`;
  }
  return `<table><thead><tr>${top.map((cell) => (cell ? `<th scope="col">${inline(cell)}</th>` : '<td></td>')).join('')}</tr></thead><tbody>${rows
    .map((row) => `<tr>${cells(row).map((cell, i) => (i ? `<td>${inline(cell)}</td>` : `<th scope="row">${inline(cell)}</th>`)).join('')}</tr>`).join('')}</tbody></table>`;
}

/** The guide as { title, headings: [{ level, id, text }], html }; its title is the page's to show. */
export function guide(source) {
  const lines = source.replace(/\r\n/g, '\n').split('\n');
  const headings = [];
  const html = [];
  let title = '';
  const taken = (test) => { const from = at; while (at < lines.length && test(lines[at])) at++; return lines.slice(from, at); };
  let at = 0;
  while (at < lines.length) {
    const line = lines[at];
    const heading = /^(#{1,3}) (.+)$/.exec(line);
    if (!line.trim()) at++;
    else if (heading) {
      const level = heading[1].length;
      const text = heading[2].trim();
      if (level === 1) title = text;
      else {
        headings.push({ level, id: anchor(text), text });
        html.push(`<h${level} id="${anchor(text)}">${inline(text)}</h${level}>`);
      }
      at++;
    } else if (line.startsWith('```')) {
      at++;
      const code = taken((next) => !next.startsWith('```'));
      if (at === lines.length) throw new Error('markdown: a code block without an end');
      at++;
      html.push(`<pre class="code"><code>${esc(code.join('\n'))}</code></pre>`);
    } else if (line.startsWith('|')) html.push(table(taken((next) => next.startsWith('|'))));
    else if (line.startsWith('- ')) html.push(`<ul>${taken((next) => next.startsWith('- ')).map((item) => `<li>${inline(item.slice(2))}</li>`).join('')}</ul>`);
    else if (/^(\s|>|!|<|\d+\. |[-*+=_#~])/.test(line) && !/^\*[^*\s]/.test(line) && !line.startsWith('**')) throw new Error(`markdown: this page does not know: ${line}`);
    else html.push(`<p>${inline(taken((next) => next.trim() !== '' && !/^(#|\||- |```)/.test(next)).join(' '))}</p>`);
  }
  return { title, headings, html: html.join('\n') };
}
