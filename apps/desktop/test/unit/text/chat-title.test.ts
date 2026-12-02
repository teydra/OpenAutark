// task_k9mr7ep1 (feedback 05881F03-2, Mika: chats named like their first sentence or a raw link): the title a new
// chat gets without a model (shared/text/chat-title.ts deriveTitle).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { TITLE_MAX, deriveTitle, linkDomain } from '../../../src/shared/text/chat-title.ts';

test('a link names the chat by its domain without www, never as the raw URL', () => {
  assert.equal(deriveTitle('https://www.spiegel.de/wirtschaft/unternehmen/artikel-a1b2c3?utm_source=x'), 'spiegel.de');
  assert.equal(deriveTitle('  <https://github.com/teydra/OpenAutark/pull/105>  '), 'github.com');
  assert.equal(deriveTitle('www.openautark.com/download'), 'openautark.com');
  assert.equal(deriveTitle('https://docs.example.org/a\nhttps://other.example.net/b'), 'docs.example.org');
  assert.equal(linkDomain('not a link'), '');
});

test('a link whose page title is already known is named by that title (site suffix dropped)', () => {
  const pageTitle = (url: string) => (url.includes('spiegel.de') ? 'Strompreise sinken im Winter | DER SPIEGEL' : undefined);
  assert.equal(deriveTitle('https://www.spiegel.de/x', undefined, { pageTitle }), 'Strompreise sinken im Winter');
  assert.equal(deriveTitle('https://www.heise.de/y', undefined, { pageTitle }), 'heise.de', 'unknown title: the domain');
});

test('a link inside a sentence becomes its domain', () => {
  assert.equal(deriveTitle('Fass mir bitte https://www.heise.de/news/xyz-123.html zusammen'), 'Fass heise.de zusammen');
  assert.equal(deriveTitle('Look at [the pricing page](https://example.com/pricing) please'), 'Look at pricing page');
});

test('the first words without filler, German and English', () => {
  assert.equal(deriveTitle('Kannst du bitte die Rechnungen für November prüfen?'), 'Rechnungen für November prüfen');
  assert.equal(deriveTitle('Hallo, ich möchte eine neue Website für das Café bauen.'), 'Neue Website für Café bauen');
  assert.equal(deriveTitle('Can you please draft the newsletter for December?'), 'Draft newsletter for December');
  assert.equal(deriveTitle('## Plan the launch video\n@Lea Sophie please help'), 'Plan launch video');
  assert.equal(deriveTitle('Und bitte Steuer und Buchhaltung'), 'Steuer und Buchhaltung', 'a joining word only goes at the ends');
});

test('long text is cut at a word boundary, never inside a word', () => {
  const body = 'Erstelle eine ausführliche Marktanalyse für elektrische Lastenfahrräder in Österreich und Deutschland bis Freitag';
  const title = deriveTitle(body);
  assert.ok(title.length <= TITLE_MAX, title);
  assert.equal(title, 'Erstelle ausführliche Marktanalyse', 'cut after "für", the dangling joiner dropped');
  assert.ok(body.includes(title.slice(title.lastIndexOf(' ') + 1) + ' '), 'ends on a whole word');
  assert.equal(deriveTitle('Lastenfahrräder in Österreich und Deutschland', 33),'Lastenfahrräder in Österreich', 'a dangling joiner is dropped');
});

test('nothing usable gives no title: empty, only filler, only symbols, only a code block', () => {
  assert.equal(deriveTitle(''), '');
  assert.equal(deriveTitle('   \n  '), '');
  assert.equal(deriveTitle('Bitte, kannst du?'), '');
  assert.equal(deriveTitle('please, can you?'), '');
  assert.equal(deriveTitle('👍 !!! … ???'), '');
  assert.equal(deriveTitle('```\nconst x = 1;\n```'), '');
});

test('a first line without content gives way to the next one', () => {
  assert.equal(deriveTitle('Hallo!\nBitte die Steuererklärung 2026 vorbereiten'), 'Steuererklärung 2026 vorbereiten');
  assert.equal(deriveTitle('@Tom\n- Q3 budget review'), 'Q3 budget review');
});
