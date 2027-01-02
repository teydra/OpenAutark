// Owns: recognizing direct requests. Never: acts on the transcript.
// Commands addressed to Live. Parse the owner's transcript, never a model's paraphrase or a caption.
// A request outside this small vocabulary still belongs to the ordinary call bridge.

export type DirectOrder =
  | { kind: 'file'; name: string }
  | { kind: 'share' | 'look'; phone: boolean; display: number }
  | { kind: 'moon'; phone: boolean; job: string }
  | { kind: 'watch'; feed: 'screen' | 'camera'; who?: string }
  | { kind: 'unwatch' }
  | { kind: 'stop' }
  | { kind: 'unshare' };

/** `asked`: Moonwalk stopped on a question, so whatever follows its name is the answer ("Moonwalk, the second one"). */
export function directOrder(text: string, asked = false): DirectOrder | undefined {
  const words = text.trim().replace(/^(?:(?:please|bitte|can you|could you|kannst du|würdest du)[, ]+)+/iu, '')
    .replace(/[.!? ]+$/, '').replace(/,? (please|bitte)$/iu, '');
  if (/^(?:stop+p?|halt|cancel)(?: (?:it|moonwalk|the job|den auftrag))?$/iu.test(words)) return { kind: 'stop' };
  if (/^(stop sharing(?: (?:the |your )?screen)?|bildschirmfreigabe beenden|beende die bildschirmfreigabe)$/iu.test(words)) return { kind: 'unshare' };
  if (/^(?:stop watching|stop looking|nicht mehr zuschauen|schau weg)$/iu.test(words)) return { kind: 'unwatch' };
  const watch = /^(?:watch|look at|switch to|schau auf|wechsle zu) (?:(my|the|meine[nr]?|die|den) |([\p{L} .-]{1,60}?)(?:['’]s|s) )?(camera|video|kamera|screen|display|bildschirm)$/iu.exec(words);
  if (watch) {
    const who = watch[2]?.trim() ?? (watch[1] && /^(my|mein)/iu.test(watch[1]) ? 'my' : undefined);
    return { kind: 'watch', who, feed: /^(camera|video|kamera)$/iu.test(watch[3]) ? 'camera' : 'screen' };
  }
  // Common microphone spelling ("Plan dot P D F"). Keep the match exact after normalization.
  const filename = words.replace(/(?:\s+(?:dot|punkt)\s+|\.\s*)(p\s*d\s*f|t\s*x\s*t|m\s*d|p\s*n\s*g|j\s*p\s*e?\s*g|webp|c\s*s\s*v)$/iu,
    (_, ext: string) => '.' + ext.replace(/\s+/g, ''));
  const file = /^(?:open|öffne|öffnen|mach)(?: (?:the file|die datei|file|datei))? ["“„]?([^/\\:*?"<>|\r\n]{1,140}\.(?:txt|pdf|md|png|jpg|jpeg|webp|csv))["”]?(?: auf| öffnen)?$/iu.exec(filename);
  if (file) return { kind: 'file', name: file[1].trim() };
  const phone = /\b(?:phone|handy|smartphone|telefon)(?:bildschirm|screen)?\b/iu.test(words);
  const screen = /^(?:show(?: me)?|share|zeige?(?: mir)?|teile?|starte)(?: (?:your|the|my|deinen?|meinen?|den|die|desktop|pc|phone|handy|smartphone|telefon))*[ -](?:screen|display|bildschirm(?:freigabe)?|handybildschirm|monitor|desktop)(?: (?:number |nummer )?([0-9]|one|two|eins|zwei))?(?: zeigen| teilen)?$/iu.exec(words);
  const look = /^(?:what (?:do you see|is|['’]s|does it say)|what['’]s|read|look at|was (?:siehst du|steht|ist)|lies|schau)(?: (?:there|da|dort|hier|now|jetzt|on|auf|dem|den|deinem|meinem|the|your|my|phone|handy|pc|zu sehen))*[ -](?:screen|display|bildschirm|handybildschirm|monitor|desktop)(?: now| jetzt| da)?$/iu.test(words);
  const readWords = /^(?:read (?:the )?(?:two |2 )?words(?: you (?:can )?see)? on (?:my|your|the) screen(?: now)?|lies (?:die )?(?:zwei |2 )?wörter auf (?:dem|meinem|deinem) bildschirm(?: vor)?)$/iu.test(words);
  if (readWords) return { kind: 'look', phone, display: 0 };
  if (screen || look) {
    const n = screen?.[1]?.toLowerCase();
    return { kind: screen ? 'share' : 'look', phone, display: n === 'two' || n === 'zwei' ? 1 : Math.max(0, (Number(n) || 1) - 1) };
  }
  // The name is not an order. Require a positive imperative even with a Moonwalk prefix.
  const job = words.replace(/^moon ?walk[,: –—-]+/iu, '').replace(/^(please|bitte)[, ]+/iu, '').trim()
    .replace(/^(go to|navigate to|gehe? zu|öffne die webseite) ([a-z0-9-]+) (?:dot|punkt) ([a-z]{2,12})\b/iu, '$1 $2.$3');
  if (job.length > 4000 || /\b(?:not|don['’]?t|never|nicht|kein(?:e|en|em|er|es)?|niemals|stop+p?|cancel)\b/iu.test(job)) return;
  const command = /^(?:click|tap|go to|navigate to|scroll|klicke?|tippe?|gehe? zu|öffne die webseite|scrolle?) .+/iu.test(job);
  const named = job !== words && /^(?:open|find|search|look up|show|fill|type|select|set|read|make|draw|write|play|öffne|finde?|suche?|zeige?|füll[e]?|tippe?|wähle?|lies|mache?|male?(?! (?:sehen|schauen|gucken)\b)|zeichne|schreibe?|spiele?|stelle?) .+/iu.test(job);
  const answer = asked && /^moon ?walk ?[,:–—-]/iu.test(words) && !!job;
  return command || named || answer ? { kind: 'moon', phone, job } : undefined;
}
