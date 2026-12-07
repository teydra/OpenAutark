// The file card's facts (redesign PR 5, DESIGN.md §2.4-A, copied from OpenClaw's attachment card): which icon, the meta
// line "PDF · 212 KB · 1 Seite", and which second button a file gets – "Drucken" for what a printer takes (a PDF or a
// picture, on the desktop), "Speichern" for anything else and on a phone. Sara §10 / S2: a result is a card with its
// name and two plain words, not a 36 px chip whose only click opened an empty pane.
// Owns: these pure rules (test/unit/ui/chat-file-card.test.ts). Never: the DOM, RPC or printing (Attachments.tsx, file-print.ts).

import type { Attachment } from '../../shared/model/chat.ts';
import type { IconName } from '../lib/icons.tsx';
import { t, type UiLanguage } from '../lib/i18n.ts';
import { viewKind } from '../workspace/media-facts.ts';

export type CardKind = 'pdf' | 'image' | 'video' | 'audio' | 'file';

export function cardKind(file: Pick<Attachment, 'mime' | 'name'>): CardKind {
  return viewKind(file.mime, file.name);
}

export const CARD_ICON: Record<CardKind, IconName> = { pdf: 'file-pdf', image: 'file-image', video: 'file-video', audio: 'file-audio', file: 'file' };

/** The short type word: the extension in capitals ("PDF", "DOCX", "PNG"), else the kind's word ("Bild", "Datei"). */
export function typeWord(file: Pick<Attachment, 'mime' | 'name'>, language?: UiLanguage): string {
  const ext = /\.([a-z0-9]{1,5})$/i.exec(file.name)?.[1];
  if (ext && !/^\d+$/.test(ext)) return ext.toUpperCase();
  const kind = cardKind(file);
  if (kind === 'pdf') return 'PDF';
  return t(kind === 'image' ? 'chatFile.image' : kind === 'audio' ? 'chatFile.audio' : kind === 'video' ? 'chatFile.video' : 'chatFile.file', undefined, language);
}

/** "212 KB", "1,4 MB" (German decimal comma), "830 B". */
export function sizeWord(bytes: number, language?: UiLanguage): string {
  if (bytes < 1024) return `${bytes} B`;
  const text = bytes < 1024 * 1024 ? `${Math.round(bytes / 1024)} KB` : `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return (language ?? 'en') === 'de' ? text.replace('.', ',') : text;
}

/** "1 Seite" / "12 Seiten" (de), "1 page" / "12 pages" (en). */
export function pagesWord(pages: number, language?: UiLanguage): string {
  return t(pages === 1 ? 'chatFile.page' : 'chatFile.pages', { n: pages }, language);
}

/**
 * The card's meta line: type · size · pages (a PDF whose page count the media library knows) or length (a video or
 * recording). Unknown parts are left out – an upload still on its way has no size yet.
 */
export function fileMeta(file: Pick<Attachment, 'mime' | 'name' | 'size'>, facts: { pages?: number; length?: string } = {}, language?: UiLanguage): string {
  const parts = [typeWord(file, language)];
  if (file.size > 0) parts.push(sizeWord(file.size, language));
  if (facts.pages && facts.pages > 0) parts.push(pagesWord(facts.pages, language));
  if (facts.length) parts.push(facts.length);
  return parts.join(' · ');
}

/** The card's second button: a PDF or picture prints on the desktop; anything else – and every file on a phone – is saved. */
export function secondAction(file: Pick<Attachment, 'mime' | 'name'>, desktop: boolean): 'print' | 'save' {
  const kind = cardKind(file);
  return desktop && (kind === 'pdf' || kind === 'image') ? 'print' : 'save';
}
