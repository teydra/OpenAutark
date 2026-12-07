// The UI's words in each language it ships (redesign PR 3 brings the full catalogue; this PR – PR 5, chat file card,
// send state, composer – adds only its own keys, under the same shape, so the two tables merge as one union).
// Plain words for non-technical people: "Öffnen", "Drucken", "Sprechen" – a verb on every button, no jargon.
// Owns: the words. Never: picks a language (i18n.ts) or formats numbers.

export type WordPair = { readonly en: string; readonly de: string };

export const UI_WORDS = {
  // The file card under an agent's answer (chat/Attachments.tsx FileCard, chat/file-card.ts)
  'chatFile.open': { en: 'Open', de: 'Öffnen' },
  'chatFile.openTitle': { en: 'Open {name}', de: '{name} öffnen' },
  'chatFile.preview': { en: 'Show {name}', de: '{name} ansehen' },
  'chatFile.print': { en: 'Print', de: 'Drucken' },
  'chatFile.printTitle': { en: 'Print {name}', de: '{name} drucken' },
  'chatFile.printing': { en: 'Printing…', de: 'Druckt …' },
  'chatFile.printFailed': { en: 'Could not print', de: 'Drucken ging nicht' },
  'chatFile.save': { en: 'Save', de: 'Speichern' },
  'chatFile.saveTitle': { en: 'Save {name}', de: '{name} speichern' },
  'chatFile.page': { en: '{n} page', de: '{n} Seite' },
  'chatFile.pages': { en: '{n} pages', de: '{n} Seiten' },
  'chatFile.image': { en: 'Image', de: 'Bild' },
  'chatFile.audio': { en: 'Recording', de: 'Aufnahme' },
  'chatFile.video': { en: 'Video', de: 'Video' },
  'chatFile.file': { en: 'File', de: 'Datei' },
  // The send state under a person's line sent while an agent works (chat/send-state.ts)
  'sendState.pending': { en: 'Will be considered shortly', de: 'Wird gleich berücksichtigt' },
  'sendState.pendingTitle': { en: '{name} is still working and reads this line when it gets to it', de: '{name} arbeitet noch und liest die Zeile gleich mit' },
  'sendState.done': { en: 'Considered', de: 'Berücksichtigt' },
  'sendState.doneTitle': { en: '{name} has read this line', de: '{name} hat die Zeile gelesen' },
  // The composer's labelled buttons (chat/Composer.tsx, lib/field/MicCell.tsx)
  'composer.attach': { en: 'File', de: 'Datei' },
  'composer.attachTitle': { en: 'Add a file', de: 'Datei anhängen' },
  'composer.dictate': { en: 'Speak', de: 'Sprechen' },
  'composer.dictateTitle': { en: 'Speak instead of typing', de: 'Sprechen statt tippen' },
  'composer.dictateDone': { en: 'Done', de: 'Fertig' },
  'composer.dictateDoneTitle': { en: 'Stop listening and write the words', de: 'Zuhören beenden, Text einfügen' },
  'composer.more': { en: 'More', de: 'Mehr' },
  // The working bar's Stop (chat/StopRun.tsx)
  'liveBar.stop': { en: 'Stop', de: 'Stopp' },
  'liveBar.stopping': { en: 'Stopping…', de: 'Stoppt …' },
  'liveBar.stopTitle': { en: 'Stop {name} now – others keep working', de: '{name} jetzt stoppen – die anderen arbeiten weiter' },
  'liveBar.stopLabel': { en: 'Stop {name}', de: '{name} stoppen' },
  'liveBar.stoppingLabel': { en: 'Stopping {name}', de: '{name} wird gestoppt' },
  'liveBar.stopFailed': { en: 'Could not stop {name}', de: '{name} ließ sich nicht stoppen' },
} as const satisfies Record<string, WordPair>;

export type TextKey = keyof typeof UI_WORDS;
