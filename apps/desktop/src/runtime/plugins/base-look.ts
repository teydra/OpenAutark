// What a plugin's page looks like before it says anything about looks: Autark's font and text colour, light and dark. So a
// page of three lines already belongs to the app, and its author learns no variable for it. It stands before every rule of
// the page and names only tags, so any rule of the author wins, `* { … }` included: that one meets the page's own tags,
// which only inherit from here. No size, no space and no ground: these would move or cover what an author lays out.
// Owns: these rules and their place in the document. Never: the wf helper's place (http/sandbox.ts, main/protocols/rules.ts)
// or the values behind the variables (ui/blocks/host.ts).

const LOOK = '<style>html{font-family:var(--wf-font,system-ui,sans-serif);color:var(--wf-fg)}button,input,select,textarea{font-family:inherit}</style>';

/** The page with that look first: in its head, or in front of a page that is written without one. */
export function withLook(html: string): string {
  if (!/^\s*(?:<!doctype[^>]*>\s*)?<html[\s>]/i.test(html)) return LOOK + html;
  const place = /<head(?:\s[^>]*)?>/i.test(html) ? /<head(?:\s[^>]*)?>/i : /<html[^>]*>/i;
  return html.replace(place, (tag) => tag + LOOK);
}
