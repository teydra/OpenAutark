// Moonwalk: the proof that a page shows exactly the one final press an agent allowed (moon-permit.ts), right before the press and
// again at each of its events, where a press that no longer fits is stopped before the page hears of it.
// The comparison is a closed list. Whatever the form shows or holds has to be named by the permission or be a known part of
// every form; anything else leaves the press to the agent, with its words, so that the agent can look and name it. A list of
// what is dangerous was tried first and lost: each review found one more way to show a Cc, a file or a quote.
// The measure: this press catches whatever the agent would see in a fresh snapshot before a press of its own, and whatever the form
// hands to its server, with the names of its fields and the address it goes to. What a page keeps in its scripts, in marks of its
// own or in a hidden text, or changes while it answers the press, would escape the agent's own press as well, and escapes this one.
// What the permission names under "also" the agent has read whole and accepted; there only money and plain words for something else
// than a message still stop the press.
// Known and left, because the agent sees no more of it, or a site that means well shows the same: a name under "also" counts
// wherever it stands; what is further than 120 px away, in a frame above the form or in an open window beside it; the files of an
// open chat in a column at its side; recipients folded into "…"; a free sentence as the label of an empty field; a form that goes
// to another host; which link of a bar is marked as the current one; somebody's account in a footer under the form.
// The other way round some ordinary pages go back to the agent: "Submit", a price in a sentence, "?to=" in the address of the page,
// and the first message of a chat with a field of one line; a title that stands beside the form and not above it; a recipient drawn
// as a chip that is a button or that no label is tied to; a chat whose name stands in no heading and no header; a button whose own
// value, or whose icon by name, is no word for sending; a button with somebody's account under a chat; two fields of one name; two
// ticked boxes without a name, one beside the messages of a chat whose field has one line, and one outside the form.
// Owns: the comparison inside the isolated world. One line why not leaves it; of a hidden field or a text only its name.
// Never: reads the job's prose, judges what a page says after the press, or lets a doubt pass.
// Included by moon-eyes.ts; scan, items, clip, words, nameOf, secret, searching, shown and events come from there.

import { GROUPS, KEYS, MANY, MARKS, NOTICE, OTHER, SENDS } from './moon-permit.ts';

const list = (...parts: string[]) => new RegExp(`^(?:${parts.join('|')})$`, 'u');
/** Words every form has, in small letters: they say nothing about who gets what. */
const TITLES = list(
  'to|cc|bcc|cc ?/? ?bcc|subject|(?:your |new |write a |type a |write your )?message|(?:your |full |first |last )?name|(?:your )?e-?mail(?: address)?|(?:your )?(?:phone|telephone)(?: number)?',
  'compose(?: (?:message|e-?mail))?|new (?:e-?mail|chat)|write (?:an? )?e-?mail|contact(?: us| form)?|get in touch|write to us|send us (?:a message|an e-?mail)',
  'online|offline|active now|draft|(?:draft )?saved|[(]?(?:required|optional)[)]?|required fields?',
  'an|betreff|(?:ihre |deine |neue )?nachricht|nachricht (?:schreiben|eingeben)|(?:ihr |dein |vor|nach)?name|(?:ihre |deine )?e-?mail-?adresse|telefon(?:nummer)?|neue e-?mail|e-?mail schreiben',
  'verfassen|kontakt(?:formular)?|kontaktieren sie uns|schreiben sie uns|jetzt aktiv|entwurf|(?:entwurf )?gespeichert|pflichtfeld(?:er)?',
);
/** Over a letter or a chat: in the row of such a title a × closes the window. */
const TITLE = /^(?:compose(?: .*)?|new (?:message|e-?mail|chat)|write .*|contact(?: us| form)?|get in touch|send us .*|neue .*|verfassen|.* (?:schreiben|verfassen)|kontakt(?:formular)?)$/;
/** What a page calls its own parts for readers; it says where one is, not who gets what. */
const PLACES = list(
  '(?:(?:new |your )?(?:message|reply|chat|e-?mail|mail|contact|text|feedback|rich text|site|page|main) )?(?:composer|compose|form|editor|toolbar|actions?|input|box|area|field|footer|header|content|body|window|thread|tools)',
  '(?:text )?formatting(?: (?:toolbar|options|tools))?|(?:chat |message )?(?:messages|conversations?|history)|chat|conversation|contact|banner|required',
  '(?:neue )?(?:nachrichten|antwort|chat|kontakt|e-?mail|text)?-?(?:formular|editor|leiste|symbolleiste|aktionen|eingabe|eingabefeld|feld|bereich|verlauf|fenster)|formatierung(?:sleiste|soptionen)?|nachrichten|unterhaltung|konversation|kontakt|hauptinhalt',
);
const RIGHTS = /^(?:©|\(c\)|copyright)[ \d©–-]*[\p{L}\p{N} .,&'-]{0,60}$/u;
/** A list that turns the page itself, not the message. */
const PAGEWIDE = /(?<![a-zäöü])(?:language|sprache|locale|lang|country|land|region|currency|währung|theme|design|appearance)(?![a-zäöü])/i;
/** Buttons that stand beside a letter or a chat; they are not pressed, and what they did shows elsewhere. */
const TOOLS = list(
  'bold|italics?|underlined?|strikethrough|(?:bullet|bulleted|numbered) list|undo|redo|(?:remove|clear) formatting|formatting(?: options)?|(?:text )?colou?r|font(?: size)?|indent|outdent|align(?: (?:left|right|center))?',
  '(?:(?:insert|add) )?(?:an? )?(?:link|emojis?|smileys?|gifs?|stickers?|images?|photos?|pictures?)|attach(?: (?:an? )?(?:files?|images?|photos?))?|add (?:an? )?(?:attachments?|files?)',
  'discard(?: draft)?|cancel|close|minimi[sz]e|maximi[sz]e|full ?screen|save(?: as)? draft|reset|clear(?: form)?|back|menu|more(?: options)?|options|help|info|search|settings',
  '(?:start (?:an? )?)?(?:(?:voice|video|audio|phone) )?call|(?:record (?:an? )?)?voice message',
  'fett|kursiv|unterstrichen|durchgestrichen|rückgängig|wiederholen|formatierung|(?:link|bild|foto|emoji) einfügen|(?:datei(?:en)? )?anhängen|(?:anhang|datei) hinzufügen',
  '(?:entwurf )?verwerfen|abbrechen|schließen|minimieren|maximieren|vollbild|entwurf speichern|zurücksetzen|zurück|menü|mehr|(?:weitere )?optionen|hilfe|suchen?|einstellungen|(?:video|sprach)?anruf|anrufen|sprachnachricht(?: aufnehmen)?',
  '[(](?:search|menu|next|back|edit|settings|basket|account|home|filter|add|less|calendar|help|copy|refresh|attach|print|star|show|hide|play|language)[)]',
);
const COUNT = /^(?:\d+ ?\/ ?\d+|\d+ (?:characters?|chars?|words?|zeichen|wörter)(?: (?:left|remaining|übrig|verbleibend))?)$/;
/** What takes something away again: a recipient, a file. */
const AWAYS = /\((?:x|close|delete)\)|[×✕✖✗❌]|remove|delete|entfernen|löschen/gi;
const COIN = '(?:[€$£¥₿]|(?<![a-zäöü])(?:eur|euros?|usd|chf|gbp|dollars?|btc|eth)(?![a-zäöü]))';
const AMOUNT = new RegExp(`${COIN}\\s*\\d[\\d.,' ]*|\\d[\\d.,' ]*(?:[-–]\\s*)?${COIN}`, 'gi');
const MONEY = /(?<![a-zäöüß])(?:amount|betrag|iban|bic|card(?:number)?|(?:kredit)?karte(?:nnummer)?|cvc|cvv|price|preis|donation|spende|payment|zahlung|bid|gebot)(?![a-zäöüß])/i;
/** What a server puts into its own forms against forged ones; it says nothing about the content. */
const TOKEN = /^(?:[\w-]*(?:csrf|xsrf)[\w-]*|authenticity_token|_token|[\w-]*nonce|__(?:viewstate|viewstategenerator|eventvalidation|requestverificationtoken)|utf8|(?:g-recaptcha|h-captcha|cf-turnstile)-response|form_build_id|form_token)$/i;
/** A hidden field of this name says who gets it: naming the field is not enough, its value has to be a named one. */
const WHO = /(?<![a-zäöü])(?:b?cc|to|an|recipients?|empfänger|receivers?)(?![a-zäöü])/i;
const ADDRESS = /[^\s<>"'()[\],;:=/?&@]+@[^\s<>"'()[\],;:=/?&@]+\.[a-z]{2,}/gi;
/** A hidden field of this name may repeat the message; under any other name the same words may be a second subject or a signature. */
const COPY = /^(?:(?:plain|html|raw|hidden|rich|message|mail|e-?mail)[_-]?)?(?:body|message|msg|content|text|comment|nachricht|html)(?:[_-]?(?:body|html|text|plain|content|raw|input))?$/i;
/** In the address of the page itself these names say that something goes along or goes later; "?thread=7781" says neither. */
const ALONG = /(?<![a-zäöü])(?:attach(?:ed|ments?)?|files?|send ?(?:at|on|later)|schedul(?:e|ed)(?: ?(?:at|for))?|anh(?:ang|änge)|datei(?:en)?|senden ?am)(?![a-zäöü])/i;
/** What a column beside a letter is called when it belongs to the letter. A chat has only the first; files there are those of its messages. */
const COPIES = /^b?ccs?(?![a-zäöü])/i;
const FILES = /^(?:attachments?|attached files?|anhang|anhänge)\s*(?:[:(\d]|$)/i;
/** Only what a button's own name and value may say without choosing something. */
const SUBMIT_NAME = /^(?:form[_-])?(?:submit|send|action|commit|op|button|btn|senden|absenden|abschicken)(?:[_-]?(?:button|btn))?$/i;

export const MOON_PROOF = String.raw`
  const bare = (s) => String(s ?? '').replace(${MARKS}, '').replace(/\s+/g, ' ').trim();
  const sends = (s) => ${SENDS}.test(bare(s).replace(${KEYS}, ''));
  const plain = (s) => bare(s).toLowerCase().replace(/["“”„’‘]/g, "'").replace(/[\s:*]+$/, '');
  // A sign without width stays: an address that holds one is another address. An editor needs them for itself, so there they go.
  const even = (s) => String(s ?? '').replace(/\ufeff/g, '\u2060').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').split('\n').map((l) => l.trimEnd()).join('\n').trim();
  const inked = (s) => even(String(s ?? '').replace(/[\u200b\u2060\ufeff]/g, ''));
  const noBlank = (s) => inked(s).replace(/\n{2,}/g, '\n');
  const tight = (s) => inked(s).replace(/\s/g, '');
  const split = (s) => s.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ');
  /** The text of an editor's hidden copy; a tag that is more than plain text stays in it, and then it is no copy. */
  const untagged = (s) => s.replace(/<\/?(?:p|div|br)(?:\s[^<>]*)?\/?>/gi, ' ').replace(/<\/?(?:span|b|i|u|strong|em|font)(?:\s[^<>]*)?\/?>/gi, '').replace(/&(nbsp|lt|gt|quot|#39|amp);/g, (_, c) => ({ nbsp: ' ', lt: '<', gt: '>', quot: '"', '#39': "'", amp: '&' })[c]);
  const addresses = (s) => (String(s ?? '').replace(/%40/g, '@').match(${ADDRESS}) ?? []).filter((a) => !/\.(?:png|jpe?g|gif|svg|webp|avif)$/i.test(a)).map((a) => a.toLowerCase());
  const quoted = (s) => '"' + clip(bare(s).replace(/["“”„‟＂]/g, "'"), 300) + '"';
  const several = (all) => all.slice(0, 5).map(quoted).join(', ') + (all.length > 5 ? ' and ' + (all.length - 5) + ' more' : '');

  // The page as it is drawn, parts with a tree of their own included.
  const kids = (n) => (n.tagName === 'SLOT' ? n.assignedNodes({ flatten: true }) : [...(n.shadowRoot ?? n).childNodes].flatMap((c) => (c.tagName === 'SLOT' ? kids(c) : [c])));
  const parentOf = (n) => n.assignedSlot ?? n.parentElement ?? n.getRootNode().host ?? null;
  const under = (root) => { const all = []; const go = (n) => { for (const c of kids(n)) if (c.nodeType === 1) { all.push(c); go(c); } }; go(root); return all; };
  const pathOf = (el) => { const all = new Set(); for (let at = el; at; at = parentOf(at)) all.add(at); return all; };
  const visible = (n) => !SKIP.has(n.tagName) && (getComputedStyle(n).display === 'contents' || shown(n));
  const editor = (el) => el.isContentEditable && !el.parentElement?.isContentEditable;
  const textual = (el) => editor(el) || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(?:hidden|submit|button|reset|image|checkbox|radio|file)$/.test(el.type));
  const TICKS = 'input[type=checkbox],input[type=radio],[role=checkbox],[role=switch],[role=radio],[role=menuitemcheckbox],[role=menuitemradio]';
  const CONTROLS = 'textarea,select,input:not([type=submit]):not([type=button]):not([type=reset]):not([type=image]),[role=combobox],[aria-haspopup=listbox],' + TICKS;
  const PRESSES = BUTTONS + ',a,summary,input[type=reset],[role=link],[role=menuitem],[role=tab]';
  // What a control holds, whole; null when it holds nothing.
  function holding(el) {
    if (el.tagName === 'INPUT' && /^(?:checkbox|radio)$/.test(el.type)) return el.checked ? 'on' : null;
    if (el.tagName === 'INPUT' && el.type === 'file') return [...el.files].map((f) => f.name).join(', ') || null;
    if (el.tagName === 'SELECT') return [...el.selectedOptions].map((o) => bare(o.label)).join(', ') || null;
    if (textual(el)) return (editor(el) ? noBlank(el.innerText) : even(el.value)) || null;
    if (el.matches(TICKS)) return el.getAttribute('aria-checked') === 'true' ? 'on' : null;
    return el.matches('[role=combobox],[aria-haspopup=listbox]') ? bare(words(el)) || null : null;
  }
  // What it would hand to the page's code, also where nobody sees it.
  const rawOf = (el) => (editor(el) ? el.textContent : /^(?:checkbox|radio)$/.test(el.type) && el.tagName === 'INPUT' ? (el.checked ? el.value || 'on' : '') : el.tagName === 'SELECT' ? [...el.selectedOptions].map((o) => o.value).join('\n') : /^(?:INPUT|TEXTAREA)$/.test(el.tagName) ? el.value : holding(el)) ?? '';
  // A form's fields can carry the names of its own properties, so these are asked of the prototype.
  const attributes = (el) => [...Object.getOwnPropertyDescriptor(Element.prototype, 'attributes').get.call(el)];

  const SIGN = /[\p{Emoji_Presentation}\u{1F000}-\u{1FAFF}]|\p{Extended_Pictographic}\uFE0F/u;
  const large = (n) => { const r = n.getBoundingClientRect(); return r.width > 48 && (r.height > 48 || n.tagName === 'AUDIO'); };
  const drawnBy = (n, at) => { const s = getComputedStyle(n, at); return /^(?:none|normal)$/.test(s.content) || s.display === 'none' ? '' : s.content.replace(/attr\(\s*([\w-]+)[^)]*\)/g, (_, a) => n.getAttribute(a) ?? '').replace(/(?:url|counters?)\([^)]*\)|"/g, ' '); };
  // What a reader, or the agent's own snapshot, is told about something that is no control and no part of a button.
  function readTo(n) {
    const picture = /^(?:svg|img)$/i.test(n.tagName); if (!(picture || n.hasAttribute('aria-label') || n.hasAttribute('aria-labelledby'))) return '';
    if (n.matches('main,body,[role=main],[role=application],' + CONTROLS) || editor(n) || nearest(n, '[aria-hidden=true],[contenteditable],' + BUTTONS + ',input') || !(picture ? shown(n) : visible(n))) return '';
    const name = bare(ariaOf(n) || (picture ? n.getAttribute('title') || [...n.children].find((c) => /^title$/i.test(c.tagName))?.textContent : '')); return /[\p{L}\p{N}]/u.test(name) ? name : '';
  }
  // Everything that is drawn under root, in the order it is read: fields, words, names of buttons, pictures.
  function pieces(root, skip = () => false) {
    const all = [];
    // A sign that is a picture, such as a camera beside the text, can stand for a file; on a button it is only its icon.
    const add = (n, text, more) => { const x = n.nodeType === 3 ? n.parentElement ?? n.getRootNode().host : n; if (/[\p{L}\p{N}]/u.test(text) || (SIGN.test(text) && !nearest(x, BUTTONS + ',input[type=reset]'))) all.push({ n, x, text: bare(text), ...more }); };
    const go = (n) => {
      if (n.nodeType === 3) { add(n, n.nodeValue, { node: true }); return; }
      if (n.nodeType !== 1 || skip(n)) return;
      const name = readTo(n); if (name) all.push({ n, x: n, text: name, say: true });
      if (/^(?:svg|img|canvas|video|audio)$/i.test(n.tagName)) {
        if (!shown(n)) return; const text = n.tagName === 'IMG' ? n.alt : [...n.querySelectorAll('text')].map((t) => t.textContent).join(' ');
        if (!/[\p{L}\p{N}]/u.test(text) && large(n)) all.push({ n, x: n, text: '', picture: true }); else add(n, text, { sign: SIGN.test(text) });
        return;
      }
      if (!visible(n)) return;
      if (textual(n)) { all.push({ n, x: n, text: '', field: true }); return; }
      if (n.tagName === 'SELECT' || (n.matches(CONTROLS) && holding(n) !== null)) return;
      if (n.matches(BUTTONS + ',input[type=reset]')) add(n, nameOf(n), { button: true });
      if (/url\(/.test(getComputedStyle(n).backgroundImage) && large(n) && !bare(n.textContent.replace(${AWAYS}, '')) && !n.querySelector(CONTROLS + ',[contenteditable]') && [...n.querySelectorAll(BUTTONS)].every((b) => !bare(nameOf(b).replace(${AWAYS}, '')))) all.push({ n, x: n, text: '', picture: true });
      add(n, drawnBy(n, '::before')); for (const c of kids(n)) go(c); add(n, drawnBy(n, '::after'));
    };
    go(root);
    return all;
  }
  const rectOf = (p) => { if (!p.node) return p.n.getBoundingClientRect(); const range = document.createRange(); range.selectNodeContents(p.n); return range.getBoundingClientRect(); };

  const HEADS = 'h1,h2,h3,h4,h5,h6,legend,header,[role=heading],[role=banner]';
  const ENTRY = 'li,tr,article,option,blockquote,ul,ol,table,[role=listitem],[role=option],[role=row],[role=article],[role=log],[role=feed],[role=list],[role=listbox]';
  const BOX = 'dialog,[role=dialog],[role=alertdialog],[aria-modal=true]';
  const PART = 'main,section,article,[role=main],[role=region],body';
  const ASIDE = 'nav,footer,[role=navigation],[role=contentinfo]';
  const nearest = (el, what) => { for (let at = el; at; at = parentOf(at)) if (at.matches(what)) return at; return null; };

  function proof(el, permit) {
    if (!el?.isConnected) return 'the button is not on the page any more';
    if (el.ownerDocument !== document) return 'the button stands in a frame of its own';
    const named = items.filter((x) => x.kind !== 'field' && [x.say(), heard(x.el)].some((s) => s && bare(s) === bare(permit.button)));
    if (!named.some((x) => x.el === el)) return 'this is not the button that was allowed';
    if (named.length > 1) return 'the page shows ' + named.length + ' things with the name of that button';
    // An icon can be a word of its own on it, "send" beside "Send". Whatever is drawn there has to say sending, together or each part.
    const drawn = pieces(el).filter((p) => !p.button && p.n.tagName !== 'IMG').map((p) => p.text); const fine = (s) => !/\p{L}/u.test(s ?? '') || sends(s);
    if (![permit.button, el.title, el.tagName === 'INPUT' ? el.value : ''].every(fine) || !(fine(drawn.join(' ')) || drawn.every(sends))) return 'that button may do more than send';
    if (el.hasAttribute('formaction')) return 'that button sends the form to a place of its own';
    if (!/^(?:post)?$/i.test(el.getAttribute('formmethod') ?? '')) return 'that button sends the form in a way of its own';
    const its = !el.name || ((${SUBMIT_NAME}.test(el.name) || sends(split(el.name))) && (!el.value || sends(el.value) || /^(?:submit|1|true|yes|on)$/i.test(el.value)));
    if (!its) return 'that button chooses something when it is pressed';
    return compared(el, permit);
  }

  function compared(el, permit) {
    const to = bare(permit.to); const heading = permit.toField === undefined;
    const also = new Set((permit.also ?? []).map(plain));
    // An address that only stands in a text, such as the sender's or one in the message, is no recipient anywhere else.
    const allowed = new Set([permit.to, ...(permit.also ?? [])].flatMap(addresses)); const foreign = (s, own) => addresses(s).find((a) => !allowed.has(a) && !addresses(own?.()).includes(a));
    const calls = (x) => bare(items.find((y) => y.el === x)?.say() ?? nameOf(x));
    const seen = (x) => shown(x) || items.some((y) => y.el === x); // a box may be hidden behind its drawn label
    const inner = (x) => x.getAttribute('name') || x.id || calls(x);
    /** Transparent, and still read out by the agent's own snapshot: kits lay the real box or list over the one they draw. A text that only repeats an allowed one measures it, when a field that is seen holds the same; without such an original it is the field itself, like the list of Vuetify, a colour or a slider. */
    const told = (x) => holding(x) !== null && x.checkVisibility({ visibilityProperty: true }) && !nearest(x, '[aria-hidden=true]') && !(textual(x) && [permit.to, ...permit.fields.map((f) => f.text)].some((s) => bare(inked(s)) === bare(inked(rawOf(x)))) && [...inside].some((y) => y !== x && (editor(y) || y.matches(CONTROLS)) && seen(y) && bare(inked(rawOf(y))) === bare(inked(rawOf(x)))));
    /** The search of the page; one that looks for a second recipient is a field like any other. */
    const seeking = (x) => searching(x) && !${WHO}.test(split(calls(x) + ' . ' + inner(x)));
    const priced = (s) => ${AMOUNT}.test(s) && /[1-9]/.test(s);

    // What belongs to the button: the window it stands in, its form, or the part of the page around it.
    const form = el.form ?? el.closest('form'); const box = nearest(form ?? el, BOX);
    const full = (x) => textual(x) && shown(x) && holding(x) !== null && (form || !searching(x));
    let scope = box ?? form; if (!scope) for (scope = nearest(el, PART); scope && !under(scope).some(full);) scope = nearest(parentOf(scope), PART);
    const members = form ? [...Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form)] : [];
    const inside = new Set(scope ? [...under(scope), ...members] : []);
    const first = [...inside].filter(full).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0];
    if (!first) return 'no filled field belongs to that button';
    // Where the form goes to can say more than its button, and can carry fields of its own.
    const action = form ? attributes(form).find((a) => a.name === 'action')?.value.trim() : ''; const target = form ? new URL(action || location.href, document.baseURI) : null;
    // Without an address of its own it goes to the one of the page, with everything behind its question mark.
    const asks = target ? [...target.searchParams] : []; const speaks = (s) => ${OTHER}.test(s) || ${OTHER}.test(split(s));
    const road = target ? decodeURIComponent(target.pathname) : '';
    const other = [heading ? permit.to : '', ...(permit.also ?? []), split(road), ...asks.map(([key]) => key)].find((s) => speaks(s) || priced(s)) ?? (permit.also ?? []).find((s) => ${NOTICE}.test(s) || ${MONEY}.test(split(s)));
    if (other) return quoted(other) + ' speaks of more than sending a message';
    const many = [road, ...asks.map(([key, raw]) => key + '=' + raw)].find((s) => (${MANY}.test(split(s)) || (!heading && ${GROUPS}.test(split(s)))) && !also.has(plain(s)));
    if (many) return 'the form goes to ' + quoted(many) + ', which may be more than the allowed recipient, and the permission does not name it';
    if (/\/(?:orders?|cart|basket|bookings?|bestellung(?:en)?|warenkorb|buchung(?:en)?)\/?$/i.test(target?.pathname ?? '')) return 'the form goes to an order';

    // In an open chat the messages above are no part of what is sent. A letter has none, so there a list that scrolls counts, and
    // so does whatever stands beside or under the field, or a second list over it: that may be what goes along.
    const low = first.getBoundingClientRect(); let history = null;
    const paths = new Set([...pathOf(first), ...pathOf(el)]); const tall = 0.4 * Math.min(innerHeight, (nearest(first, BOX + ',' + PART) ?? document.body).getBoundingClientRect().height);
    const log = (n) => {
      if (!heading || paths.has(n)) return false; const r = n.getBoundingClientRect();
      if (!n.matches('[role=log],[role=feed]') && !(/auto|scroll/.test(getComputedStyle(n).overflowY) && r.height >= tall)) return false;
      if (r.bottom <= low.top + 1) { history ??= n; return history === n; }
      return !form && r.right <= low.left + 1;
    };
    const quiet = new Set(); for (const x of inside) if (!quiet.has(x) && log(x)) for (const y of [x, ...under(x)]) quiet.add(y);

    for (const x of new Set([...inside, el, ...(form ? [form] : [])])) {
      if (quiet.has(x) || (x.tagName === 'OPTION' && !x.selected)) continue;
      if (/^(?:IFRAME|FRAME|OBJECT|EMBED)$/.test(x.tagName) && shown(x)) return 'a part of the form is a page of its own and cannot be compared';
      if (x.tagName.includes('-') && (members.includes(x) || (x.matches(':defined') && shown(x) && !kids(x).length))) return 'a part of the form cannot be read';
      if (x.matches('[autocomplete^="cc-" i]')) return 'the form takes a payment';
      for (const a of attributes(x)) {
        const who = /^(?:src|srcset|class|style|placeholder|aria-placeholder|pattern|d)$/.test(a.name) || (a.name === 'value' && x.tagName === 'INPUT') ? null : foreign(a.value, () => rawOf(x));
        if (who) return quoted(who) + ' belongs to something in the form, and the permission does not name it';
      }
    }

    const left = []; const empty = []; const hidden = asks.filter(([, raw]) => raw || action).map(([key, raw]) => [key, raw || key, !action]);
    for (const x of inside) {
      if (x === el || !(editor(x) || x.matches(CONTROLS))) continue;
      const name = calls(x); const raw = rawOf(x); const text = holding(x);
      if (x.type === 'file' && x.files?.length) return 'a file is attached';
      const pays = ${MONEY}.test(split(name + ' . ' + inner(x))) || (${AMOUNT}.test(text ?? '') && !/[\p{L}\p{N}]/u.test(text.replace(${AMOUNT}, '')));
      if (!seen(x)) {
        if (!tight(untagged(raw)) || x.matches(':disabled') || (!form && seeking(x))) continue;
        if (pays) return 'the form takes a payment';
        if (told(x)) left.push({ x, name, text }); else hidden.push([inner(x), raw]);
        continue;
      }
      if (pays) return 'the form takes a payment';
      if (x.matches('input,textarea') && x.value && secret(x)) return 'a secret field is filled in';
      // A choice can look empty and still hand something over.
      if (text === null) { empty.push({ x, name }); if (tight(raw) && !x.matches(':disabled')) hidden.push([inner(x), raw]); continue; }
      if (!form && textual(x) && seeking(x)) continue;
      if (!textual(x) && foreign(raw, () => text)) return quoted(name) + ' holds an address the permission does not name';
      if (editor(x) && x.querySelector(':not(p,div,br,span,b,i,u,strong,em,font),[contenteditable=false i]')) return 'the text holds more than plain words, such as a picture, a link or a quote, and that cannot be compared';
      left.push({ x, name, text });
    }

    // The named fields, each once; what is left over was filled in by nobody the agent knows of.
    const same = (a, b) => clip(plain(a), 140) === clip(plain(b), 140); let taken = null;
    /** Does the button take this field along? One that is switched off or belongs to another form stays behind. */
    const goesAlong = (x) => { const its = 'form' in x ? x.form : x.closest('form'); return !x.matches(':disabled') && (!form || its === form || (!its && editor(x))); };
    const take = (name, text) => {
      const called = left.filter((f) => name === undefined || same(f.name, name));
      const fit = called.filter((f) => (editor(f.x) ? f.text === noBlank(text) && tight(f.x.textContent) === tight(text) : f.text === even(text)));
      if (fit.length === 1) { taken = left.splice(left.indexOf(fit[0]), 1)[0]; return goesAlong(taken.x) ? null : 'the field ' + quoted(taken.name) + ' would not be sent with that button'; }
      if (name === undefined) return 'not exactly one field holds the allowed text';
      return called.length ? 'the field ' + quoted(name) + ' does not hold exactly what was allowed' : 'no filled field is called ' + quoted(name);
    };
    const read = pieces(scope, (n) => n === el || quiet.has(n)); const texts = new Map(); const said = (at) => { if (!texts.has(at)) texts.set(at, bare(words(at))); return texts.get(at); };
    /** What the agent has not named, so that it finds it and can allow it. A text without a name stays unsaid, a box is told by the words beside it. */
    const about = (x) => {
      const name = calls(x); if (name) return quoted(name); if (textual(x) || secret(x)) return 'a field without a name';
      if (!x.matches(TICKS)) return 'a list without a name, with ' + quoted(holding(x)) + ',';
      let by = ''; for (let at = x; at && !by && !paths.has(at); at = parentOf(at)) by = said(at);
      return 'a ticked box without a name' + (by ? ', beside ' + quoted(by) + ',' : '');
    };
    /** Does a piece, or a sentence it is a part of, fit? */
    const says = (p, ok) => { if (ok(p.text, p.x)) return true; for (let at = p.x, k = 0; (p.node || p.sign) && at && k < 6 && at !== scope && at !== document.body; at = at.parentElement, k += 1) { if (ok(said(at), at)) return true; if (at.matches(PRESSES)) return false; } return false; };
    let area = null; // recipients often become words beside a field that then stands empty
    if (!heading) {
      const why = take(permit.toField, permit.to);
      if (taken && (why || (editor(taken.x) && /\S[\u200b\u2060\ufeff]+\S/.test(taken.x.textContent.replace(/\ufeff/g, '\u2060'))))) return why ?? quoted(permit.toField) + ' holds a sign nobody sees';
      if (why) {
        const areas = [...inside].filter((x) => x.matches('[aria-label],[aria-labelledby]') && !editor(x) && !x.matches(CONTROLS + ',' + PRESSES) && shown(x) && same(nameOf(x), permit.toField) && pieces(x).some((p) => p.text && !p.say));
        if (areas.length !== 1) return why; area = areas[0];
        if (!pieces(area).some((p) => !p.button && !p.say && says(p, (s) => s === to))) return quoted(permit.toField) + ' does not show exactly the allowed recipient';
      }
    }
    const known = new Set([to, permit.toField ?? '', ...permit.fields.map((f) => f.name ?? ''), ...(permit.also ?? [])].map(plain)); known.delete('');
    const one = (s, button) => { const t = plain(s); return known.has(t) || sends(t) || ${TITLES}.test(t) || ${COUNT}.test(t) || (${RIGHTS}.test(t) && !speaks(t) && !${MANY}.test(t)) || (button && ${TOOLS}.test(t.replace(/_/g, ' '))); };
    /** The name of a place on the page: the place alone, or with the allowed recipient behind it. */
    const place = (s) => { const t = plain(s); return ${PLACES}.test(t) || /^(?:chat|conversation|messages?|unterhaltung|konversation|nachrichten?) (?:with|to|mit|an) (.+)$/.exec(t)?.[1] === plain(to); };

    // What stands around a form belongs to it as well: its heading, a line right above or below it. A short one may end before the
    // field begins, behind a label or a tool, so the column is that of the form, or of what holds field and button together.
    const rect = (x) => x.getBoundingClientRect(); const drawn = (r) => r.width > 2 && r.height > 2;
    const spread = (a, r) => { if (drawn(r)) { a.left = Math.min(a.left, r.left); a.right = Math.max(a.right, r.right); } return a; };
    let row = form ?? first; for (const up = pathOf(el); !form && !up.has(row);) row = parentOf(row);
    const zone = spread({ top: low.top, bottom: low.bottom, left: low.left, right: low.right }, rect(row));
    for (const x of [el, ...inside]) if ((x === el || editor(x) || x.matches(CONTROLS)) && shown(x)) { const r = x.getBoundingClientRect(); if (r.width > 2 && r.height > 2) { zone.top = Math.min(zone.top, r.top); zone.bottom = Math.max(zone.bottom, r.bottom); zone.left = Math.min(zone.left, r.left); zone.right = Math.max(zone.right, r.right); } }
    const wide = form ? { ...zone } : spread({ left: low.left, right: low.right }, rect(row));
    for (let at = parentOf(row); at && rect(at).top >= low.top - 60 && rect(at).bottom <= zone.bottom + 60; at = parentOf(at)) spread(wide, rect(at));
    const above = (r) => drawn(r) && r.bottom <= low.top + 1 && r.left < wide.right && r.right > wide.left;
    const close = (r) => drawn(r) && r.left < zone.right && r.right > zone.left && r.bottom > zone.top - 120 && r.top < zone.bottom + 120;
    // "#" on the first page is no way home: such a link opens a menu or chooses something.
    const home = (n) => n.tagName === 'A' && !!n.getAttribute('href') && n.href === location.origin + '/';
    // The ways through the site lead away from here, so in its bars they say nothing; a bar that holds the form is no such bar.
    const bar = (n) => { const at = nearest(n, ASIDE); return !!at && !paths.has(at); };
    const around = box ? [] : pieces(document.body, (n) => n === scope || n === el || (n.matches(PRESSES + ',[aria-current]') && !n.matches('[aria-pressed],[role=tab][aria-selected=true]') && bar(n)) || home(n) || log(n))
      .map((p) => ({ ...p, r: rectOf(p) })).filter((p) => !(p.say && p.x.matches(ASIDE) && bar(p.x)));
    const round = around.filter((p) => close(p.r) || (heading && !p.picture && above(p.r)));
    // A column at the side is about the site, unless it says that it holds the copies or the files of the letter.
    const level = around.filter((p) => !round.includes(p) && drawn(p.r) && p.r.bottom > zone.top - 120 && p.r.top < zone.bottom + 120);
    for (const p of level) {
      if (!${COPIES}.test(p.text) && (heading || !${FILES}.test(p.text))) continue;
      let at = p.x; while (said(at) === p.text && parentOf(at) && !paths.has(parentOf(at))) at = parentOf(at);
      for (const q of level) if (!round.includes(q) && pathOf(q.x).has(at)) round.push(q);
    }

    let letter = null;
    for (const f of [...permit.fields].sort((a, b) => (a.name === undefined) - (b.name === undefined))) {
      const why = take(f.name, f.text); if (why) return why;
      // Under the messages of an open chat a field of one line is the place for the next one.
      if (taken.x.tagName === 'TEXTAREA' || editor(taken.x) || (history && permit.fields.length === 1 && taken.x.tagName === 'INPUT' && taken.x.type === 'text')) letter = (letter === null ? '' : letter + '\n') + f.text;
      if (f.name === undefined && taken.name && !one(taken.name)) return 'the field with the allowed text is called ' + quoted(taken.name) + ', and the permission does not name it';
    }
    // A sign-up, a login or an order has a "Submit" as well. Only what has a place for a message is sent to somebody.
    if (letter === null) return 'no field there holds a message, so that button may do something else than send one';
    if (left.length) {
      // Without a name it is allowed by what it holds, when that stands there once.
      const alone = left.filter((f) => !f.name); const f = alone.length === 1 && !textual(alone[0].x) && !secret(alone[0].x) ? alone[0] : null;
      return left.slice(0, 5).map((y) => about(y.x)).join(' and ') + (left.length > 5 ? ' and ' + (left.length - 5) + ' more' : '') + (left.length > 1 ? ' are' : ' is') + ' filled in too, and the permission does not name it'
        + (f ? '; it does with { text: ' + quoted(f.text) + ' } in "fields"' + (f.x.matches(TICKS) ? ' and the words beside it in "also"' : '') : '');
    }
    // Nobody sees a hidden field, so its name counts, and its value where it says who gets it, what is to happen or the message
    // again. What stands in the address of the page itself was there before, so only what it says counts, not that it is there.
    const unnamed = [];
    for (const [key, raw, own] of hidden) {
      const value = bare(inked(untagged(raw))); if (value === to || (${COPY}.test(key) && value === bare(inked(letter)))) continue;
      const nameless = !key && own === undefined; if (nameless && permit.fields.some((f) => bare(inked(f.text)) === value)) continue;
      if (${MONEY}.test(split(key))) return 'the form takes a payment';
      if (foreign(raw)) return 'the hidden field ' + quoted(key) + ' holds an address the permission does not name';
      if (${TOKEN}.test(key)) continue;
      const whole = permit.fields.some((f) => f.name !== undefined && plain(f.name) === plain(key) && bare(f.text) === value);
      if (!whole && speaks(value)) return 'the hidden field ' + quoted(key) + ' says ' + quoted(value) + ', which is more than sending a message';
      // Without any name it hands nothing to the server, and the agent's snapshot reads it neither: it measures the text, or stands behind a drawn tick, and that one is compared itself.
      if (nameless) continue;
      const named = ${WHO}.test(split(key)) ? (permit.also ?? []).some((s) => bare(s) === value) : (own && !${ALONG}.test(split(key))) || whole || also.has(plain(key));
      if (!named) unnamed.push(key || 'without a name');
    }
    if (unnamed.length) return 'the hidden field' + (unnamed.length > 1 ? 's ' : ' ') + several(unnamed) + (unnamed.length > 1 ? ' are' : ' is') + ' filled in, and the permission does not name it';
    // What no form holds may go along with any button. What another form holds, or a list that is chosen from, counts beside this one.
    const near = (x) => !box && (close(rect(x)) || (heading && above(rect(x))));
    // A drawn list has no number of its own, and neither has a transparent box.
    const loose = under(document.body).filter((x) => x.matches(CONTROLS) && (shown(x) ? x.matches('[role=combobox]') : !textual(x) && x.type !== 'file' && !x.matches(':disabled') && told(x)));
    /** Accepted is what it is called and what it holds: "From" alone does not say from whom. */
    const accepted = (x) => { const name = plain(calls(x)); const value = x.matches(TICKS) ? '' : plain(holding(x)); return !!(name || value) && (!name || also.has(name)) && (!value || value === name || also.has(value)); };
    for (const x of new Set([...items.map((y) => y.el), ...loose])) {
      if (x === el || inside.has(x) || !(textual(x) || x.matches(CONTROLS)) || holding(x) === null || (textual(x) && seeking(x)) || accepted(x)) continue;
      if (textual(x) || x.matches(TICKS) ? form && (x.form ?? x.closest('form')) && !near(x) : !near(x) || ${PAGEWIDE}.test(split(calls(x) + ' . ' + inner(x)))) continue;
      const chosen = !calls(x) || textual(x) || x.matches(TICKS) || secret(x) || plain(holding(x)) === plain(calls(x)) ? '' : ', with ' + quoted(holding(x));
      return about(x) + ' is filled in too, outside the form' + chosen + ', and the permission ' + (calls(x) || !x.matches(TICKS) ? 'does not' : 'cannot') + ' name it';
    }
    if ([...document.querySelectorAll('input[type=file]')].some((x) => x.files.length && !inside.has(x) && !(form && x.form))) return 'a file is attached';

    if (heading) {
      const path = pathOf(first); const headOf = (x) => { let head = null; for (let at = x; at && !path.has(at); at = parentOf(at)) { if (at.matches(ENTRY)) return null; if (!head && at.matches(HEADS)) head = at; } return head; };
      const heads = [...round, ...read].filter((p) => p.node && above(p.r ?? rectOf(p)) && headOf(p.x));
      if (!heads.length) return 'no heading over the fields shows who gets it';
      if (!heads.some((p) => says(p, (s) => s === to))) return 'the heading over the fields is ' + quoted(said(headOf(heads.at(-1).x))) + ' and not the allowed recipient';
    }

    // The closed list: every word that is drawn there is a named one or a part of every form.
    const everyone = empty.flatMap(({ x, name }) => (x.matches(TICKS) ? [] : [name, x.getAttribute('placeholder') ?? x.getAttribute('aria-placeholder') ?? ''])).find((s) => ${MANY}.test(s) && !also.has(plain(s)));
    if (everyone) return 'an empty field says ' + quoted(everyone) + ', and the permission does not name it';
    const single = new Set(); // the name of an empty field, when it is one piece: "Cc Anna Berg" over an empty field is none
    for (const { x, name } of empty) if (!x.matches(TICKS)) for (const s of [name, ...[...(x.labels ?? [])].map(words)]) if (!/^(?:b?cc|to|an|recipients?|empfänger)\b./i.test(plain(s))) single.add(plain(s));
    const among = (x) => !!area && pathOf(x).has(area);
    const fits = (p) => single.has(plain(p.text)) || (p.say && place(p.text)) || says(p, (s, at) => one(s, (p.button || at.matches(PRESSES)) && !among(at)));
    /** A × over the fields closes the window when it stands in the row of its title; beside anything else it takes that away again. */
    const closes = (p) => {
      const r = p.r ?? rectOf(p); if (p.r ? !above(r) : past) return false; const mid = (r.top + r.bottom) / 2;
      if (box && !(form && pathOf(p.x).has(form)) && r.top - rect(box).top < 56) return true;
      return [...read, ...round].some((q) => { if (!q.node) return false; const s = q.r ?? rectOf(q); return mid > s.top && mid < s.bottom && (!!nearest(q.x, 'h1,h2,h3,h4,h5,h6,legend,[role=heading]') || plain(q.text) === plain(to) || ${TITLE}.test(plain(q.text))); });
    };
    const goes = (p) => { const t = bare(p.text); const cut = t.replace(${AWAYS}, ' '); return !!area && pathOf(p.x).has(area) && cut !== t && ['', plain(to)].includes(plain(cut)); };
    const whole = (p) => { let at = p.x; while (p.node && !at.matches(PRESSES) && at !== scope && at.parentElement && at.parentElement !== scope && /^(?:inline|contents)$/.test(getComputedStyle(at).display)) at = at.parentElement; const s = said(at); return p.node && at !== scope && at !== document.body && s.length <= 300 ? s : p.text; };
    const strange = new Set(); let past = false;
    for (const p of [...read, ...round]) {
      if (p.field) { past ||= !p.r; continue; }
      if (p.picture) return 'a picture or a recording stands in the form, and that cannot be compared';
      if (priced(p.text)) return p.r ? 'the price ' + quoted(whole(p)) + ' stands beside the form' : 'the form takes a payment';
      if (goes(p)) continue;
      if (/^\((?:x|close|delete)\)$/.test(p.text)) { if (closes(p)) continue; return 'something was added there that can be taken away again, and that cannot be compared'; }
      if (!fits(p)) strange.add(whole(p));
    }
    return strange.size ? 'the form also shows ' + several([...strange]) + ', and the permission does not name it' : null;
  }

  let armed = null;
  /** The proof on the page of this moment; what the last look numbered stays as it was. */
  const proven = (el, permit) => { const keep = [items, codes, lookedAt]; try { scan(); return proof(el, permit); } catch { return 'the page could not be compared'; } finally { [items, codes, lookedAt] = keep; } };
  /** null = thing i is that button and everything fits, and the next press is watched; else why not. */
  function permits(i, permit) { const el = items[i]?.el; const why = proven(el, permit); armed = why ? null : { el, permit, why: null }; return why; }
  // Each event is proven again, because the page answers them one by one and may send at any of them.
  const watch = (e) => {
    const a = armed; if (!a || a.clicked || !e.isTrusted) return;
    if (!a.why) a.why = e.composedPath().includes(a.el) ? proven(a.el, a.permit) : 'something else took the press';
    if (e.type === 'click') a.clicked = true;
    if (a.why) { e.preventDefault(); e.stopImmediatePropagation(); } else a.heard = true;
  };
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) addEventListener(type, watch, { capture: true, passive: false, signal: events.signal });
  /** After the press: null = it went through (or its page is gone); none = the page heard nothing of it, else nobody can tell. */
  function landed() { const a = armed; armed = null; return !a || (a.clicked && !a.why) ? null : { none: !!a.why && !a.heard, why: a.why ?? 'the button did not get the whole press' }; }
`;
