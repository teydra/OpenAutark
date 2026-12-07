// Redesign PR 5: the chat's file card (ui/chat/file-card.ts) – the meta line "PDF · 212 KB · 1 Seite" in German and
// English, the type word, the icon by kind, and which second button a file gets (Drucken for a PDF or picture on the
// desktop, Speichern otherwise and on a phone); plus the UI words it reads (ui/lib/i18n.ts).

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CARD_ICON, cardKind, fileMeta, pagesWord, secondAction, sizeWord, typeWord } from '../../../src/ui/chat/file-card.ts';
import { languageOf, t } from '../../../src/ui/lib/i18n.ts';

const pdf = { name: 'Flyer-Brotaktion-A5.pdf', mime: 'application/pdf', size: 212 * 1024 };

test('file card meta: type · size · pages, in German and English', () => {
  assert.equal(fileMeta(pdf, { pages: 1 }, 'de'), 'PDF · 212 KB · 1 Seite');
  assert.equal(fileMeta(pdf, { pages: 3 }, 'de'), 'PDF · 212 KB · 3 Seiten');
  assert.equal(fileMeta(pdf, { pages: 1 }, 'en'), 'PDF · 212 KB · 1 page');
  assert.equal(fileMeta(pdf, { pages: 12 }, 'en'), 'PDF · 212 KB · 12 pages');
  assert.equal(fileMeta(pdf, {}, 'de'), 'PDF · 212 KB', 'no page count known yet: left out, never "0 Seiten"');
  assert.equal(fileMeta(pdf, { pages: 0 }, 'de'), 'PDF · 212 KB');
});

test('file card meta: sizes with the German decimal comma; an upload without size shows its type only', () => {
  assert.equal(sizeWord(830, 'de'), '830 B');
  assert.equal(sizeWord(1536 * 1024, 'de'), '1,5 MB');
  assert.equal(sizeWord(1536 * 1024, 'en'), '1.5 MB');
  assert.equal(fileMeta({ name: 'Bestellung.docx', mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document', size: 0 }, {}, 'de'), 'DOCX');
  assert.equal(fileMeta({ name: 'clip.mp4', mime: 'video/mp4', size: 3 * 1024 * 1024 }, { length: '0:42' }, 'en'), 'MP4 · 3.0 MB · 0:42');
});

test('file card type word: the extension in capitals, else the kind in plain words', () => {
  assert.equal(typeWord({ name: 'Rechnung.PDF', mime: '' }), 'PDF');
  assert.equal(typeWord({ name: 'scan', mime: 'application/pdf' }), 'PDF');
  assert.equal(typeWord({ name: 'foto', mime: 'image/png' }, 'de'), 'Bild');
  assert.equal(typeWord({ name: 'notiz', mime: 'application/octet-stream' }, 'de'), 'Datei');
  assert.equal(typeWord({ name: 'backup.2026', mime: 'application/octet-stream' }, 'en'), 'File', 'a number is no type');
  assert.equal(pagesWord(2, 'de'), '2 Seiten');
});

test('file card icon follows the kind', () => {
  assert.equal(CARD_ICON[cardKind(pdf)], 'file-pdf');
  assert.equal(CARD_ICON[cardKind({ name: 'a.jpg', mime: 'image/jpeg' })], 'file-image');
  assert.equal(CARD_ICON[cardKind({ name: 'a.webm', mime: 'video/webm' })], 'file-video');
  assert.equal(CARD_ICON[cardKind({ name: 'a.mp3', mime: 'audio/mpeg' })], 'file-audio');
  assert.equal(CARD_ICON[cardKind({ name: 'a.xlsx', mime: 'application/vnd.ms-excel' })], 'file');
});

test('second button: Drucken for a PDF or picture on the desktop, Speichern otherwise and on a phone', () => {
  assert.equal(secondAction(pdf, true), 'print');
  assert.equal(secondAction({ name: 'flyer.png', mime: 'image/png' }, true), 'print');
  assert.equal(secondAction({ name: 'liste.xlsx', mime: 'application/vnd.ms-excel' }, true), 'save');
  assert.equal(secondAction(pdf, false), 'save', 'a phone saves: no print dialog there');
});

test('UI words: language from the profile tag, places filled, German labels as in the mock', () => {
  assert.equal(languageOf('de'), 'de');
  assert.equal(languageOf('de-AT'), 'de');
  assert.equal(languageOf('en-US'), 'en');
  assert.equal(languageOf('fr'), 'en', 'any other language shows English');
  assert.equal(languageOf(undefined), 'en');
  assert.equal(t('chatFile.open', undefined, 'de'), 'Öffnen');
  assert.equal(t('chatFile.print', undefined, 'de'), 'Drucken');
  assert.equal(t('composer.attach', undefined, 'de'), 'Datei');
  assert.equal(t('composer.dictate', undefined, 'de'), 'Sprechen');
  assert.equal(t('liveBar.stop', undefined, 'de'), 'Stopp');
  assert.equal(t('chatFile.printTitle', { name: 'Flyer.pdf' }, 'de'), 'Flyer.pdf drucken');
  assert.equal(t('chatFile.printTitle', {}, 'en'), 'Print {name}', 'a missing place stays visible, never "undefined"');
});
