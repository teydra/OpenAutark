// The Context view's text (CEO 15.12. + 17.12.2026: the complete, real context, the same on every device): the last request
// an agent's model was sent (runtime/context/model-request.ts, the one source, synced as it is), read as plain sections –
// short settings (numbers, single words) together, each long field and each message or item under its own title, its
// text as written (no JSON quoting). The same pure function on PC and phone, so one snapshot reads the same everywhere. A cut snapshot: the raw end.
// Owns: sectioning and the token estimate. Never: changes, redacts or fetches the snapshot.

export interface ContextSection { title: string; text: string }

const SHORT = 120;

/** Text of a value as the model reads it: strings raw, message parts by their text, anything else as indented JSON. */
function plain(value: unknown): string {
  if (typeof value === 'string') return value;
  if (Array.isArray(value)) return value.map(plain).join('\n\n');
  if (value && typeof value === 'object') {
    const v = value as Record<string, unknown>;
    if (typeof v.text === 'string' && Object.keys(v).every((key) => key === 'text' || key === 'type')) return v.text;
    if ('content' in v && Object.keys(v).every((key) => key === 'content' || key === 'role' || key === 'type')) return plain(v.content);
  }
  return JSON.stringify(value, null, 2) ?? String(value);
}

function label(item: unknown): string {
  if (!item || typeof item !== 'object') return '';
  const v = item as Record<string, unknown>;
  const name = [v.role, v.type, v.name].find((x) => typeof x === 'string');
  return name ? ` · ${name as string}` : '';
}

function walk(value: unknown, path: string, out: ContextSection[], settings: string[]): void {
  if (Array.isArray(value) && path && !/(^|\.)tools$/.test(path) && value.some((item) => item && typeof item === 'object')) {
    value.forEach((item, i) => out.push({ title: `${path} ${i + 1}${label(item)}`, text: plain(item) }));
  } else if (value && typeof value === 'object' && !Array.isArray(value) && plain(value).startsWith('{')) {
    for (const [key, inner] of Object.entries(value)) walk(inner, path ? `${path}.${key}` : key, out, settings);
  } else {
    const text = plain(value);
    if (path && text.length <= SHORT && (typeof value === 'number' || typeof value === 'boolean' || (typeof value === 'string' && !/\s/.test(text)))) settings.push(`${path}: ${text}`);
    else out.push({ title: path || 'Request', text });
  }
}

/** The snapshot's sections, settings first; text that is no JSON (an end-only snapshot) is one section as it is. */
export function contextSections(raw: string): ContextSection[] {
  let body: unknown;
  try { body = JSON.parse(raw); } catch { return [{ title: 'Request (end only)', text: raw }]; }
  const out: ContextSection[] = [], settings: string[] = [];
  walk(body, '', out, settings);
  return settings.length ? [{ title: 'Settings', text: settings.join('\n') }, ...out] : out;
}

/** About how many tokens the sections hold (4 characters a token); the provider's own count may differ. */
export const contextTokens = (sections: readonly ContextSection[]): number =>
  Math.round(sections.reduce((sum, section) => sum + section.text.length, 0) / 4);
