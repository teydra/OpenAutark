// 2.1.113 (Stanislaus, 22.12.2026: "Wenn er eine Webseite hat, die er gut findet, soll das bitte angeben … in ein
// Feedback-System … mit so einem Format"): a good place as an agent reports it. It travels as ordinary feedback in one fixed
// form of three lines, so the receiving company tells it from a problem report by its first line and keeps it in a list
// instead of making a task of it (feedback/receive.ts). From that list a person or an agent fills resources/skills/skills/places.md.
// It names the place, the craft and a short reason: never the page's whole address, the task or the company it came from.
// Owns: that form, both ways, and the list's lines. Never: sends (tools/builtin/feedback.ts) or changes the lists.

import { appendFileSync, mkdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { siteOf } from '../../shared/model/security-settings.ts';

export interface GoodPlace { site: string; topic: string; why: string }

const line = (text: string, max: number): string => text.replace(/\s+/g, ' ').trim().slice(0, max);

/** "https://github.com/a/b/tree/x?y" → "github.com/a/b", "https://www.reddit.com/r/diy/…" → "reddit.com/r/diy", any other address → its domain; '' for none. */
export function placeOf(given: string): string {
  let url: URL;
  try { url = new URL(/^https?:\/\//i.test(given.trim()) ? given.trim() : `https://${given.trim()}`); } catch { return ''; }
  const site = siteOf(url.hostname);
  if (!/^(?:[a-z0-9-]+\.)+[a-z][a-z0-9-]+$/.test(site)) return '';
  const inside = site === 'github.com' ? /^\/[\w.-]+\/[\w.-]+/ : site === 'reddit.com' ? /^\/r\/\w+/ : undefined;
  return `${site}${inside?.exec(url.pathname)?.[0] ?? ''}`;
}

export const goodPlaceText = (place: GoodPlace): string => `Good place: ${place.site}\nTopic: ${line(place.topic, 80)}\nWhy: ${line(place.why, 200)}`;

/** The report behind a feedback text, when it is one in exactly this form. */
export function readGoodPlace(text: string): GoodPlace | undefined {
  const match = /^Good place: (\S{4,120})\nTopic: ([^\n]{0,80})\nWhy: ([^\n]{0,200})$/.exec(text.trim().replace(/\r\n/g, '\n'));
  return match && placeOf(match[1]) === match[1] ? { site: match[1], topic: match[2], why: match[3] } : undefined;
}

/** The receiving company's list, one line a report: day, place, topic, reason, the report's id (which keeps a second fetch from counting twice). A cell that a table program would run as a formula starts with a '. */
export const placesFile = (data: string): string => path.join(data, 'feedback', 'good-places.tsv');

export function keepGoodPlace(data: string, place: GoodPlace, id: string, at: number): void {
  const file = placesFile(data);
  let held = '';
  try { held = readFileSync(file, 'utf8'); } catch { /* the first one */ }
  if (held.includes(`\t${id}\n`)) return;
  mkdirSync(path.dirname(file), { recursive: true });
  appendFileSync(file, `${[new Date(at).toISOString().slice(0, 10), place.site, place.topic, place.why, id].map((cell) => cell.replace(/\t/g, ' ').replace(/^(?=[=+@-])/, "'")).join('\t')}\n`);
}
