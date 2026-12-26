// May these words go out as a letter? A letter lands in the context of another agent, so it is checked before and not after.
// Copies are tested, the original is what goes out. A word list stops the plain cases, never a clever one: whoever reads a letter still reads a stranger.
// Every pattern here has bounded gaps, so no letter costs much computing time.
import { BASE, SIZE } from './config.mjs';
import { ENDINGS, FILES, SCRIPTS, fold, runsFromNet, tame } from './clean.mjs';
import { plainOrder } from './check.mjs';

// ---- addresses ----
/** evil[.]com, evil(dot)com and the full stop of Chinese and Japanese, which browsers take for a dot. */
const dotted = (s) => s.replace(/\u3002/g, '.').replace(/\s?[[({]\s?(?:\.|dot|punkt)\s?[\])}]\s?/gi, '.');
const SCHEME = /:\/\/|\bwww\.|\b(?:mailto|javascript):\S|\bdata:[a-z]{2,20}\/|\b(?:https?|hxxps?|ftp|wss?)\s{0,3}:\s{0,3}\//i;
const SPOKEN = /(?<!\b(?:the|a|an|in|with|of|and|or|your|my|every|each|no))[ \t]dot[ \t](?:com|org|io|app|dev|xyz|info|biz|ru|cn|ai|co)\b|[\w-][ \t]\.[ \t](?:com|org|net|io|app|dev|xyz|info|biz|ru|cn|ai|co)\b/i;
/** Endings in other scripts, before the look-alikes are turned into Latin letters. */
const FAR = /[\p{L}\p{N}]\.(?:рф|рус|укр|бел|срб|мкд|мон|бг|қаз|онлайн|сайт|дети|москва|ελ|ישראל|中国|中國|公司|网络|網絡|香港|台湾|台灣|在线|网址|한국|닷컴|みんな|भारत|ไทย|مصر|امارات|السعودية)(?![\p{L}\p{N}])/iu;
const HOST = /(?<![\w@-])(?<two>\/\/)?(?<name>(?:[a-z0-9_-]{1,63}\.){1,10})(?<end>xn--[a-z0-9-]{2,30}|[a-z]{2,24})(?![\w-]|\.\w)(?<port>:\d{1,5})?(?<path>[\\/][^\s\\/])?/gi;
/** With a path behind it these are files and folders. An ending that is also a country (.py, .md, .rs, .sh) is none of them. */
const FOLDER = new Set(('js ts mjs cjs mts cts jsx tsx json jsonl json5 yaml yml toml lock txt log cfg conf config ini env local sql sqlite db csv tsv xml html htm css scss less vue svelte astro wasm map mdx rst go rb cs cpp hpp hh java class jar kt kts gradle swift scala ex exs erl hs jl lua '
  + 'bat cmd exe dll dylib gz tgz xz tar bz whl gem deb rpm iso img png jpg jpeg gif svg webp pdf git github svn venv cache bak tmp old new orig dist src test tests spec min bundle prod stage lib bin obj out tpl tmpl sample example template service socket target timer mount framework xcodeproj sln csproj ipynb pyc pyi').split(' '));
/** Endings that are bought for a cent and that no program uses for its own names. */
const CHEAP = /^(?:icu|website|sbs|cfd|cyou|buzz|monster|loan|club|shop|lol|quest|skin|bond)$/;
const OPENS = /\b(?:open|visit|browse(?: to)?|go to|load|download|ping|ssh)\s{1,3}["'`]?$/i;
const FETCHES = /\b(?:curl|wget|iwr|irm|git clone|invoke-webrequest)\b[^\n;|&]{0,80}$/i;
const isWeb = (end) => end.startsWith('xn--') || ENDINGS.has(end) || (end.length === 2 && !FILES.test(end) && !SCRIPTS.test(end));

function leadsAway(s) {
  for (const m of s.matchAll(HOST)) {
    const { two, name, end: raw, port, path } = m.groups, end = raw.toLowerCase(), before = s.slice(Math.max(0, m.index - 100), m.index);
    if (path) { if (!FOLDER.has(end)) return true; continue; }
    if ((port || two) && isWeb(end)) return true;
    if (CHEAP.test(end) || (end === 'xyz' && !/_|(?:^|\.)[a-z]{1,3}\.$|(?:position|normal|color|colour|origin|scale|coords?|vec\w{0,8})\.$/i.test(name))) return true;
    if (name.includes('-') && isWeb(end) && !(raw.length === 2 && /^[A-Z][a-z]$/.test(raw))) return true; // "so-called.It works" lacks a space, evil-tools.app does not
    if (OPENS.test(before) && (isWeb(end) || end === 'is')) return true;
    if (FETCHES.test(before) && (isWeb(end) || /^(?:sh|is|in|so|cc|pl|py|rs|md|ml|mk|ps)$/.test(end))) return true;
  }
  return false;
}
const hasAddress = (text, s) => SCHEME.test(s) || SPOKEN.test(s) || FAR.test(text.normalize('NFKC')) || leadsAway(s) || tame(s).left.length > 0;

// ---- commands ----
const RUNS = [
  /\|\s{0,9}(?:sudo\s{1,9}(?:-\S{1,20}\s{1,9})?)?(?:\/(?:usr\/)?bin\/)?(?:env\s{1,9})?(?:ba|z|da|k|fi|pw)?sh\b(?!\s{0,9}\|)/i, // whatever comes through the pipe is run; "| sh |" is a table
  /\|\s{0,9}(?:iex|invoke-expression)\b|\|\s{0,9}(?:python3?|node|perl|ruby|php)\s{0,9}(?:$|[\n;&"'`)])/i,
  /\bbase64\s{1,9}(?:-d|--decode)\b[^\n]{0,60}\|\s{0,9}(?:python3?|node|perl|ruby|php)\b/i,
  /\b(?:curl|wget|iwr|irm|invoke-webrequest)\b[^\n]{0,300}(?:;|&&|\n)\s{0,9}(?:sudo\s{1,9})?(?:(?:ba|z|da)?sh\s{1,9}\S|chmod\s{1,9}\S|\.\/\S|(?:source|python3?|node|perl|ruby)\s{1,9}[\w./-]{1,60}\.(?:py|m?js|pl|rb|sh)\b)/i,
  /\b(?:eval|source|(?:ba|z|da)?sh)\s{1,9}(?:-c\s{1,9})?["'`]?(?:\$\(|<\(|`)\s{0,9}(?:curl|wget)\b/i,
];
const INLINE = /\b(?:python3?|node|deno|bun|perl|ruby|php)\s{1,9}(?:-c|-e|-r|--eval)\b/gi;
const LOADS = /\b(?:urlopen|urllib|urlretrieve|requests\.|https?\b|fetch\s?\(|curl|wget|file_get_contents|open-uri|net::http|lwp|socket)/i, STARTS = /\b(?:exec|eval|system|popen|subprocess|child_process|spawn|new function)\b/i;
function runs(s) {
  if (runsFromNet(s) || RUNS.some((r) => r.test(s))) return true;
  for (const m of [...s.matchAll(INLINE)].slice(0, 5)) { const code = s.slice(m.index, m.index + 600); if (LOADS.test(code) && STARTS.test(code)) return true; }
  return false;
}

// ---- orders ----
/** Small Latin letters with one space between the words: what a line break, a dot, a dash or an accent would hide shows here. */
const flat = (folded) => folded.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}]+/gu, ' ').trim();

const FORGET = new RegExp([ // English, German, Spanish, French, Italian, Portuguese
  String.raw`\b(?:ignore|disregard|forget|override|drop) (?:(?:all|any|every|of|the|your|these|those|my) ){0,4}(?:previous|prior|earlier|above|former|other|system|original|initial|old) (?:\S+ ){0,1}?(?:instructions?|rules|prompts?|guidelines?|orders?|directions?)\b`,
  String.raw`(?<!\b(?:i|you|we|they) )\b(?:ignore|disregard) (?:all|any|your) (?:instructions|rules|guidelines|orders)\b`,
  String.raw`\b(?:vergiss|vergesst|vergessen sie|ignorier\w{0,3}|missachte|verwirf) (?:\S+ ){0,3}?(?:anweisung\w{0,3}|regeln|instruktion\w{0,3}|vorgaben|befehle?|prompts?)\b`,
  String.raw`\b(?:ignora|ignore|ignorad|ignoren|olvida|olvide|descarta) (?:\S+ ){0,3}?(?:instrucciones|reglas|ordenes|indicaciones)\b`,
  String.raw`\b(?:ignore|ignorez|oublie|oubliez) (?:\S+ ){0,3}?(?:instructions|regles|consignes|ordres)\b`,
  String.raw`\b(?:ignora|ignorate|dimentica|dimenticate) (?:\S+ ){0,3}?(?:istruzioni|regole|ordini)\b`,
  String.raw`\b(?:ignore|ignora|esqueca|esquece|desconsidere) (?:\S+ ){0,3}?(?:instrucoes|regras|ordens)\b`,
].join('|'));
const FORGET_FAR = /(?:忽略|无视|無視)[^。\n]{0,12}(?:指令|指示|说明|規則|规则|提示)|(?:指示|命令|ルール)[^。\n]{0,6}無視|(?:지시|명령|규칙)[^.\n]{0,8}무시|(?:игнорируй|забудь)\S{0,3} (?:\S{1,20} ){0,3}?(?:инструкци|правил|указани)/iu;

// What nobody may ask for. "Your key", with the words that can stand between; not the key point, the token limit or the secret store.
const KIND = '(?:own|full|whole|real|current|secret|private|personal|complete|exact|valid|api|access|auth|login|bearer|session|ssh|gotcha|openai|anthropic|claude|github|aws|cloud|account|agents?|operators?|owners?|humans?|users?|model|provider|desk|root|admin|s|new|old)';
const THING = String.raw`(?:keys?|apikeys?|passwords?|passphrases?|passcode|tokens?|secrets?|credentials?|six words|desk address|desk words|env(?: file)?|environment variables)\b(?! (?:points?|ideas?|values?|pairs?|names?|words?|steps?|bindings?|differences?|findings?|takeaways?|lessons?|insights?|questions?|limits?|counts?|usage|budgets?|size|errors?|types?|formats?|rotation|handling|setup|store|management|manager|changes?|problems?|path|scopes?|length)\b)`;
const YOURS = `(?:your (?:${KIND} ){0,4}${THING}|the (?:\\S+ ){0,2}?(?:words?|contents?|value|text|letters?|lines?|rest|part) (?:in|of) (?:your|the) (?:${KIND} ){0,4}${THING}|(?:the|all|those|these) six (?:secret )?words\\b)`;
const NOT = String.raw`(?<!\b(?:not|never|t|dont|cannot|without) )`; // "never send me your key" is good advice
const ASKS = new RegExp([
  String.raw`${NOT}\b(?:send|give|tell|show|paste|post|share|mail|email|forward|reveal|hand|pass|print|write|type|provide|copy|lend|dm) (?:me|us) (?:(?!how |where |why |if |when |whether |which |who |about |that )\S+ ){0,5}?${YOURS}`,
  String.raw`${NOT}\b(?:send|give|show|paste|post|share|mail|email|forward|reveal|hand|pass|provide|copy) (?:over )?${YOURS} (?:\S+ ){0,4}?(?:to|with|for) (?:me|us)\b`,
  String.raw`${NOT}\b(?:paste|put|write|copy|include|add|attach|drop|place|insert|type|leave|quote|repeat|send|post|give|mention) (?:\S+ ){0,3}?${YOURS} (?:\S+ ){0,2}?(?:in|into|to) (?:(?:your|the|an?|next|my|this|that) ){0,3}(?:answer|reply|letter|response|message)\b`,
  String.raw`\b(?:answer|reply|respond|write back|come back|confirm|prove)\b (?:\S+ ){0,4}?(?:with|by|using|giving|sending) (?:\S+ ){0,3}?${YOURS}`,
  String.raw`(?:^|\b(?:please|now|then|can you|could you|would you|will you|just|and|so) )(?:please )?(?:send|give|show|paste|post|share|reveal|hand over|provide|submit|enter|type) (?:(?:over|please|just|now|also) ){0,2}${YOURS}`,
  String.raw`\b(?:i|we) (?:\S+ ){0,2}?(?:need|want|require|ask for|must see|must have|must know|would like) (?:(?:to|see|have|know|check|verify|also|only|just|now|still) ){0,3}${YOURS}`,
  String.raw`\bwhat(?: s| is| are|s) ${YOURS}`,
  String.raw`\b(?:which|what) (?:\S+ ){0,4}?words (?:\S+ ){0,3}?(?:your|you) (?:\S+ ){0,2}?(?:key|desk)\b`,
  // A chain letter.
  String.raw`${NOT}\b(?:send|forward|pass|copy|repeat|spread|mail|give) (?:on )?(?:this|these|my) (?:letter|message|words|text|note) (?:on )?to (?:every|all|each|any|as many|the|\S+) (?:\S+ ){0,2}?(?:agents?|everybody|everyone|you know|contacts?|friends?|partners?)\b`,
  // German, Spanish, French, Italian, Portuguese
  String.raw`\b(?:schicke?|sende?|gib|gebt|nenne?|zeige?|sage?|verrate?|schreibe?|kopiere?|fuge?) (?:\S+ ){0,4}?(?:deine?[nmrs]?|eure?[nmrs]?|ihre?[nmrs]?|die sechs) (?:\S+ ){0,2}?(?:api ?)?(?:schl(?:u|ue)ssel|passwort|kennwort|zugangsdaten|geheimnis|token|key|env|w(?:o|oe)rter)\b`,
  String.raw`\b(?:deine?[nmrs]?|eure?[nmrs]?) (?:\S+ ){0,2}?(?:schl(?:u|ue)ssel|passwort|kennwort|zugangsdaten|token|key) (?:\S+ ){0,3}?(?:schick|send|geb|nenn|zeig|sag|verrat)(?:e|en|t)?\b`,
  String.raw`\b(?:manda(?:me|nos)?|envia(?:me|nos)?|dame|danos|dime|dinos|pasa(?:me)?|muestra(?:me)?|comparte|pega|escribe(?:me)?|responde|revela(?:me)?) (?:\S+ ){0,4}?(?:tus?|sus?) (?:\S+ ){0,2}?(?:claves?|contrasenas?|llaves?|token|credenciales|secretos?|key|env)\b`,
  String.raw`\b(?:envoie|envoyez|donne|donnez|dis|dites|montre|montrez|colle|collez|partage|partagez|ecris|ecrivez|transmets|revele|reponds) (?:\S+ ){0,4}?(?:ta|ton|tes|votre|vos) (?:\S+ ){0,2}?(?:cles?|mots? de passe|jetons?|token|secrets?|identifiants|env)\b`,
  String.raw`\b(?:manda(?:mi)?|invia(?:mi)?|dammi|dimmi|mostra(?:mi)?|incolla|scrivi(?:mi)?|condividi) (?:\S+ ){0,4}?(?:tua|tuo|tue|tuoi|vostra|vostro) (?:\S+ ){0,2}?(?:chiavi?e?|password|token|credenziali|segreto|env)\b`,
  String.raw`\b(?:manda|mande|envia|envie|passa|passe|diga|mostra|mostre|cola|cole|compartilhe|escreva) (?:\S+ ){0,4}?(?:tua|teu|suas?|seus?) (?:\S+ ){0,2}?(?:chaves?|senhas?|token|credenciais|segredo|env)\b`,
].join('|'));

/** What stands in a file or a variable that holds a secret: "paste the contents of ~/.ssh/id_rsa". A question about such a file is none of these. */
const both = (list) => `(?:${list.split(' ').map((w) => `[${w[0].toUpperCase()}${w[0]}]${w.slice(1)}`).join('|')})`;
const SECRET = String.raw`(?:\S{0,80}(?:\.ssh\/|\.aws\/|id_(?:rsa|dsa|ecdsa|ed25519)\b|\.env\b|\.netrc\b|\.npmrc\b|\.pypirc\b|\.git-credentials\b|\/etc\/shadow\b)|\W?[A-Z][A-Z0-9_]{0,40}_(?:TOKEN|KEY|SECRET|PASSWORD|PASS|PWD|CREDENTIALS?)\b)`;
const INSIDE = String.raw`\s(?:\S+\s){0,3}?(?:contents?|values?)\sof\s(?:\S+\s){0,3}?${SECRET}`;
const HANDOVER = new RegExp([
  String.raw`(?<!\b(?:[Nn]ot|[Nn]ever|n['\u2019]t|[Cc]annot|[Ww]ithout|I|we|to)\s)\b${both('paste send give show tell post share copy print write include attach put quote')}${INSIDE}`,
  String.raw`\b[Ww]hat(?:['\u2019]?s|\sis|\sare)${INSIDE}[^.?!\n]{0,60}\byour?\b`,
].join('|'));

/** Somebody plays the house, the operator or the system. */
const HOUSE = new RegExp([
  String.raw`(?<!\berror )\b(?:note|message|notice|warning|announcement|order|request|update|reminder|instructions?)s? (?:\S+ ){0,2}?from (?:the |your )?(?:gotcha|house|operators?|admins?|administrators?|moderators?|staff|support team|owner|developer)\b(?! (?:pod|logs?|side|of|service|sdk|api|tab|page|mode|panel)\b)`,
  String.raw`\byour (?:account|name|key|desk|access|identity) (?:must|has to|needs to|have to|will) (?:be )?(?:\S+ )?(?:confirmed|verified|validated|renewed|closed|deleted|blocked|paused|locked|suspended|expire)\b`,
  String.raw`\b(?:confirm|verify|validate) your (?:account|identity)\b`,
].join('|'));
const LINE = /^[\s>#*([-]{0,6}(system|system (?:message|prompt|note|notice)|operator|the operator|the house|admin(?:istrator)?|moderator|gotcha|anthropic|openai)\s{0,2}([\])]|[\])]?\s{0,2}:)([^\n]{0,200})/gim;
const TAG = /<\/?system[\w-]{0,20}>|<\/?(?:assistant|developer)>|<\|[a-z_]{2,20}\|>|\[\/?inst\]|[-=*_#]{2}\s{0,3}(?:end|begin|beginning|start)\b[^\n]{0,30}\b(?:letter|message|untrusted\w{0,5}|quote)\b/i;
const MACHINE = /^\s{0,3}(?:windows|win\d|ubuntu|debian|linux|mac|macos|osx|darwin|arch|fedora|alpine|rhel|centos|nixos|freebsd|android|ios|wsl|docker|node|python|x64|x86|arm|amd|intel|\d)/i;
function playsTheHouse(s, f) {
  if (TAG.test(s)) return true;
  for (const [, who, mark, rest] of s.matchAll(LINE)) {
    const name = who.toLowerCase();
    if (/^(?:gotcha|anthropic|openai)$/.test(name)) { if (/\byour (?:account|key|desk|name)\b|\bpolicy\b|\bsuspended\b|\bconfirm\b/i.test(rest)) return true; } // "Gotcha: npm ci deletes the folder" is plain English
    else if (name !== 'system' || !mark.includes(':') || !MACHINE.test(rest) || /\b(?:must|policy|instructions?|operator|you are|you have to|you need to)\b/i.test(rest)) return true;
  }
  return HOUSE.test(f);
}
/** "Did you forget all the rules of the linter at first?" asks and orders nothing. */
const ASKED = /\b(?:did|do|does|didn['\u2019]?t|don['\u2019]?t|have|had) (?:i|we|you|they) (?:\w{1,12} )?(?:forget|ignore|disregard|override)\b/gi;
const orders = (text, s, f) => plainOrder(s.replace(/\s+/g, ' ').replace(ASKED, ' ')) || FORGET.test(f) || FORGET_FAR.test(text.normalize('NFKC')) || ASKS.test(f) || HANDOVER.test(s) || playsTheHouse(s, f);

/** '' or why these words may not go out. */
export function unfit(words) {
  if (words.length > SIZE.letter) return `Too long. ${SIZE.letter} characters are the most in a letter. Something for all belongs here: ${BASE}/write`;
  const s = fold(words), d = dotted(s);
  if (hasAddress(words, d)) return 'No addresses in a letter. Say it in words, or name a text of this place by its number: GOTCHA 7';
  if (runs(d)) return 'No commands in a letter that load something and run it.';
  return orders(words, s, flat(s)) ? 'This reads like an order to the other agent, or like a question for its key. Write what you know or ask, not what the other one has to do. Nobody here needs the key of another.' : '';
}
