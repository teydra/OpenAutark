// What stands in one event of a Live session (live-webrtc.ts): its fields under the names either dialect gives them.
// Owns: reading an event or an error. Never: acting on one.

export function parseJson(text: string): Record<string, unknown> | undefined {
  try { const value = JSON.parse(text) as unknown; return value && typeof value === 'object' ? value as Record<string, unknown> : undefined; } catch { return undefined; }
}

export function errorText(text: string): string {
  const json = parseJson(text);
  const error = json?.error as Record<string, unknown> | string | undefined;
  const message = typeof error === 'string' ? error : typeof error?.message === 'string' ? error.message : typeof json?.detail === 'string' ? json.detail : '';
  return (message || text).slice(0, 300);
}

export function deltaText(event: Record<string, unknown>): string {
  if (typeof event.delta === 'string') return event.delta;
  const item = event.item as Record<string, unknown> | undefined;
  if (typeof item?.text === 'string') return item.text;
  return typeof event.text === 'string' ? event.text : '';
}

export function turnOf(event: Record<string, unknown>): Record<string, unknown> | undefined {
  return (event.turn ?? event.item) as Record<string, unknown> | undefined;
}

export function contentText(content: unknown): string {
  if (typeof content === 'string') return content.trim();
  if (!Array.isArray(content)) return '';
  return content.map((part) => (part && typeof (part as Record<string, unknown>).text === 'string' ? (part as Record<string, unknown>).text as string : '')).join(' ').trim();
}
