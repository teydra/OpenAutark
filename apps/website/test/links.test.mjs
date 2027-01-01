// Owns: the links from openautark.com to Teydra Lab, its founder and their channels (03.12.2026): the footer on every page,
// the About page and the JSON-LD graph shared with teydralab.com and stanislaushees.com. Never: builds the site or opens a link.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import privacy from '../src/pages/privacy.mjs';
import about from '../src/pages/about.mjs';
import { release, maker } from '../src/config.mjs';

const ORG = 'https://teydralab.com/#organization';
const PERSON = 'https://stanislaushees.com/#person';
const SOFTWARE = 'https://openautark.com/#software';
const graphOf = (html) => JSON.parse(html.match(/<script type="application\/ld\+json">(.*?)<\/script>/s)[1])['@graph'];
const footerOf = (html) => html.slice(html.indexOf('<footer'), html.indexOf('</footer>'));

test('the footer on every page links the company, the founder, their channels and the source code', () => {
  const footer = footerOf(privacy(release.fallback));
  const must = [
    'https://teydralab.com/', 'https://stanislaushees.com/', 'https://stanislaushees.com/projekte/autark/', 'https://stanislaushees.com/b/1/',
    'https://github.com/teydra/OpenAutark', 'https://github.com/teydra"',
    'https://www.linkedin.com/company/teydralab-chatbot/', 'https://www.youtube.com/@TeydraLab', 'https://x.com/teydralab', 'https://www.instagram.com/teydralab/', 'https://www.tiktok.com/@teydralab',
    'https://www.linkedin.com/in/stanislaus-hees"', 'https://www.youtube.com/@StanislausHees', 'https://x.com/StanislausHees', 'https://www.instagram.com/stanislaus.hees/', 'https://www.tiktok.com/@stanislaus.hees',
  ];
  for (const url of must) assert.ok(footer.includes(`href="${url.replace(/"$/, '')}"`), url);
  assert.ok(footer.includes('aria-label="Stanislaus Hees on LinkedIn"') && footer.includes('aria-label="Teydra Lab on LinkedIn"'), 'same-named links are told apart');
  assert.match(footer.replace(/<[^>]+>/g, ''), /Made by Teydra Lab in Austria, a lab that also builds AI chatbots for websites/);
});

test('never the old LinkedIn address, never a private Instagram', () => {
  for (const html of [privacy(release.fallback), about(release.fallback)]) {
    assert.ok(!html.includes('364966432'), 'old LinkedIn address');
    const instagram = [...html.matchAll(/instagram\.com\/([\w.]+)/g)].map((m) => m[1]);
    assert.ok(instagram.every((name) => ['teydralab', 'stanislaus.hees'].includes(name)), `only the public Instagram accounts: ${instagram}`);
  }
  const config = readFileSync(new URL('../src/config.mjs', import.meta.url), 'utf8');
  assert.ok(!/linkedin\.com\/in\/stanislaus-hees-\d/.test(config));
});

test('the JSON-LD uses the @ids the other two sites use, with every profile in sameAs', () => {
  const graph = graphOf(privacy(release.fallback));
  const byId = Object.fromEntries(graph.filter((n) => n['@id']).map((n) => [n['@id'], n]));
  const org = byId[ORG]; const person = byId[PERSON]; const app = byId[SOFTWARE];
  assert.ok(org && person && app, 'organization, person and software in the graph');
  for (const s of maker.social) assert.ok(org.sameAs.includes(s.url), s.url);
  assert.ok(org.sameAs.includes('https://github.com/teydra'));
  for (const s of maker.founderSocial) assert.ok(person.sameAs.includes(s.url), s.url);
  assert.ok(person.sameAs.includes('https://www.linkedin.com/in/stanislaus-hees'));
  assert.deepEqual(app.sameAs, ['https://github.com/teydra/OpenAutark']);
  assert.equal(app.publisher['@id'], ORG);
  assert.equal(app.author['@id'], PERSON);
  assert.equal(org.founder['@id'], PERSON);
  assert.equal(person.worksFor['@id'], ORG);
  assert.ok(app.alternateName.includes('OpenAutark'));
  for (const n of graph) assert.equal(graph.filter((m) => m['@id'] === n['@id']).length, 1, `one node per @id: ${n['@id']}`);
});

test('the About page names the founder’s own channels and the source code', () => {
  const text = about(release.fallback);
  for (const s of maker.founderSocial) assert.ok(text.includes(`href="${s.url}"`), s.url);
  assert.ok(text.includes('Report it in the Teydra Lab Discord'), 'the problem link says where it leads');
  assert.ok(text.includes(`href="${release.repoUrl}"`));
});
