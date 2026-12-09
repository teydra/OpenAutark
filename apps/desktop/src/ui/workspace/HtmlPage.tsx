// 08.12.2026: an HTML file as the page it is, never as its code (a letter written as .html showed its source) – one
// frame for the Media tab (a stored file) and the file tab (a path). `sandbox=""` gives the page no script, no forms, no
// popups and an origin of its own. The app's CSP is not what holds it: a srcdoc inherits it, and it allows 'self' and
// wf-file: loads – so pageDoc puts the page policy first (HTML_PAGE_CSP: nothing fetched). A link in the page that
// navigates the frame is checked against the app's frame-src (desktop: wf-sandbox: and wf-file: only – no web page).
// Owns: that frame. Never: allows scripts or the app's origin to a file's page.

import { pageDoc } from '../../shared/files/html-page.ts';

export function HtmlPage(props: { html: string; title: string }) {
  return <iframe class="pane-html" sandbox="" srcdoc={pageDoc(props.html)} title={props.title} />;
}
