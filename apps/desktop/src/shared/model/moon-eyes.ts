// Moonwalk's eyes and fingertips inside a page: the script every document of the tab gets in an isolated world of its own, so
// the page can neither see nor call it. read() gives the page as lines, the way it looks, with every thing that can be used
// numbered; spot(i) says where thing i can be pressed now, and that nothing lies over it; the rest sets the cursor or a choice.
// still() waits for the page and no longer than it needs, which is where Moonwalk's speed comes from.
// Which fields hold a secret is decided by the app's one rule (shared/secrets/hidden-fields.ts). What stands in them leaves the
// page in `codes` only, for the tab's own redactor, never in a line, a name or a state.
// The script was tried against many kinds of pages before it came here and is kept as it was tried, long lines included: a
// change here needs the same pages again (test/e2e/browser-moonwalk.test.mjs).
// Owns: the in-page part of a Moonwalk job. Never: reads cookies or storage, or presses anything itself – moon-hands.ts does.

import { PAYMENT_FRAME, SECRET_FIELD } from '../secrets/hidden-fields.ts';
import { MOON_CHECKED } from './moon-checked.ts';
import { MOON_PROOF } from './moon-proof.ts';

/** The name of the isolated world. */
export const MOON_WORLD = 'workforce-moon';

export const MOON_EYES = String.raw`(() => {
  if (window !== window.top || globalThis.__moon) return;
  let rev = 0; let last = performance.now(); let items = []; let lookedAt = null;
  const alive = () => { rev += 1; last = performance.now(); };
  // What the app itself draws over a page (an agent's cursor) hangs hidden beside the body, where no look goes: it is no answer of the page.
  const overlay = (n) => n.nodeType === 1 && n !== document.body && n.getAttribute('aria-hidden') === 'true' && (!n.parentNode || n.parentNode === document.documentElement);
  const cursorMutation = (m) => (m.type === 'childList' ? m.target === document.documentElement && [...m.addedNodes, ...m.removedNodes].every(overlay) : overlay(m.target));
  const observer = new MutationObserver((all) => { if (!all.every(cursorMutation)) alive(); });
  observer.observe(document, { subtree: true, childList: true, attributes: true, characterData: true });
  const echo = (e) => e.type === 'change' && e.target?.matches?.('textarea,input:not([type=checkbox]):not([type=radio]):not([type=file]):not([type=range])'); // Enter or leaving a text field only confirms what was typed; it is no answer of the page
  const events = new AbortController();
  const end = () => { observer.disconnect(); events.abort(); delete globalThis.__moon; };
  for (const type of ['change', 'input', 'toggle', 'submit']) addEventListener(type, (e) => { if (!echo(e)) alive(); }, { capture: true, passive: true, signal: events.signal });

  const flat = (s) => String(s ?? '').replace(/\s+/g, ' ').trim();
  const clip = (s, n) => { s = flat(s); return s.length > n ? ('' + s.slice(0, n - 3) + '...') : s; };
  const PRESS = new Set(['button', 'link', 'menuitem', 'tab', 'option', 'treeitem', 'menuitemcheckbox', 'menuitemradio']);
  const SKIP = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'HEAD', 'META', 'LINK', 'SVG', 'svg', 'OBJECT', 'EMBED', 'AUDIO']);
  const SECRET = '[type=password],[autocomplete*="one-time-code" i],[autocomplete$="-password" i],[autocomplete^="cc-" i],[name*="cvc" i],[name*="cvv" i],[name*="cardnumber" i],[id*="cardnumber" i]';
  // Autark's one rule for fields that hold a secret, per document: the page and every frame that can be read
  const RULE = (document) => { ${SECRET_FIELD}
  return { secretField, pageFields, pageCodes, boxValues }; };
  const PAYS = new RegExp(${JSON.stringify(PAYMENT_FRAME.source)}, 'i'); const rules = new WeakMap();
  const ruleOf = (doc) => { let r = rules.get(doc); if (!r) { r = { ...RULE(doc), all: doc !== document && PAYS.test(doc.location.hostname) }; rules.set(doc, r); } return r; };
  const none = () => ({ fields: new Set(), boxes: new Set(), values: [], loose: [] }); let codes = none(); // what the last reading found
  /** The fields of one document that are never shown, what they hold for the app's own redactor, and the boxes that draw a code. */
  const learn = (doc) => {
    const r = ruleOf(doc); const fields = r.pageFields(); const { groups, single, loose, drawn, sure } = r.pageCodes(fields, r.all);
    const split = groups.flat(); const alone = [...new Set([...single, ...fields.filter((f) => f.matches(SECRET) && !split.includes(f))])];
    for (const f of [...alone, ...split]) codes.fields.add(f);
    for (const f of alone) if (f.value) codes.values.push(String(f.value).slice(0, 2001));
    for (const g of groups) if (r.boxValues(g).some(Boolean)) codes.values.push(r.boxValues(g));
    for (const [f, boxes] of drawn) { codes.values.push([...String(f.value)]); for (const b of boxes) codes.boxes.add(b); }
    for (const run of loose) if (r.boxValues(run).some(Boolean)) codes.loose.push({ run, boxes: r.boxValues(run), sure: sure(run) });
  };
  const secret = (el) => codes.fields.has(el) || el.matches(SECRET) || ruleOf(el.ownerDocument).secretField(el, ruleOf(el.ownerDocument).all);
  const drawn = (n) => { if (codes.boxes.size) for (let at = n.parentElement; at; at = at.parentElement) if (codes.boxes.has(at)) return true; return false; };
  const shown = (el) => el.checkVisibility({ opacityProperty: true, visibilityProperty: true });

  /** The words of an element without the values of fields and choices in it. */
  const words = (el) => { let t = ''; const go = (n) => { for (const c of n.childNodes) { if (c.nodeType === 3) t += drawn(c) ? '*' : c.nodeValue; else if (c.nodeType === 1 && !SKIP.has(c.tagName) && !/^(SELECT|TEXTAREA|BUTTON)$/.test(c.tagName)) { if (c.tagName === 'IMG') t += (' ' + c.alt + ' '); else { t += ' '; go(c); } } } }; go(el); return flat(t); };
  const CLASSNAME = (el) => String(el.className?.baseVal ?? el.className ?? '');
  /** What the makers of icons and buttons call them; the final ones first, so that a doubt falls on their side. */
  const CALLED = [['send', 'send|paper ?plane'], ['delete', 'trash|garbage|bin|delete|remove|erase|löschen|papierkorb'], ['pay', 'pay|buy|checkout|purchase'], ['log out', 'log ?out|sign ?out|power ?off'], ['submit', 'submit|publish'], ['x', 'close|dismiss|times|cross|x ?mark|x'], ['search', 'search|magnif\\w*|find|lens|suche'], ['menu', 'menu|burger|hamburger|dots|kebab|ellipsis|more|options|dropdown|caret|chevron ?down'], ['next', 'next|forward|chevron ?right|arrow ?right'], ['back', 'prev|previous|back|chevron ?left|arrow ?left'], ['edit', 'edit|pen|pencil'], ['settings', 'settings|gear|cog'], ['basket', 'cart|basket|bag'], ['account', 'user|profile|account|avatar|person'], ['home', 'home|logo'], ['filter', 'filter|sort'], ['add', 'add|plus|new'], ['less', 'minus'], ['calendar', 'calendar|date'], ['help', 'help|info|question'], ['copy', 'copy|clipboard'], ['refresh', 'refresh|reload'], ['download', 'download'], ['attach', 'upload|attach|paperclip'], ['print', 'print'], ['star', 'star|favou?rite|heart|bookmark'], ['show', 'eye|show|expand|zoom|fullscreen|maximize'], ['hide', 'hide|collapse'], ['play', 'play|pause|mute|volume'], ['language', 'lang|language|globe']].map(([k, v]) => [k, new RegExp(('(?<![a-zäöü])(?:' + v + ')(?![a-zäöü])'), 'i')]);
  const LAYER = /(?:^|[-_])(?:modal|pop-?up|drawer|overlay|lightbox|banner|dialog|off-?canvas|cookies?)(?![a-z])|^(?:alert|toast|notif[a-z]*|snackbar)(?![a-z])/; const ROW = /(?:^|[-_])(?:item|(?<!flex[-_])row|entry|product|chip|tag|line)(?![a-z])/;
  /** Does a × here close something that lies over the page? A row between the two means that it throws the row away. */
  const inWindow = (el) => {
    const box = el.closest('dialog,[role=dialog],[role=alertdialog],[role=alert],[role=status],[aria-modal=true]');
    for (let p = el, k = 0; p && (box || k < 5); p = p.parentElement, k += 1) {
      if (p === box) return true; const called = ('' + CLASSNAME(p) + ' ' + (p.id ?? '')).replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase().split(/\s+/).map((t) => { const l = LAYER.exec(t); const r = ROW.exec(t); return l && !(r && r.index > l.index) ? 'layer' : r ? 'row' : ''; });
      if (called.includes('layer')) return true; if (k && (/^(?:LI|TR)$/.test(p.tagName) || /^(?:row|listitem|option)$/.test(p.getAttribute('role') ?? '') || called.includes('row'))) return false;
    }
    return false;
  };
  const lastPart = (v) => { const [path, query = ''] = String(v ?? '').split('?'); return ('' + (path.split(/[/#]/).filter(Boolean).at(-1) ?? '') + ' ' + query); };
  /** What a thing without words may be, in brackets; '' when nothing tells it. */
  const hint = (el) => {
    const say = []; for (const p of [el, ...[...el.querySelectorAll('svg,use,i,img,span')].slice(0, 7)]) {
      for (const a of ['title', 'alt', 'data-tooltip', 'data-title', 'data-original-title', 'data-icon', 'data-lucide', 'data-testid', 'data-action', 'name', 'value', 'id']) say.push(p.getAttribute(a)); for (const a of ['href', 'xlink:href', 'src', 'formaction']) say.push(lastPart(p.getAttribute(a)));
      for (const c of CLASSNAME(p).split(/\s+/)) { const w = /^(?:fas?|far|bi|mdi|icons?|ico|lucide|feather|glyphicon|ti|ri|la|ph|btn|button|action|js)[-_]+(.+)$/i.exec(c)?.[1] ?? /^(.+?)[-_]?(?:icon|btn|button)$/i.exec(c)?.[1]; if (w) say.push(w); } // a class like "right-0" says nothing about what it does
    }
    const all = say.filter(Boolean).join(' . ').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[^\p{L}.]+/gu, ' '); const found = CALLED.find(([, re]) => re.test(all))?.[0];
    if (found === 'x') return inWindow(el) ? '(close)' : '(x)'; if (found) return ('(' + found + ')'); if (el.matches('[aria-expanded],[aria-haspopup]:not([aria-haspopup=false])')) return '(menu)';
    if (el.tagName === 'A' && /^https?:/.test(el.href) && !/^#/.test(el.getAttribute('href'))) return ('(' + clip(lastPart(el.getAttribute('href')).replace(/\s*(?:\.\w+)?\s*$/, '') || el.hostname, 30) + ')'); return '';
  };
  /** The name a page gives to a thing for readers, whatever is drawn there. */
  const ariaOf = (el) => { const aria = flat(el.getAttribute('aria-label')); if (aria) return aria; const by = el.getAttribute('aria-labelledby'); return by ? flat(by.split(/\s+/).map((id) => el.getRootNode().getElementById?.(id)?.textContent ?? '').join(' ')) : ''; };
  /** Does a plain button carry words of its own? They are what one reads on it, so a label beside it does not take their place. In a switch or a list the words are its value. */
  const spoken = (el) => el.matches('button,input[type=submit],input[type=button]') && !el.matches('[aria-haspopup],[role]:not([role=button])') && /\p{L}/u.test(el.tagName === 'INPUT' ? el.value : words(el));
  const nameOf = (el) => {
    const aria = ariaOf(el); if (aria) return aria;
    if (el.labels?.length && !spoken(el)) { const t = words(el.labels[0]); if (t) return t; }
    if (el.tagName === 'INPUT' && /^(submit|button|reset)$/.test(el.type)) return flat(el.value) || { submit: 'Submit', reset: 'Reset' }[el.type] || hint(el); if (el.tagName === 'INPUT' && el.type === 'image') return flat(el.alt) || hint(el);
    if (/^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName) || el.isContentEditable) return flat(el.placeholder || el.getAttribute('aria-placeholder') || el.title || el.name || '');
    const t = words(el) || flat(el.title || el.querySelector('[aria-label]')?.getAttribute('aria-label') || el.querySelector('svg title')?.textContent || el.querySelector('[title]')?.title || el.alt || ''); return /^[×✕✖✗❌x]$/i.test(t) ? (inWindow(el) ? '(close)' : '(x)') : t || hint(el);
  };
  const BUTTONS = 'button,input[type=submit],input[type=button],input[type=image],[role=button]'; const submits = (e) => (e.tagName === 'BUTTON' && e.type === 'submit') || (e.tagName === 'INPUT' && /^(submit|image)$/.test(e.type));
  const ICONWORD = /(?:^|\s)material-(?:icons|symbols)/;
  /** What a reader hears a button called, where that is not its whole name: without what is not drawn or is kept from readers, such as a waiting "Sending...", and without the word an icon is made of. '' when it says the same. */
  const heard = (el) => {
    if (!el.firstElementChild || !el.matches(BUTTONS) || ariaOf(el)) return ''; let t = '';
    const go = (n) => {
      const here = getComputedStyle(n).visibility === 'visible';
      for (const c of n.childNodes) {
        if (c.nodeType === 3) { if (here) t += drawn(c) ? '*' : c.nodeValue; continue; }
        if (c.nodeType !== 1 || SKIP.has(c.tagName) || /^(SELECT|TEXTAREA|BUTTON)$/.test(c.tagName) || c.getAttribute('aria-hidden') === 'true' || getComputedStyle(c).display === 'none' || ICONWORD.test(CLASSNAME(c))) continue;
        t += ' '; if (c.tagName === 'IMG') t += c.alt + ' '; else go(c);
      }
    };
    go(el); t = flat(t); return /\p{L}/u.test(t) && t !== nameOf(el) ? t : '';
  };
  /** The label of a button presses that button: it is no thing of its own, or one button would stand there twice under two names. */
  const forButton = (el) => { if (el.matches('a[href],button,input,select,textarea')) return false; for (let at = el; at; at = at.assignedSlot || at.parentElement || at.getRootNode().host) if (at.tagName === 'LABEL') return !!at.control && at.control !== el && at.control.matches(BUTTONS); return false; };
  /** Does a field with this name search? Whole words only: "Research topic", "Versuche" or "How did you find us?" are none. */
  const searchy = (s) => { const w = flat(s).replace(/([a-z])([A-Z])/g, '$1 $2').toLowerCase().split(/[^\p{L}\d]+/u).filter(Boolean); return w[0] === 'find' || (w.length === 1 && /^(?:q|query)$/.test(w[0])) || w.some((x) => /^(?:search|filter)|^such(?:e|en|begriff|feld|wort|text)|^\p{L}{3,}(?<!be|ge|ver|unter)suche$/u.test(x)); };
  const searching = (el) => { if (el.type === 'search' || el.getAttribute('role') === 'searchbox') return true; if (el.type === 'number') return false; const name = nameOf(el); return searchy(name) || ((!name || name === flat(el.name)) && coded(el)); }; const coded = (el) => el.type !== 'number' && [el.name, el.id].some(searchy); // what it is called on the page counts first: "Quantity" with name="q" is no search
  const SEEK = /^(?:\(?(?:search|find|filter)\)?|suchen?|finden|go|los|[🔍🔎\uFE0F]+)?$/iu; const submitOf = (form) => [...form.getRootNode().querySelectorAll('button,input')].find((e) => e.form === form && submits(e));
  /** Is this the form of a search ('search') or of a sign-in ('login')? Else ''. */
  const easy = (form) => {
    const f = [...form.elements].filter((e) => /^(INPUT|TEXTAREA)$/.test(e.tagName) && !/^(hidden|submit|button|reset|image|checkbox|radio)$/.test(e.type) && shown(e)); if (!f.length) return ''; if (form.closest('[role=search],search') || f.every(searching)) return 'search'; if (f.every((e) => searching(e) || coded(e))) { const b = submitOf(form); return b && SEEK.test(nameOf(b)) ? 'search' : ''; }
    const p = f.filter((e) => e.type === 'password'); if (p.length !== 1 || p[0].autocomplete === 'new-password' || f.length > 3) return ''; const said = ('' + (form.getAttribute('aria-label') ?? '') + ' ' + (form.ownerDocument.querySelector('h1,h2')?.textContent ?? '') + ' ' + words(form));
    return !/delet|remov|clos|cancel|transfer|confirm|pay|lösch|kündig|überweis|zahl|bestätig/i.test(said) && (f.length > 1 || /(?:sign|log)[ -]?in|anmeld|einlogg/i.test(said)) ? 'login' : '';
  };
  /** The same for the button itself: only one that is called so, or says nothing but "Submit". "Extend now" stays a button like any other, whatever form it stands in. */
  const sortOf = (b) => { const name = nameOf(b); return SEEK.test(name) || /^submit$/i.test(name) || /(?:sign|log)[ -]?in|log ?on|anmeld|einlogg/i.test(name) ? easy(b.form) : ''; };
  /** What Enter in this field would press: a name = the button of its form, { name, how } = the same in a search or a sign-in, a list = the ones right beside it when there is no form (a chat sends that way), an empty list = nobody can tell. */
  const enterOf = (el) => {
    const form = el.form ?? el.closest('form'); const b = form && submitOf(form); if (b) { const name = nameOf(b); const how = sortOf(b) || (SEEK.test(name) && (searching(el) || coded(el)) ? 'search' : ''); return how ? { name, how } : name; } if (searching(el)) return { name: '', how: 'search' };
    for (let up = el.parentElement, k = 0; up && k < 4 && up !== up.ownerDocument.body; up = up.parentElement, k += 1) { const all = [...up.querySelectorAll(BUTTONS)].filter(shown); if (all.length) return all.slice(0, 3).map(nameOf); if (up.matches('form,dialog,[role=dialog],tr,li')) break; } return [];
  };
  /** Where a real link leads. A link that a script answers ("#", onclick) has no address: nobody can tell from outside what it does. */
  const toOf = (el) => { if (!/^(A|AREA)$/.test(el.tagName) || !el.hasAttribute('href') || !/^https?:$/.test(el.protocol)) return ''; const raw = el.getAttribute('href').trim(); return (/^#/.test(raw) && !/^#[/!]./.test(raw)) || el.matches('[onclick],[data-method],[data-remote],[data-confirm],[data-turbo-method],[download]') ? '' : el.href; };
  /** How much a press on it can do: 'tick' = it only chooses or opens, 'search' and 'login' = the button of such a form, 'soft' = a link or a card, whose name may be a title, 'row' = the same as a row of a list. */
  const howOf = (el, kind) => {
    const role = (el.getAttribute('role') ?? '').split(' ')[0]; if (kind === 'pick' || (kind === 'box' && el.tagName === 'INPUT' && el.form)) return 'tick'; if (kind === 'open' || el.tagName === 'TR' || role === 'row') return 'row'; if (kind) return ''; if (/^(tab|option|treeitem)$/.test(role) || el.tagName === 'SUMMARY') return 'tick';
    const sort = el.form && submits(el) ? sortOf(el) : ''; if (sort) return sort; if (/^(BUTTON|INPUT)$/.test(el.tagName) || /^(button|menuitem)/.test(role)) return ''; return /(?<![a-z])(?:btn|button)(?![a-z])/i.test(CLASSNAME(el)) ? '' : 'soft';
  };
  /** Whether something is drawn in a drawing field: a drawing changes no text, so the page would look the same after it. */
  const small = document.createElement('canvas'); small.width = 40; small.height = 20;
  const ink = (el) => { try { const g = small.getContext('2d', { willReadFrequently: true }); g.imageSmoothingQuality = 'high'; g.clearRect(0, 0, 40, 20); g.drawImage(el, 0, 0, 40, 20); const d = g.getImageData(0, 0, 40, 20).data; let n = 0; for (let i = 4; i < d.length; i += 4) if (Math.abs(d[i] - d[0]) + Math.abs(d[i + 1] - d[1]) + Math.abs(d[i + 2] - d[2]) + Math.abs(d[i + 3] - d[3]) > 16) n += 1; return n ? ('drawn on, ' + Math.ceil(n / 8) + '% covered') : 'empty'; } catch { return ''; } };
  /** What a thing is for the one who works the page: [kind, state] or null for plain content. */
  function kindOf(el, style) {
    const tag = el.tagName; const role = (el.getAttribute('role') ?? '').split(' ')[0]; const off = el.disabled || el.getAttribute('aria-disabled') === 'true' ? ' (off)' : '';
    if (tag === 'INPUT') {
      const t = el.type; if (t === 'hidden') return null;
      if (t === 'checkbox') return ['box', (el.checked ? 'on' : 'off') + off]; if (t === 'radio') return ['pick', (el.checked ? 'on' : 'off') + off];
      if (/^(submit|button|reset|image)$/.test(t)) return ['', off.trim()]; if (t === 'file') return ['upload', (el.files.length ? ('"' + [...el.files].map((f) => f.name).join(', ') + '"') : '') + off];
      const bad = el.matches(':user-invalid') ? (' (!' + clip(el.validationMessage, 80) + ')') : '';
      return ['field', (secret(el) ? (el.value ? 'filled, hidden' : el.type !== 'password' ? 'empty, its text is not shown' : el.autocomplete === 'new-password' ? 'empty, new password' : 'empty, secret') : ('"' + clip(el.value, 300) + '"')) + bad + off];
    }
    if (tag === 'TEXTAREA') return ['field', secret(el) ? (el.value ? 'filled, hidden' : 'empty, its text is not shown') + off : ('"' + clip(el.value, 600) + '"' + off)];
    if (tag === 'SELECT') return ['choice', ((secret(el) ? (el.value ? 'chosen, hidden' : 'nothing chosen yet') : '"' + flat(el.selectedOptions[0]?.label) + '"') + ' of ' + [...el.options].slice(0, 25).map((o) => flat(o.label)).join(' / ') + (el.options.length > 25 ? (' / ... ' + el.options.length) : '') + off)];
    if (el.isContentEditable && !el.parentElement?.isContentEditable) return ['field', ('"' + clip(el.innerText, 600) + '"')];
    if (/^(checkbox|switch)$/.test(role)) return ['box', (el.getAttribute('aria-checked') === 'true' ? 'on' : 'off') + off]; if (role === 'radio') return ['pick', (el.getAttribute('aria-checked') === 'true' ? 'on' : 'off') + off];
    if (tag === 'BUTTON' || tag === 'SUMMARY' || (tag === 'A' && el.hasAttribute('href')) || PRESS.has(role)) return ['', [/true|page/.test(el.getAttribute('aria-pressed') ?? el.getAttribute('aria-selected') ?? el.getAttribute('aria-current') ?? '') ? 'on' : '', off.trim()].filter(Boolean).join(' ')];
    if (tag === 'CANVAS') return ['drawing field', ink(el)]; if (el.draggable && tag !== 'IMG' && tag !== 'A') return ['item', ''];
    if (/^(grab|move)$/.test(style.cursor)) return ['item', ''];
    if (el.hasAttribute('onclick') || (style.cursor === 'pointer' && tag !== 'LABEL' && el.parentElement && getComputedStyle(el.parentElement).cursor !== 'pointer')) return ['', ''];
    return null;
  }
  const inner = 'a[href],button,input:not([type=hidden]),select,textarea,[role=button],[role=link],[role=checkbox],[contenteditable=""],[contenteditable=true]';

  const inside = (frame) => { try { return frame.contentDocument; } catch { return null; } };
  const beside = (it) => clip(words(it.up).replace(it.name, ''), 40);
  /** Is thing i still what it was when the page was read? A list that filters itself puts other rows into the same places. */
  const other = (it) => clip(it.say(), 140) !== it.name || (it.up && (!it.up.contains(it.box) || beside(it) !== it.about));

  ${MOON_CHECKED}
  ${MOON_PROOF}
  function scan() {
    items = []; codes = none(); learn(document); const lines = []; let line = null; let row = 0; const marked = new Map();
    const end = () => { if (line?.parts.length) lines.push(line); line = null; };
    const put = (part, r) => { line ??= { parts: [], t: Infinity, b: -Infinity, l: Infinity, r: -Infinity }; line.parts.push(part); if (r && r.height) { line.t = Math.min(line.t, r.top); line.b = Math.max(line.b, r.bottom); line.l = Math.min(line.l, r.left); line.r = Math.max(line.r, r.right); } };
    const gap = (s) => { if (line?.parts.length && line.parts.at(-1) !== s) { if (line.parts.at(-1) === ' ' && s === ' | ') line.parts.pop(); if (line.parts.at(-1) !== ' | ') line.parts.push(s); } };
    const thing = (el, kind, state, say, box = el) => { items.push({ el, box, kind, state, say, name: clip(say(), 140) }); put(items.length - 1, box.getBoundingClientRect()); };
    const range = document.createRange();
    const walk = (node, bare) => {
      if (node.nodeType === 3) { const t = node.nodeValue; if (bare || !t.trim()) { if (t && line) gap(' '); return; } if (/^\s/.test(t)) gap(' '); range.selectNodeContents(node); put(drawn(node) ? '*' : flat(t), range.getBoundingClientRect()); if (/\s$/.test(t)) gap(' '); return; }
      if (node.nodeType !== 1 || SKIP.has(node.tagName)) return;
      const el = node; const tag = el.tagName; const style = getComputedStyle(el); const through = style.display === 'contents';
      if (tag === 'BR') { if (row) gap(' '); else end(); return; }
      if (tag === 'LABEL' && el.control && !shown(el.control) && shown(el)) { const k = kindOf(el.control, style); if (k) { marked.set(el.control, 1); thing(el.control, k[0], k[1], () => words(el) || nameOf(el.control), el); return; } } // a drawn tick box or a hidden file field behind its label
      if (!through && !shown(el)) return; if (el.getAttribute('aria-hidden') === 'true' && !el.contains(document.activeElement)) return;
      const block = !through && !style.display.startsWith('inline') && style.float === 'none'; const cell = tag === 'TD' || tag === 'TH' || /^(cell|gridcell|columnheader)$/.test(el.getAttribute('role') ?? '');
      const isRow = (tag === 'TR' || el.getAttribute('role') === 'row') && !el.querySelector('table'); // a row is one line, whatever stands in its cells
      const edge = () => { if (row) gap(cell ? ' | ' : ' '); else if (block) end(); };
      edge(); if (isRow) { end(); row += 1; }
      let k = marked.has(el) ? null : kindOf(el, style); if (k && forButton(el)) k = null;
      const deep = k && !k[0] && el.querySelector(inner); // a pressable card with buttons of its own: both
      if (k && !deep) thing(el, k[0], k[1], () => nameOf(el));
      else if (tag === 'IMG' || tag === 'VIDEO') { const alt = flat(el.alt ?? el.title); if (alt && !bare) put(('(picture: ' + clip(alt, 60) + ')'), el.getBoundingClientRect()); }
      else if (tag === 'IFRAME') { let doc = null; try { doc = el.contentDocument; } catch { /* another site's frame */ } if (doc?.body) { learn(doc); walk(doc.body, false); } else if (el.getBoundingClientRect().height > 40) put(('(a frame of ' + flat(el.src).slice(0, 60) + ', not readable here)'), el.getBoundingClientRect()); }
      else {
        if (deep) thing(el, 'open', k[1], () => clip(words(el), 60));
        if (/^H[1-4]$/.test(tag) && !bare && !row) put('# ', null);
        const quiet = bare || (tag === 'LABEL' && !!el.control && !(el.control.matches(BUTTONS) && nameOf(el.control) !== words(el))); // the label's words stand in the field's name
        for (const c of (el.shadowRoot ?? el).childNodes) { if (c.tagName === 'SLOT') for (const s of c.assignedNodes({ flatten: true }).length ? c.assignedNodes({ flatten: true }) : c.childNodes) walk(s, quiet); else walk(c, quiet); }
      }
      if (isRow) row -= 1; edge(); if (isRow) end();
    };
    // a window in front of the page is all that can be used
    const fronts = [...document.querySelectorAll('dialog[open],[role=dialog],[role=alertdialog],[aria-modal=true]')].filter((d) => shown(d) && (d.getAttribute('aria-modal') === 'true' || (d.tagName === 'DIALOG' && d.matches(':modal'))));
    const root = fronts.at(-1) ?? document.body; if (root) walk(root, false); end();
    // pieces that stand side by side become one line, as they look
    const out = []; const only = (l) => l.parts.every((p) => typeof p === 'number' || !p.trim());
    for (const l of lines) {
      const before = out.at(-1); const mid = (x) => (x.t + x.b) / 2;
      if (before && l.b > l.t && before.b > before.t && mid(l) > before.t && mid(l) < before.b && mid(before) > l.t && mid(before) < l.b && l.l >= before.r - 2 && before.parts.length < 40) { before.parts.push(only(l) && only(before) ? ' ' : ' | ', ...l.parts); before.r = Math.max(before.r, l.r); before.t = Math.min(before.t, l.t); before.b = Math.max(before.b, l.b); } else out.push(l);
    }
    // the same button in many rows: what stands beside it tells them apart
    const same = new Map(); for (const i of items) { const key = ('' + i.kind + '|' + i.name); if (!same.has(key)) same.set(key, []); same.get(key).push(i); }
    for (const group of same.values()) { if (group.length < 2) continue; for (const i of group) { let up = i.el; while (up.parentElement && !group.some((g) => g !== i && up.parentElement.contains(g.el))) up = up.parentElement; i.up = up; i.about = beside(i); } }
    const on = hand();
    lookedAt = on;
    return { title: flat(document.title), url: location.href, front: fronts.length > 0, lines: out.map((l) => l.parts), items: items.map(({ el, kind, state, name, about }) => ({ kind, state, name, label: kind ? '' : clip(heard(el), 140), about: about ?? '', how: howOf(el, kind), to: kind ? '' : toOf(el), enter: kind === 'field' ? enterOf(el) : null })), focus: items.findIndex((i) => i.el === on || i.box === on), rev,
      codes: { values: codes.values, loose: codes.loose.map(({ run, boxes, sure }) => ({ items: run.map((f) => items.findIndex((i) => i.el === f)).filter((i) => i >= 0), boxes, sure })) } };
  }

  /** The thing the next key goes to, also inside a frame or a part with its own tree. */
  function hand() { let on = document.activeElement; while (on?.shadowRoot?.activeElement ?? (on?.tagName === 'IFRAME' && inside(on)?.activeElement)) on = on.shadowRoot?.activeElement ?? inside(on).activeElement; return on; }
  /** What a press from the tab would hit, including covers over a frame or inside a shadow tree. */
  function hitAt(x, y, doc) {
    for (let here = document; here;) {
      let hit = here.elementFromPoint(x, y);
      while (hit?.shadowRoot) {
        const child = hit.shadowRoot.elementFromPoint(x, y);
        if (!child) return null;
        if (child === hit) break;
        hit = child;
      }
      if (here === doc) return hit;
      if (hit?.tagName !== 'IFRAME') return null;
      const r = hit.getBoundingClientRect();
      x -= r.left + hit.clientLeft; y -= r.top + hit.clientTop;
      here = inside(hit);
    }
    return null;
  }
  /** An icon belongs to its button. A button or a link in a clickable row never belongs to the row. */
  function belongs(hit, it) {
    for (let at = hit; at; at = at.assignedSlot || at.parentElement || at.getRootNode().host) {
      if (at === it.el) return true;
      if (at.tagName === 'LABEL' && at.control) return at.control === it.el && !at.matches('[onclick],[onpointerdown],[onmousedown]');
      if (at.matches('iframe,object,embed,a[href],area[href],audio[controls],video[controls],[tabindex],[data-action],[onmousedown],[onpointerdown],[role=combobox],[role=slider],[role=textbox]')) return false;
      if (kindOf(at, getComputedStyle(at))) return false;
    }
    return false;
  }
  /** A point on this thing, not merely inside its rectangle. With a point given, test that very point. */
  function spot(i, point) {
    const it = items[i]; const el = it?.box;
    if (!el?.isConnected || !it.el.isConnected || !shown(el)) return { gone: true };
    if (other(it) || (el !== it.el && el.control !== it.el)) return { changed: true };
    if (it.el.disabled) return { off: true };
    const view = el.ownerDocument.defaultView;
    if (!view) return { gone: true };
    let r = el.getBoundingClientRect();
    if (!point && (r.top < 0 || r.left < 0 || r.bottom > view.innerHeight || r.right > view.innerWidth)) {
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }); r = el.getBoundingClientRect();
    }
    const first = el.getClientRects().length > 1 && getComputedStyle(el).display === 'inline' ? el.getClientRects()[0] : r;
    if (!first.width || !first.height) return { gone: true };
    let dx = 0; let dy = 0;
    for (let w = view; w !== window; w = w.parent) {
      const frame = w.frameElement;
      if (!frame || w === w.parent) return { gone: true };
      const box = frame.getBoundingClientRect();
      // The offset alone does not map pixels in a scaled frame.
      if (Math.abs(frame.offsetWidth - box.width) > 1 || Math.abs(frame.offsetHeight - box.height) > 1) return { off: true };
      dx += box.left + frame.clientLeft; dy += box.top + frame.clientTop;
    }
    const choices = [[0.5, 0.5], [0.25, 0.5], [0.75, 0.5], [0.1, 0.2], [0.9, 0.8], [0.1, 0.8], [0.9, 0.2]];
    const points = point ? [point] : choices.map(([a, b]) => ({ x: Math.round(dx + first.left + first.width * a), y: Math.round(dy + first.top + first.height * b) }));
    let over;
    for (const { x, y } of points) {
      const hit = hitAt(x, y, el.ownerDocument);
      if (belongs(hit, it)) return { x, y, w: r.width, h: r.height, left: r.left + dx, top: r.top + dy };
      if (hit) over ??= clip(words(hit) || hit.tagName, 50);
    }
    return over ? { over } : { off: true };
  }
  /** A standalone key must still go where the look found focus; a fill must go to that exact field. */
  function holds(i, site, expected) {
    const el = i === null ? lookedAt : items[i]?.el;
    if (!el?.isConnected || el !== hand() || el.tagName === 'IFRAME') return false;
    if (i === null) return expected === undefined || el === items[expected]?.el;
    return shown(el) && !el.disabled && !el.readOnly && (!site || (location.hostname === site && el.type === 'password'));
  }
  /** Puts the cursor into field i: all = its text is marked and will be replaced, else the cursor stands at the end. */
  function cursor(i, all) {
    const el = items[i]?.el; if (!el?.isConnected) return { gone: true }; if (el.disabled || el.readOnly) return { off: true };
    el.scrollIntoView({ block: 'nearest', behavior: 'instant' }); el.focus({ preventScroll: true });
    if (!holds(i)) return { off: true };
    if (el.isContentEditable) { const s = el.ownerDocument.getSelection(); s.selectAllChildren(el); if (!all) s.collapseToEnd(); return { had: el.innerText.length }; }
    if (/^(date|time|datetime-local|month|week|color|range)$/.test(el.type)) return { set: true };
    if (all) el.select?.(); else { try { el.setSelectionRange(el.value.length, el.value.length); } catch { /* a number field */ } }
    return { had: (el.value ?? '').length, live: el.type === 'search' || /^(combobox|searchbox)$/.test(el.getAttribute('role') ?? '') || el.hasAttribute('list') || el.hasAttribute('aria-autocomplete') || searching(el) };
  }
  /** Marks a piece of what stands in field i, so that the next typing replaces only that. */
  function mark(i, old) { const el = items[i]?.el; if (!el?.isConnected) return { gone: true }; if (el.value === undefined) return { off: true }; const at = el.value.indexOf(old); if (at < 0) return { missing: true }; el.focus({ preventScroll: true }); if (!holds(i)) return { off: true }; el.setSelectionRange(at, at + old.length); return { had: 1 }; }
  /** Sets a choice list to the entry with these words, or a date, time or slider to this value, with the events a person causes. */
  function set(i, text) {
    const el = items[i]?.el; if (!el?.isConnected) return { gone: true };
    if (el.matches(':disabled')) return { off: true };
    if (el.tagName === 'SELECT') { const want = flat(text).toLowerCase(); const all = [...el.options]; const text0 = (x) => flat(x.label).toLowerCase(); const same = all.filter((x) => text0(x) === want);
      const whole = new RegExp(('(?<![\\p{L}\\d]|\\d[.,])' + want.replace(/[.*+?^$\{}()|[\]\\]/g, '\\$&') + '(?![\\p{L}\\d]|[.,]\\d)'), 'u'); const no = /(?<!\p{L})(?:not|no(?= \p{L})|non|never|without|except|nicht|kein\p{L}*|ohne|außer)(?!\p{L})/u; // "20" is not "200", "paid" is not "not paid"
      const fit = same.length ? same : all.filter((x) => whole.test(text0(x)) && (no.test(want) || !no.test(text0(x)))); if (!fit.length) return { missing: true, all: all.slice(0, 25).map((x) => flat(x.label)) }; if (fit.length > 1) return { many: fit.slice(0, 8).map((x) => flat(x.label)) }; if (fit[0].matches(':disabled')) return { off: true }; if (el.multiple) fit[0].selected = true; else el.selectedIndex = fit[0].index; }
    else { const was = el.value; el.value = text; if (text && !el.value) { el.value = was; return { wrong: { date: '2026-12-31', time: '18:30', 'datetime-local': '2026-12-31T18:30', month: '2026-12', week: '2026-W52', color: '#ff8800' }[el.type] ?? 'something else' }; } }
    el.dispatchEvent(new Event('input', { bubbles: true })); el.dispatchEvent(new Event('change', { bubbles: true })); return { had: 1 };
  }
  const kind = (i) => { const el = i === null ? lookedAt : items[i]?.el; return !el?.isConnected ? { gone: true } : i !== null && other(items[i]) ? { changed: true } : { tag: el.tagName, type: el.type ?? '' }; };
  /** Scrolls thing i, or the page, by most of its height; a list that loads more on the way does so. */
  function scroll(i, dir) { let el = i === null ? null : items[i]?.el; while (el && !(el.scrollHeight > el.clientHeight + 4 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement; const t = el ?? document.scrollingElement; const was = t.scrollTop; t.scrollBy({ top: dir * t.clientHeight * 0.85, behavior: 'instant' }); return { moved: t.scrollTop !== was }; }
  /** Shows the line with these words and gives its place. */
  function find(text) { const want = flat(text).toLowerCase(); let best = null; const go = (n) => { for (const c of n.children) { if (flat(c.innerText ?? '').toLowerCase().includes(want) && shown(c)) { best = c; go(c); return; } } }; go(document.body); if (!best) return null; const r0 = best.getBoundingClientRect(); if (r0.top < 0 || r0.bottom > innerHeight) best.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = best.getBoundingClientRect(); return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) }; }
  /** Resolves when the page has not changed for "quiet" ms, at the latest after "max". */
  const still = (quiet, max) => new Promise((done) => { const t0 = performance.now(); const look = () => { const t = performance.now(); if ((document.readyState !== 'loading' && t - last >= quiet) || t - t0 >= max) done({ rev, ready: document.readyState, never: t - last < quiet }); else setTimeout(look, 8); }; look(); });
  globalThis.__moon = { el: (i) => items[i]?.el, hand, read, unchanged, permits, landed, spot, cursor, holds, end, mark, set, kind, scroll, find, still, rev: () => rev };
})();`;
