// Owns: English and German wording for the Context viewer. Never: translates the recorded JSON.
import { permissionLang } from '../../shared/text/permission-words.ts';
import { settings } from '../lib/store.ts';

export function contextLanguage() {
  return permissionLang(settings.value?.profile.language ?? navigator.language);
}

export const contextWords = {
  en: {
    title: 'Context', link: 'Context {…}', close: 'Back to profile', search: 'Search JSON', copy: 'Copy all', copied: 'Copied',
    reload: 'Reload', failed: 'Could not load the context.', changed: 'A newer request arrived. Reload to see it.',
    noMatches: 'No matching fields.', estimate: 'est. tokens', run: 'Run', previous: 'Previous page', next: 'Next page',
    protected: 'HTTP headers are not captured.', masked: 'Private values were masked or removed.',
    empty: 'No request has been captured on this PC yet.', copyFailed: 'Could not copy the JSON.',
    labels: { outgoing: 'Outgoing request', 'input-sent': 'Input sent to engine', unavailable: 'Unavailable' },
    reasons: {
      empty: 'No request has been captured on this PC yet.',
      'codex-partial': 'Exact capture for Codex is coming (needs a TLS + WebSocket tap).',
      'claude-tap': 'The local capture could not forward the request. This is the input Autark prepared instead.',
      'claude-no-body': 'No model request reached the local capture. This is the input Autark prepared instead.',
      'too-large': 'The request exceeds the capture size limit.',
      unreadable: 'The request could not be captured safely.',
    },
  },
  de: {
    title: 'Kontext', link: 'Kontext {…}', close: 'Zurück zum Profil', search: 'Im JSON suchen', copy: 'Alles kopieren', copied: 'Kopiert',
    reload: 'Neu laden', failed: 'Der Kontext konnte nicht geladen werden.', changed: 'Eine neuere Anfrage ist da. Lade den Kontext neu.',
    noMatches: 'Keine passenden Felder.', estimate: 'geschätzte Token', run: 'Durchlauf', previous: 'Vorige Seite', next: 'Nächste Seite',
    protected: 'HTTP-Header werden nicht erfasst.', masked: 'Vertrauliche Werte wurden ausgeblendet oder entfernt.',
    empty: 'Auf diesem PC wurde noch keine Anfrage erfasst.', copyFailed: 'Das JSON konnte nicht kopiert werden.',
    labels: { outgoing: 'Ausgehende Anfrage', 'input-sent': 'An das Programm gesendete Eingabe', unavailable: 'Nicht verfügbar' },
    reasons: {
      empty: 'Auf diesem PC wurde noch keine Anfrage erfasst.',
      'codex-partial': 'Die genaue Erfassung für Codex folgt (sie braucht eine TLS- und WebSocket-Weiterleitung).',
      'claude-tap': 'Die lokale Erfassung konnte die Anfrage nicht weiterleiten. Hier steht stattdessen die Eingabe, die Autark vorbereitet hat.',
      'claude-no-body': 'Die lokale Erfassung hat keine Modellanfrage gesehen. Hier steht stattdessen die Eingabe, die Autark vorbereitet hat.',
      'too-large': 'Die Anfrage ist zu groß für die Erfassung.',
      unreadable: 'Die Anfrage konnte nicht sicher erfasst werden.',
    },
  },
};
