// A decision applies to one reading. Check again in the isolated world after the app's gate and pointer travel.
// Owns: comparison of what the page says and where controls lead. Only the boolean leaves this world.
// Never: move the references of the original look or include the hidden-field list in the comparison.
// Included by moon-eyes.ts; scan() there builds a reading, with items, codes and lookedAt beside it.

export const MOON_CHECKED = String.raw`
  let checked = null;
  function terms(view) {
    const { title, url, front, lines, items: fields, focus } = view;
    const forms = new Map(), owners = [];
    const attrs = (el, names) => el && names.map((a) => Element.prototype.getAttribute.call(el, a));
    const route = (node) => attrs(node, ['type', 'formaction', 'formmethod', 'formtarget', 'formenctype', 'disabled']);
    const actions = items.map(({ el }) => {
      const form = el.form ?? el.closest('form');
      owners.push(form);
      if (form && !forms.has(form)) forms.set(form, submitOf(form));
      return [el.ownerDocument.baseURI, attrs(el.closest('a,area'), ['href', 'target', 'download']),
        attrs(form, ['action', 'method', 'target', 'enctype']), route(el), route(forms.get(form))];
    });
    return { text: JSON.stringify([title, url, document.baseURI, front, lines, fields, focus, actions]), forms, owners };
  }
  function read() {
    checked = null;
    const view = scan();
    checked = terms(view);
    return view;
  }
  function unchanged() {
    if (!checked) return false;
    const before = items, hidden = codes, focus = lookedAt;
    try {
      const now = terms(scan());
      if (focus !== lookedAt || now.text !== checked.text || now.forms.size !== checked.forms.size) return false;
      for (const [form, button] of checked.forms) if (!now.forms.has(form) || now.forms.get(form) !== button) return false;
      return items.length === before.length && items.every(({ el, box }, i) =>
        el === before[i].el && box === before[i].box && now.owners[i] === checked.owners[i]);
    } finally { items = before; codes = hidden; lookedAt = focus; }
  }
`;
