// Commands addressed to Live. Parse the owner's transcript, never a model's paraphrase or a caption.
// A request outside this small vocabulary still belongs to the ordinary call bridge.

export type DirectOrder =
  | { kind: 'file'; name: string }
  | { kind: 'share' | 'look'; phone: boolean; display: number }
  | { kind: 'moon'; phone: boolean; job: string }
  | { kind: 'stop' }
  | { kind: 'unshare' };

export function directOrder(text: string): DirectOrder | undefined {
  const words = text.trim().replace(/^(?:(?:please|bitte|can you|could you|kannst du|würdest du)[, ]+)+/iu, '')
    .replace(/[.!? ]+$/, '').replace(/,? (please|bitte)$/iu, '');
  if (/^(?:stop+p?|halt|cancel)(?: (?:it|moonwalk|the job|den auftrag))?$/iu.test(words)) return { kind: 'stop' };
  if (/^(stop sharing(?: (?:the |your )?screen)?|bildschirmfreigabe beenden|beende die bildschirmfreigabe)$/iu.test(words)) return { kind: 'unshare' };
  const file = /^(?:open|öffne|öffnen|mach)(?: (?:the file|die datei|file|datei))? ["“„]?([^/\\:*?"<>|\r\n]{1,140}\.(?:txt|pdf|md|png|jpg|jpeg|webp|csv))["”]?(?: auf| öffnen)?$/iu.exec(words);
  if (file) return { kind: 'file', name: file[1].trim() };
  const phone = /\b(?:phone|handy|smartphone|telefon)(?:bildschirm|screen)?\b/iu.test(words);
  const screen = /^(?:show(?: me)?|share|zeige?(?: mir)?|teile?|starte)(?: (?:your|the|my|deinen?|meinen?|den|die|desktop|pc|phone|handy|smartphone|telefon))*[ -](?:screen|display|bildschirm(?:freigabe)?|handybildschirm|monitor|desktop)(?: (?:number |nummer )?([0-9]|one|two|eins|zwei))?(?: zeigen| teilen)?$/iu.exec(words);
  const look = /^(?:what (?:do you see|is|['’]s|does it say)|what['’]s|read|look at|was (?:siehst du|steht|ist)|lies|schau)(?: (?:there|da|dort|hier|now|jetzt|on|auf|dem|den|deinem|meinem|the|your|my|phone|handy|pc|zu sehen))*[ -](?:screen|display|bildschirm|handybildschirm|monitor|desktop)(?: now| jetzt| da)?$/iu.test(words);
  if (screen || look) {
    const n = screen?.[1]?.toLowerCase();
    return { kind: screen ? 'share' : 'look', phone, display: n === 'two' || n === 'zwei' ? 1 : Math.max(0, (Number(n) || 1) - 1) };
  }
  const job = words.replace(/^moon ?walk[,: ]+/iu, '').trim();
  if (job && job.length <= 4000 && (job !== words || /^(?:click|tap|go to|navigate to|scroll|klicke?|tippe?|geh[e]? zu|öffne die webseite|scrolle?) .+/iu.test(job))) {
    return { kind: 'moon', phone, job };
  }
  return undefined;
}
