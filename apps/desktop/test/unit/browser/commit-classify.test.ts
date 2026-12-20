// Browser-Ask step 1 (Konrad 05.12.2026): classifyBrowserCommit on the targets real sites give a driver – common button
// labels and field names of Gmail, Outlook, WhatsApp/Telegram Web, Discord, LinkedIn, X, Instagram, Facebook, Shopify,
// Stripe, Amazon, PayPal and Google. Texts are synthetic; names are the usual labels and may differ by site version.
// The limits are cases of their own (`limit:` in the title): what the function does not see and what it gives then.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { classifyBrowserCommit, type BrowserTargetDescription, type CommitKind } from '../../../src/runtime/browser/commit-classify.ts';

type Case = [title: string, desc: BrowserTargetDescription, expected: CommitKind, agentSaysSubmit?: boolean];

const GMAIL = 'https://mail.google.com/mail/u/0/#inbox?compose=new';
const button = (name: string, url: string, more: Partial<BrowserTargetDescription> = {}): BrowserTargetDescription => ({ action: 'click', role: 'button', name, url, ...more });
const enter = (name: string, url: string, more: Partial<BrowserTargetDescription> = {}): BrowserTargetDescription => ({ action: 'press', key: 'Enter', role: 'textbox', name, url, focusEditable: true, ...more });
const composer = { inForm: true, formHasText: true };
const card = { inForm: true, formHasPayment: true };

const CASES: Case[] = [
  // Gmail
  ['Gmail: Senden with its shortcut hint in the name', button('Senden ‪(Strg+Eingabetaste)‬', GMAIL, composer), 'message'],
  ['Gmail: Send (EN) with its shortcut hint', button('Send ‪(Ctrl-Enter)‬', GMAIL, composer), 'message'],
  ['Gmail: Ctrl+Enter in the message body', enter('Nachrichtentext', GMAIL, { key: 'Control+Enter', inForm: true }), 'message'],
  ['Gmail: Antworten on a received mail opens the reply', button('Antworten', 'https://mail.google.com/mail/u/0/#inbox/abc'), 'none'],
  ['Gmail limit: Ctrl+Enter in the subject line is only unclear', { action: 'press', key: 'Control+Enter', role: 'textbox', name: 'Betreff', url: GMAIL, ...composer }, 'unclear'],
  // Outlook Web
  ['Outlook: Senden', button('Senden', 'https://outlook.office.com/mail/', composer), 'message'],
  ['Outlook: Send (EN)', button('Send', 'https://outlook.live.com/mail/0/', composer), 'message'],
  ['Outlook: Entwurf speichern', button('Entwurf speichern', 'https://outlook.office.com/mail/', composer), 'none'],
  // WhatsApp Web
  ['WhatsApp: icon button with aria-label Senden', button('Senden', 'https://web.whatsapp.com/', { formHasText: true }), 'message'],
  ['WhatsApp: Enter in the chat field', enter('Nachricht eingeben', 'https://web.whatsapp.com/'), 'message'],
  ['WhatsApp: Shift+Enter makes a new line', enter('Nachricht eingeben', 'https://web.whatsapp.com/', { key: 'Shift+Enter' }), 'none'],
  ['WhatsApp: typing a line break into the chat field', { ...enter('Type a message', 'https://web.whatsapp.com/'), action: 'type', key: undefined, typesNewline: true }, 'message'],
  ['WhatsApp: Enter in the chat search', enter('Suchen oder neuen Chat beginnen', 'https://web.whatsapp.com/'), 'none'],
  // Telegram Web
  ['Telegram: Enter in the Message field', enter('Message', 'https://web.telegram.org/k/'), 'message'],
  ['Telegram: send button without a name in a composer with text', button('', 'https://web.telegram.org/k/', composer), 'unclear'],
  ['Telegram limit: unnamed icon button where the driver finds no form', button('', 'https://web.telegram.org/k/'), 'none'],
  // Discord
  ['Discord: Enter in Nachricht an #allgemein', enter('Nachricht an #allgemein', 'https://discord.com/channels/1/2'), 'message'],
  ['Discord: Enter in Message #general', enter('Message #general', 'https://discord.com/channels/1/2'), 'message'],
  // LinkedIn
  ['LinkedIn: Posten in the post dialog', button('Posten', 'https://www.linkedin.com/feed/', composer), 'publish'],
  ['LinkedIn: Kommentieren with a written comment', button('Kommentieren', 'https://www.linkedin.com/feed/', composer), 'publish'],
  ['LinkedIn: Kommentieren under a post opens the field', button('Kommentieren', 'https://www.linkedin.com/feed/'), 'none'],
  ['LinkedIn: Beitrag beginnen opens the composer', button('Beitrag beginnen', 'https://www.linkedin.com/feed/'), 'none'],
  // X
  ['X: Posten', button('Posten', 'https://x.com/compose/post', composer), 'publish'],
  ['X: Post (EN)', button('Post', 'https://x.com/home', composer), 'publish'],
  ['X: Alle posten (thread)', button('Alle posten', 'https://x.com/compose/post', composer), 'publish'],
  ['X: Antworten in the reply dialog is public', button('Antworten', 'https://x.com/someone/status/1', composer), 'publish'],
  ['X: reply icon under a post opens the dialog', button('Antworten', 'https://x.com/home'), 'none'],
  ['X: Ctrl+Enter in Post text', enter('Post text', 'https://x.com/home', { key: 'Control+Enter' }), 'publish'],
  // Instagram / Facebook
  ['Instagram: Teilen as the last step with a caption', button('Teilen', 'https://www.instagram.com/', composer), 'publish'],
  ['Instagram: share icon on a post opens a dialog', button('Teilen', 'https://www.instagram.com/p/abc/'), 'none'],
  ['Instagram limit: Teilen of a new post without caption', button('Teilen', 'https://www.instagram.com/', { inForm: true }), 'none'],
  ['Instagram: Posten under a comment', button('Posten', 'https://www.instagram.com/p/abc/', composer), 'publish'],
  ['Facebook: Posten', button('Posten', 'https://www.facebook.com/', composer), 'publish'],
  ['Facebook: Enter in Schreibe einen Kommentar …', enter('Schreibe einen Kommentar …', 'https://www.facebook.com/'), 'publish'],
  ['Facebook: Jetzt teilen', button('Jetzt teilen', 'https://www.facebook.com/'), 'publish'],
  // Shopify checkout
  ['Shopify: Jetzt bezahlen', button('Jetzt bezahlen', 'https://shop.example/checkouts/cn/abc', card), 'money'],
  ['Shopify: Pay now', button('Pay now', 'https://shop.example/checkouts/cn/abc', card), 'money'],
  ['Shopify: Zur Kasse in the cart (unclear, counted as money)', button('Zur Kasse', 'https://shop.example/cart', { inForm: true, inputType: 'submit' }), 'money'],
  // Stripe Checkout
  ['Stripe: Bezahlen', button('Bezahlen', 'https://checkout.stripe.com/c/pay/cs_test_a1', card), 'money'],
  ['Stripe: Pay with an amount', button('Pay €19.99', 'https://checkout.stripe.com/c/pay/cs_test_a1', card), 'money'],
  ['Stripe: Abonnieren with card fields', button('Abonnieren', 'https://checkout.stripe.com/c/pay/cs_test_a1', card), 'money'],
  ['Stripe: unnamed submit (spinner) with card fields', button('', 'https://checkout.stripe.com/c/pay/cs_test_a1', { ...card, inputType: 'submit' }), 'money'],
  ['Stripe: Enter in the card number', { action: 'press', key: 'Enter', role: 'textbox', name: 'Kartennummer', url: 'https://checkout.stripe.com/c/pay/cs_test_a1', ...card }, 'money'],
  ['Stripe: Zurück leaves the payment form', button('Zurück', 'https://checkout.stripe.com/c/pay/cs_test_a1', card), 'none'],
  // Amazon
  ['Amazon: Zahlungspflichtig bestellen', button('Zahlungspflichtig bestellen', 'https://www.amazon.de/gp/buy/spc/handlers/display.html', { inForm: true, inputType: 'submit' }), 'money'],
  ['Amazon: Jetzt kaufen', button('Jetzt kaufen', 'https://www.amazon.de/dp/B000000000', { inForm: true, inputType: 'submit' }), 'money'],
  ['Amazon: In den Einkaufswagen is no purchase', button('In den Einkaufswagen', 'https://www.amazon.de/dp/B000000000', { inForm: true, inputType: 'submit' }), 'none'],
  ['Amazon: Zur Kasse gehen (unclear, counted as money)', button('Zur Kasse gehen', 'https://www.amazon.de/gp/cart/view.html', { inForm: true, inputType: 'submit' }), 'money'],
  // PayPal
  ['PayPal: Jetzt zahlen', button('Jetzt zahlen', 'https://www.paypal.com/checkoutnow?token=EC-TEST'), 'money'],
  ['PayPal: Weiter on the sign-in step', button('Weiter', 'https://www.paypal.com/signin', { inForm: true, inputType: 'submit' }), 'none'],
  // Google search, sign-in, cookies, forms
  ['Google: Enter in the search box (a textarea)', { ...enter('Suche', 'https://www.google.com/'), role: 'combobox' }, 'none'],
  ['Google: Google Suche button', button('Google Suche', 'https://www.google.com/', { inForm: true, inputType: 'submit' }), 'none'],
  ['Sign-in: Anmelden (accounts is not this switch)', button('Anmelden', 'https://accounts.example/login', { inForm: true, inputType: 'submit' }), 'none'],
  ['Sign-in: Enter in the password field submits Anmelden', { action: 'press', key: 'Enter', role: 'textbox', name: 'Passwort', url: 'https://accounts.example/login', inForm: true, defaultSubmitName: 'Anmelden' }, 'none'],
  ['Sign-in: Enter in the e-mail field of a form without a named button', { action: 'press', key: 'Enter', role: 'textbox', name: 'E-Mail-Adresse', url: 'https://accounts.example/login', inForm: true }, 'none'],
  ['Cookie banner: Alle akzeptieren', button('Alle akzeptieren', 'https://news.example/'), 'none'],
  ['Cookie banner: Accept all', button('Accept all', 'https://news.example/'), 'none'],
  ['Form: Weiter with a filled text area', button('Weiter', 'https://forms.example/step/1', composer), 'none'],
  ['Form: Entwurf speichern', button('Entwurf speichern', 'https://blog.example/wp-admin/post-new.php', composer), 'none'],
  ['Contact form: Absenden', button('Absenden', 'https://firma.example/kontakt', { ...composer, inputType: 'submit' }), 'message'],
  ['Contact form: submit without a name and a filled message', button('', 'https://firma.example/kontakt', { ...composer, inputType: 'submit' }), 'unclear'],
  ['Shipping form: Enter in Postleitzahl presses Weiter', { action: 'press', key: 'Enter', role: 'textbox', name: 'Postleitzahl', url: 'https://shop.example/checkout/address', inForm: true, defaultSubmitName: 'Weiter' }, 'none'],
  ['WordPress: Veröffentlichen', button('Veröffentlichen', 'https://blog.example/wp-admin/post-new.php', composer), 'publish'],
  // Navigation and other edges
  ['YouTube: Abonnieren without a price is free', button('Abonnieren', 'https://www.youtube.com/@kanal'), 'none'],
  ['Newsletter: Abonnieren with an e-mail field', button('Abonnieren', 'https://news.example/', { inForm: true, inputType: 'submit' }), 'none'],
  ['Streaming: Abonnieren for 9,99 € im Monat', button('Abonnieren', 'https://stream.example/plans', { nearbyText: 'Premium 9,99 € pro Monat' }), 'money'],
  ['Help link: Bezahlen & Versand navigates', { action: 'click', role: 'link', name: 'Bezahlen & Versand', url: 'https://shop.example/' }, 'none'],
  ['Shop link: Jetzt kaufen – 19,99 € (fail closed)', { action: 'click', role: 'link', name: 'Jetzt kaufen – 19,99 €', url: 'https://shop.example/' }, 'money'],
  ['Long card text holding kaufen is not a button word', button('Neu im Shop: diese Lampe können Sie ab morgen in unserem Laden in der Altstadt kaufen und gleich mitnehmen', 'https://shop.example/'), 'none'],
  ['Two-step sign-in: Code senden goes to the person', button('Code senden', 'https://accounts.example/verify'), 'none'],
  ['A checkbox click never submits', { action: 'click', role: 'checkbox', name: 'Ich stimme den AGB zu', url: 'https://shop.example/checkout' }, 'none'],
  ['Membership form: the box "Ich zahle die Gebühr" agrees to pay', { action: 'click', role: 'checkbox', name: 'Ich zahle die Gebühr', url: 'https://verband.example/antrag' }, 'money'],
  ['check on a box "Teilnahmegebühr 500 € akzeptiert"', { action: 'check', role: 'checkbox', name: 'Teilnahmegebühr 500 € akzeptiert', url: 'https://event.example/' }, 'money'],
  ['A radio "Premium – 1.000 € / Jahr"', { action: 'click', role: 'radio', name: 'Premium – 1.000 € / Jahr', url: 'https://verband.example/antrag' }, 'money'],
  ['A box "I agree to pay the annual fee"', { action: 'click', role: 'checkbox', name: 'I agree to pay the annual fee', url: 'https://club.example/join' }, 'money'],
  ['A box "Kostenfreie Mitgliedschaft" does not pay', { action: 'click', role: 'checkbox', name: 'Kostenfreie Mitgliedschaft', url: 'https://verband.example/antrag' }, 'none'],
  ['Right click on Senden does not send', { ...button('Senden', GMAIL, composer), action: 'right_click' }, 'none'],
  ['Enter in a multi-line field of unknown purpose', enter('Beschreibung', 'https://forms.example/'), 'unclear'],
  ['limit: other languages – Envoyer is not seen', button('Envoyer', 'https://mail.example.fr/', composer), 'none'],
  ["limit: Envoyer with the agent's own submit is only unclear", button('Envoyer', 'https://mail.example.fr/', composer), 'unclear', true],
  ['Agent submit on Anmelden: never none', button('Anmelden', 'https://accounts.example/login'), 'unclear', true],
  ['Agent submit on fill: never none', { action: 'fill', role: 'textbox', name: 'Nachricht', url: 'https://web.whatsapp.com/' }, 'unclear', true],
  ['Agent submit does not lower money', button('Jetzt bezahlen', 'https://shop.example/checkouts/cn/abc', card), 'money', true],
];

test('classifyBrowserCommit: at least 40 cases from real sites', () => assert.ok(CASES.length >= 40, `${CASES.length} cases`));

for (const [title, desc, expected, agentSaysSubmit] of CASES) {
  test(`classifyBrowserCommit: ${title} → ${expected}`, () => {
    const result = classifyBrowserCommit(desc, agentSaysSubmit);
    assert.equal(result.kind, expected, `reason: ${result.reason}`);
    assert.ok(result.reason.length > 0);
  });
}

test('classifyBrowserCommit: a step the agent marks as submit is never none', () => {
  for (const [title, desc] of CASES) assert.notEqual(classifyBrowserCommit(desc, true).kind, 'none', title);
});

test('classifyBrowserCommit: in a payment form only leaving words are none, for any button name', () => {
  for (const name of ['', 'OK', 'Weiter', 'Bestätigen', 'Continue', 'Senden', 'Posten']) {
    assert.equal(classifyBrowserCommit(button(name, 'https://pay.example/', card)).kind, 'money', name);
  }
  for (const name of ['Abbrechen', 'Cancel', 'Zurück', 'Bearbeiten']) assert.equal(classifyBrowserCommit(button(name, 'https://pay.example/', card)).kind, 'none', name);
});

test('classifyBrowserCommit: money comes before publish and message', () => {
  assert.equal(classifyBrowserCommit(button('Posten und bezahlen', 'https://x.example/', composer)).kind, 'money');
  assert.equal(classifyBrowserCommit(button('Senden', 'https://x.example/', { ...composer, nearbyText: 'Trinkgeld 2,00 €' })).kind, 'message');
  assert.equal(classifyBrowserCommit(button('', 'https://x.example/', { ...composer, nearbyText: 'Gesamt 2,00 €' })).kind, 'money');
});

test('classifyBrowserCommit: page steps without a target never ask by themselves', () => {
  for (const action of ['scroll', 'back', 'forward', 'reload', 'hover', 'select', 'check', 'upload'] as const) {
    assert.equal(classifyBrowserCommit({ action, url: 'https://shop.example/' }).kind, 'none', action);
  }
});
