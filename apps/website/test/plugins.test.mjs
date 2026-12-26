// Owns: /plugins/build/ as its page module renders it from docs/PLUGINS.md, and what src/markdown.mjs does with a guide: every
// heading and link arrives, no sign is left over, and what it does not know stops the build.
// Never: whether the guide is true (apps/desktop/test/unit/plugins/guide.test.ts) or the page's looks.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const { release } = await import('../src/config.mjs');
const { anchor, guide } = await import('../src/markdown.mjs');
// site.test.mjs alone builds into dist. Exercise the guide even when the public site omits it.
const { subpages } = await import('../src/pages/plugins.mjs');
const [{ slug, html }] = subpages({ ...structuredClone(release.fallback), history: [] });
const source = readFileSync(join(root, '..', '..', 'docs', 'PLUGINS.md'), 'utf8').replace(/\r\n/g, '\n');
const all = (text, pattern) => [...text.matchAll(pattern)].map((found) => found[1]);

test('/plugins/build/ has every heading of the guide, once, and its table of contents leads to each', () => {
  assert.equal(slug, 'plugins/build');
  const headings = all(source.replace(/```[\s\S]*?```/g, ''), /^#{2,3} (.+)$/gm);
  assert.ok(headings.length > 10, 'the guide is read');
  assert.equal(all(html, /(<h1\b)/g).length, 1);
  const ids = all(html, /\sid="([^"]+)"/g);
  assert.deepEqual(ids.filter((id, i) => ids.indexOf(id) !== i), [], 'no id twice');
  const contents = all(html.slice(html.indexOf('<nav class="toc"')).split('</nav>')[0], /href="#([^"]+)"/g);
  assert.deepEqual(contents, headings.map(anchor));
  for (const id of all(html, /href="#([^"]+)"/g)) assert.ok(ids.includes(id), `#${id} leads somewhere`);
});

test('its links into the repository go to files on GitHub, and no sign of the guide is left on the page', () => {
  const prose = html.slice(html.indexOf('<div class="prose">'), html.indexOf('<div class="btns" style'));
  const files = all(source, /\]\(\.\.\/([^)\s]+)\)/g);
  assert.ok(files.length > 5, 'the guide links to the skill');
  for (const file of files) assert.ok(prose.includes(`href="${release.repoUrl}/blob/main/${file}"`), file);
  const words = prose.replace(/<code>[\s\S]*?<\/code>/g, '').replace(/<[^>]+>/g, '');
  assert.doesNotMatch(words, /[`*|]|\]\(|^#/m);
});

test('a guide becomes headings, lists, tables and code', () => {
  const { title, headings, html } = guide(['# A *plain* title', '', '## What `it` does, now', '', 'One **bold', 'word** and [a link](#here).', '', '- one', '- two', '',
    '| | |', '| --- | --- |', '| Name | words |', '', '| | A |', '| --- | --- |', '| b | c |', '', '```ts', 'a < b && `c`', '```'].join('\n'));
  assert.equal(title, 'A *plain* title');
  assert.deepEqual(headings, [{ level: 2, id: 'what-it-does-now', text: 'What `it` does, now' }]);
  for (const part of ['<h2 id="what-it-does-now">What <code>it</code> does, now</h2>', '<p>One <strong>bold word</strong> and <a href="#here">a link</a>.</p>',
    '<ul><li>one</li><li>two</li></ul>', '<dl class="kv"><dt>Name</dt><dd>words</dd></dl>', '<th scope="col">A</th>', '<tr><th scope="row">b</th><td>c</td></tr>',
    '<pre class="code"><code>a &lt; b &amp;&amp; `c`</code></pre>']) assert.ok(html.includes(part), `${part}\nin\n${html}`);
});

test('what it does not know stops the build', () => {
  for (const text of ['1. first', '> said', '![a](b.png)', '<b>raw</b>', '- one\n  - inside', 'a `half', 'a <b>raw</b> word', '[away](OTHER.md)', '```\nno end', '#### too deep']) {
    assert.throws(() => guide(text), /markdown:/, text);
  }
});
