// The key a phone's shell keeps a dashboard's document under (pwa/phone-link.ts phoneFrame).
// Owns: that key: letters, digits, '.', '_' and '-', 80 at most, another one for another id. Never: the document.

export function frameKey(id: string): string {
  let hash = 0;
  for (let i = 0; i < id.length; i++) hash = (Math.imul(hash, 31) + id.charCodeAt(i)) >>> 0;
  return `dash-${id.replace(/[^\w.-]/g, '_').slice(0, 50)}-${hash.toString(36)}`;
}
