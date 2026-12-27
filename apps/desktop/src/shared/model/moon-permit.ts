// Moonwalk: the one final press an agent allowed, and the proof that the page still shows exactly that: before the press and
// again while its events arrive, where a press that no longer fits is stopped before the page hears of it.
// Owns: the shape of the permission and the comparison inside the isolated world. One line why not leaves it, never a value.
// Never: reads the job's prose, judges what a page says after the press, or lets a doubt pass – a doubt leaves the press to
// the agent, as without a permission.
// Included by moon-eyes.ts; scan, items, flat, words, nameOf, secret, shown and events come from there.

export interface MoonPermit {
  /** The whole name of the button, as the page shows it. */
  button: string;
  /** Who gets it: what stands in `toField`, or without one the heading over the fields (a chat's name, "Contact us"). */
  to: string;
  toField?: string;
  /** Everything else that is filled in, whole; a ticked box holds "on". Without a name exactly one field may hold that text. */
  fields: { name?: string; text: string }[];
}

export const MOON_PERMIT = String.raw`
  const even = (s) => String(s ?? '').replace(/\r\n?/g, '\n').replace(/\u00a0/g, ' ').replace(/[\u200b\u2060\ufeff]/g, '').split('\n').map((l) => l.trimEnd()).join('\n').trim();
  const noBlank = (s) => even(s).replace(/\n{2,}/g, '\n');
  // The page as it is drawn, parts with a tree of their own included.
  const kids = (n) => (n.tagName === 'SLOT' ? n.assignedNodes({ flatten: true }) : [...(n.shadowRoot ?? n).childNodes].flatMap((c) => (c.tagName === 'SLOT' ? kids(c) : [c])));
  const parentOf = (n) => n.assignedSlot ?? n.parentElement ?? n.getRootNode().host ?? null;
  const under = (root) => { const all = []; const go = (n) => { for (const c of kids(n)) if (c.nodeType === 1) { all.push(c); go(c); } }; go(root); return all; };
  const pathOf = (el) => { const all = new Set(); for (let at = el; at; at = parentOf(at)) all.add(at); return all; };
  const visible = (n) => !SKIP.has(n.tagName) && (getComputedStyle(n).display === 'contents' || shown(n));
  const editor = (el) => el.isContentEditable && !el.parentElement?.isContentEditable;
  const textual = (el) => editor(el) || el.tagName === 'TEXTAREA' || (el.tagName === 'INPUT' && !/^(?:hidden|submit|button|reset|image|checkbox|radio|file)$/.test(el.type));
  // What a control holds, whole; null when it holds nothing.
  function holding(el) {
    if (el.tagName === 'INPUT' && /^(?:checkbox|radio)$/.test(el.type)) return el.checked ? 'on' : null;
    if (el.tagName === 'INPUT' && el.type === 'file') return [...el.files].map((f) => f.name).join(', ') || null;
    if (el.tagName === 'SELECT') return [...el.selectedOptions].map((o) => flat(o.label)).join(', ') || null;
    if (textual(el)) return (editor(el) ? noBlank(el.innerText) : even(el.value)) || null;
    const role = flat(el.getAttribute('role')).split(' ')[0];
    if (/^(?:checkbox|switch|radio|menuitemcheckbox|menuitemradio)$/.test(role)) return el.getAttribute('aria-checked') === 'true' ? 'on' : null;
    return role === 'combobox' || el.getAttribute('aria-haspopup') === 'listbox' ? flat(words(el)) || null : null;
  }
  // The text fields, buttons and texts under root in the order they are read.
  function pieces(root) {
    const all = [];
    const go = (n) => {
      if (n.nodeType === 3) { if (/[\p{L}\p{N}]/u.test(n.nodeValue)) all.push({ x: n.parentElement ?? n.getRootNode().host, text: flat(n.nodeValue) }); return; }
      if (n.nodeType !== 1 || !visible(n)) return;
      if (textual(n)) all.push({ x: n, field: true, text: '' });
      else if (n.matches(BUTTONS)) all.push({ x: n, button: true, text: nameOf(n) });
      else if (n.tagName === 'IMG') all.push({ x: n, text: flat(n.alt) });
      else if (n.tagName !== 'SELECT') for (const c of kids(n)) go(c);
    };
    go(root);
    return all;
  }
  const HEADS = 'h1,h2,h3,h4,h5,h6,[role=heading]';
  const ENTRY = 'li,tr,article,option,blockquote,ul,ol,table,[role=listitem],[role=option],[role=row],[role=article],[role=log],[role=feed],[role=list],[role=listbox]';
  const PART = 'main,section,article,dialog,[role=main],[role=region],[role=dialog],[role=alertdialog],[aria-modal=true],body';
  // The one heading over the fields, in their column: a side list stands beside it, and a message or an entry is no heading.
  function headed(core, field, to) {
    const low = field.getBoundingClientRect(); const path = pathOf(field);
    const over = (r) => r.width > 2 && r.height > 2 && r.bottom <= low.top + 1 && r.left < low.right && r.right > low.left;
    for (let up = core; up; up = parentOf(up)) {
      if (up !== core && !up.matches(PART)) continue;
      const heads = [], bars = [], texts = [];
      const go = (n) => {
        if (n.nodeType === 3) { if (!flat(n.nodeValue)) return; const range = document.createRange(); range.selectNodeContents(n); const r = range.getBoundingClientRect(); if (over(r)) texts.push(r); return; }
        if (n.nodeType !== 1 || !visible(n) || textual(n) || n.matches('nav,[role=navigation]')) return;
        if (n.tagName === 'A' && n.origin === location.origin && n.pathname === '/' && !n.search && !n.hash) return;
        const r = n.getBoundingClientRect(); const own = !path.has(n);
        if (own && (n.matches(ENTRY) || /auto|scroll/.test(getComputedStyle(n).overflowY))) { if (over(r) && flat(n.innerText)) texts.push(r); return; }
        if (own && over(r) && n.matches(HEADS)) { heads.push({ top: r.top, name: words(n) }); return; }
        if (own && over(r) && n.tagName === 'HEADER') bars.push({ top: r.top, name: flat(n.innerText.split('\n').find((l) => l.trim())) });
        for (const c of kids(n)) go(c);
      };
      go(up);
      const found = heads.length ? heads : bars;
      if (!found.length) { if (up.matches('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]')) break; continue; }
      if (found.length > 1) return 'more than one heading stands over the fields, so nothing shows clearly who gets it';
      if (texts.some((r) => r.bottom <= found[0].top + 1)) return 'a text stands over the heading, so nothing shows clearly who gets it';
      return found[0].name === to ? null : 'the heading over the fields is "' + clip(found[0].name, 60) + '" and not the allowed recipient';
    }
    return 'no heading over the fields shows who gets it';
  }
  const AWAY = /^(?:\((?:x|close|delete)\)|[×✕✖✗❌]|(?:.* )?(?:remove|delete|entfernen|löschen)(?: .*)?)$/i;
  const AWAYS = /\((?:x|close|delete)\)|[×✕✖✗❌]|remove|delete|entfernen|löschen/gi;
  const LABELS = 'label,legend,' + HEADS;
  const plain = (s) => flat(s).toLowerCase().replace(/[\s:*]+$/, '');
  function proof(el, permit) {
    if (!el?.isConnected) return 'the button is not on the page any more';
    if (el.ownerDocument !== document) return 'the button stands in a frame of its own';
    const named = items.filter((x) => x.kind !== 'field' && flat(x.say()) === flat(permit.button));
    if (!named.some((x) => x.el === el)) return 'this is not the button that was allowed';
    if (named.length > 1) return 'the page shows ' + named.length + ' things with the name of that button';

    const full = (x) => textual(x) && shown(x) && holding(x) !== null;
    let core = parentOf(el); while (core && !under(core).some(full)) core = parentOf(core);
    if (!core) return 'no filled field belongs to that button';
    const form = el.form ?? el.closest('form');
    const box = form ?? el.closest('dialog,[role=dialog],[role=alertdialog],[aria-modal=true]');
    const scope = box && pathOf(core).has(box) ? box : core; const order = under(scope);
    const members = form ? [...Object.getOwnPropertyDescriptor(HTMLFormElement.prototype, 'elements').get.call(form)] : [];
    // What no form holds may go along with any button, so a filled field of the page has to be named too.
    const loose = items.map((x) => x.el).filter((x) => textual(x) && !searching(x) && !(form && (x.form ?? x.closest('form'))));
    const parts = [...new Set([...order, ...members, ...loose])].filter((x) => x !== el);
    for (const x of parts) {
      if (/^(?:IFRAME|FRAME|OBJECT|EMBED)$/.test(x.tagName) && shown(x)) return 'a part of the form is a page of its own and cannot be compared';
      if (x.tagName.includes('-') && (members.includes(x) || (x.matches(':defined') && shown(x) && !kids(x).length))) return 'a part of the form cannot be read';
      if (x.matches('[autocomplete^="cc-" i]')) return 'the form takes a payment';
      if (x.matches('input,textarea') && x.type !== 'hidden' && x.value && secret(x)) return 'a secret field is filled in';
      if (editor(x) && x.querySelector('img,video,audio,object,iframe')) return 'the text holds a picture or a film, which cannot be compared';
    }

    const calls = (x) => flat(items.find((y) => y.el === x)?.say() ?? nameOf(x));
    const all = parts.map((x) => ({ x, name: calls(x), text: holding(x) })).filter((f) => f.text !== null);
    // An editor often keeps a hidden copy of its text for the form, sometimes with its tags.
    const tight = (s) => s.replace(/<[^>]*>/g, '').replace(/\s/g, '');
    const left = all.filter((f) => shown(f.x) || !textual(f.x) || !all.some((g) => shown(g.x) && textual(g.x) && tight(g.text) === tight(f.text)));
    let taken = null;
    const take = (name, text) => {
      const same = left.filter((f) => name === undefined || clip(f.name, 140) === clip(name, 140));
      const fit = same.filter((f) => (editor(f.x) ? f.text === noBlank(text) : f.text === even(text)));
      if (fit.length === 1) { taken = left.splice(left.indexOf(fit[0]), 1)[0].x; return null; }
      if (name === undefined) return 'not exactly one field holds the allowed text';
      return same.length ? 'the field "' + clip(name, 60) + '" does not hold exactly what was allowed' : 'no filled field is called "' + clip(name, 60) + '"';
    };
    const to = flat(permit.to); let area = null; let into = null;
    if (permit.toField !== undefined) {
      const areas = order.filter((x) => holding(x) === null && !textual(x) && !x.matches(BUTTONS + ',select') && x.matches('[aria-label],[aria-labelledby]') && shown(x) && nameOf(x) === flat(permit.toField) && pieces(x).some((p) => p.text));
      const why = take(permit.toField, permit.to); into = why ? null : taken;
      if (why && areas.length === 1) {
        area = areas[0]; const more = (s) => ![plain(to), ''].includes(plain(s.replace(AWAYS, '')));
        const said = pieces(area).map((p) => p.text).filter((t) => t === to || (plain(t) !== plain(permit.toField) && !(AWAY.test(t) && !more(t))));
        if (flat(said.join(' ')) !== to) return '"' + clip(permit.toField, 60) + '" does not show exactly the allowed recipient';
        if (under(area).some((x) => shown(x) && x.matches('[aria-label]') && !textual(x) && more(nameOf(x)))) return '"' + clip(permit.toField, 60) + '" shows more than the allowed recipient';
      } else if (why) return why;
    }
    for (const f of [...permit.fields].sort((a, b) => (a.name === undefined) - (b.name === undefined))) { const why = take(f.name, f.text); if (why) return why; }
    if (left.length) return (left[0].name ? '"' + clip(left[0].name, 60) + '"' : 'a field without a name') + ' is filled in too, and the permission does not name it';

    // Recipients and files often become a word with a × beside a field that then stands empty.
    const outside = (x) => !area || !pathOf(x).has(area); const read = pieces(scope).filter((p) => p.x !== el && outside(p.x));
    const fields = read.filter((p) => p.field); const start = order.indexOf(fields[0]?.x);
    if (items.some((x) => AWAY.test(x.name) && x.el !== el && order.indexOf(x.el) > start && outside(x.el))) return 'something that was added there cannot be compared';
    const names = new Set(fields.map((p) => plain(calls(p.x))));
    const told = (p) => !p.text || /^b?cc$/.test(plain(p.text)) || (!p.button && (names.has(plain(p.text)) || !!p.x.closest(LABELS)));
    for (const [k, f] of fields.entries()) {
      const mine = f.x === into; if (!mine && holding(f.x) !== null) continue;
      const at = read.indexOf(f); const from = k ? read.indexOf(fields[k - 1]) : mine ? -1 : at; const until = k < fields.length - 1 ? read.indexOf(fields[k + 1]) : mine ? read.length : at;
      if (read.slice(from + 1, until).some((p) => p !== f && !told(p))) return 'beside the field "' + clip(calls(f.x), 60) + '" stands something that cannot be compared';
    }
    if (permit.toField !== undefined) return null;
    return headed(core, under(core).filter(full).sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0], to);
  }

  let armed = null;
  /** The proof on the page of this moment; what the last look numbered stays as it was. */
  const proven = (el, permit) => { const keep = [items, codes, lookedAt]; try { scan(); return proof(el, permit); } catch { return 'the page could not be compared'; } finally { [items, codes, lookedAt] = keep; } };
  /** null = thing i is that button and everything fits, and the next press is watched; else why not. */
  function permits(i, permit) { const el = items[i]?.el; const why = proven(el, permit); armed = why ? null : { el, permit, why: null }; return why; }
  const watch = (e) => {
    const a = armed; if (!a || a.clicked || !e.isTrusted) return;
    const first = !a.began; a.began = true;
    if (!a.why && (first || e.type === 'click')) { a.why = e.composedPath().includes(a.el) ? proven(a.el, a.permit) : 'something else took the press'; a.whole = first; }
    if (e.type === 'click') a.clicked = true;
    if (a.why) { e.preventDefault(); e.stopImmediatePropagation(); }
  };
  for (const type of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click']) addEventListener(type, watch, { capture: true, passive: false, signal: events.signal });
  /** After the press: null = it went through (or its page is gone); none = the page heard nothing of it, else nobody can tell. */
  function landed() { const a = armed; armed = null; return !a || (a.clicked && !a.why) ? null : { none: !!a.why && a.whole, why: a.why ?? 'the button did not get the whole press' }; }
`;
