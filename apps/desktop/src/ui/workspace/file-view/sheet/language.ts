// What a spreadsheet leaves to the person's own language (24.12.2026): the comma or point in 1.234,50, the order of a short
// date, the names of months, and the formats a file only names by a number. Excel stores "date, short" and shows 25.12.2023 in
// Vienna and 12/25/2023 in New York from the same file; here the page's language decides the same way, through Intl.
// Owns: those marks and names, the formats behind the built-in numbers, and TRUE/FALSE and errors as Excel writes them there.
// Never: reads a format code (format-code.ts), or guesses a currency for a region it does not know.

export interface Language {
  tag: string;
  /** 'de' of 'de-AT'. */
  short: string;
  decimal: string;
  group: string;
  /** Between day, month and year where a format has "/". */
  dateMark: string;
  /** The short date as a format code. */
  date: string;
}

const known = new Map<string, Language>();

export function languageOf(tag: string): Language {
  const found = known.get(tag);
  if (found) return found;
  let safe = 'en-US';
  try { safe = Intl.getCanonicalLocales(tag)[0] ?? safe; } catch { /* no language of that name */ }
  const parts = new Intl.NumberFormat(safe, { numberingSystem: 'latn' }).formatToParts(1234567.8);
  const mark = (type: string, usual: string) => parts.find((part) => part.type === type)?.value ?? usual;
  const day = new Intl.DateTimeFormat(safe, { day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'UTC', calendar: 'gregory' }).formatToParts(0);
  const dateMark = day.find((part) => part.type === 'literal' && part.value.trim())?.value.trim()[0] ?? '/';
  const order = day.map((part) => ({ day: 'dd', month: 'mm', year: 'yyyy' })[part.type as 'day']).filter(Boolean);
  const language: Language = {
    tag: safe, short: safe.split('-')[0], decimal: mark('decimal', '.'), group: mark('group', ','), dateMark,
    date: safe === 'en-US' ? 'm/d/yyyy' : order.length === 3 ? order.join('/') : 'dd/mm/yyyy',
  };
  if (known.size < 50) known.set(tag, language);
  return language;
}

const names = new Map<string, string[]>();

/** The twelve months or, from Sunday, the seven days. */
export function namesOf(tag: string, what: 'month' | 'weekday', length: 'long' | 'short'): string[] {
  const key = `${tag} ${what} ${length}`;
  let list = names.get(key);
  if (!list) {
    // English months are three letters in Excel in every country; Intl writes "Sept" for Britain
    const format = new Intl.DateTimeFormat(tag.startsWith('en') ? 'en-US' : tag, { [what]: length, timeZone: 'UTC', calendar: 'gregory' });
    list = Array.from({ length: what === 'month' ? 12 : 7 }, (_, index) => format.format(what === 'month' ? Date.UTC(2023, index, 15) : Date.UTC(2023, 0, 1 + index)));
    if (names.size < 200) names.set(key, list);
  }
  return list;
}

// Windows' numbers for languages, as formats name them: [$-407] is German
const LCID: Record<number, string> = {
  0x401: 'ar', 0x402: 'bg', 0x404: 'zh-TW', 0x405: 'cs', 0x406: 'da', 0x407: 'de-DE', 0x408: 'el', 0x409: 'en-US', 0x40a: 'es-ES', 0x40b: 'fi',
  0x40c: 'fr-FR', 0x40d: 'he', 0x40e: 'hu', 0x410: 'it-IT', 0x411: 'ja', 0x412: 'ko', 0x413: 'nl-NL', 0x414: 'nb', 0x415: 'pl', 0x416: 'pt-BR',
  0x418: 'ro', 0x419: 'ru', 0x41a: 'hr', 0x41b: 'sk', 0x41c: 'sq', 0x41d: 'sv', 0x41e: 'th', 0x41f: 'tr', 0x422: 'uk', 0x424: 'sl', 0x425: 'et',
  0x426: 'lv', 0x427: 'lt', 0x42a: 'vi', 0x804: 'zh-CN', 0x807: 'de-CH', 0x809: 'en-GB', 0x80a: 'es-MX', 0x80c: 'fr-BE', 0x810: 'it-CH',
  0x813: 'nl-BE', 0x816: 'pt-PT', 0x81a: 'sr-Latn', 0xc07: 'de-AT', 0xc0a: 'es-ES', 0xc0c: 'fr-CA', 0x1007: 'de-LU', 0x100c: 'fr-CH', 0x1407: 'de-LI',
};

/** The language behind the "407" or "de-DE" of a format; undefined for one it does not know. */
export function languageTag(code: string): string | undefined {
  if (/^[0-9a-f]{3,8}$/i.test(code)) {
    const id = parseInt(code, 16) & 0xffff;
    return LCID[id] ?? LCID[0x400 | (id & 0x3ff)];
  }
  try { return Intl.DateTimeFormat.supportedLocalesOf(code.split(',')[0])[0]; } catch { return undefined; }
}

const EURO = new Set(['AT', 'DE', 'BE', 'CY', 'EE', 'ES', 'FI', 'FR', 'GR', 'HR', 'IE', 'IT', 'LT', 'LU', 'LV', 'MT', 'NL', 'PT', 'SI', 'SK']);

function money(tag: string): string {
  let region: string | undefined;
  try { region = new Intl.Locale(tag).maximize().region; } catch { /* no region then */ }
  return region === 'US' ? '$' : region === 'GB' ? '£' : region && EURO.has(region) ? '€' : '';
}

/**
 * The format behind one of the numbers every spreadsheet program knows (0 to 49, and the dates of East Asian files). Excel
 * writes such a format into the file only where it differs, and shows it in the way of the person's country.
 */
export function builtin(id: number, language: Language): string {
  const english = language.short === 'en';
  const hours = language.tag === 'en-US' ? 'h' : 'hh';
  switch (id) {
    case 1: return '0';
    case 2: return '0.00';
    case 3: return '#,##0';
    case 4: return '#,##0.00';
    case 5: case 6: case 7: case 8: {
      const digits = id < 7 ? '#,##0' : '#,##0.00';
      const red = id % 2 === 0 ? '[Red]' : '';
      const sign = money(language.tag);
      if (english) return `"${sign}"${digits}_);${red}("${sign}"${digits})`;
      const with_ = sign ? `${digits} "${sign}"` : digits;
      return `${with_};${red}-${with_}`;
    }
    case 9: return '0%';
    case 10: return '0.00%';
    case 11: return '0.00E+00';
    case 12: return '# ?/?';
    case 13: return '# ??/??';
    case 14: return language.date;
    case 15: return english ? 'd-mmm-yy' : 'dd. mmm yy';
    case 16: return english ? 'd-mmm' : 'dd. mmm';
    case 17: return english ? 'mmm-yy' : 'mmm yy';
    case 18: return 'h:mm AM/PM';
    case 19: return 'h:mm:ss AM/PM';
    case 20: return `${hours}:mm`;
    case 21: return `${hours}:mm:ss`;
    case 22: return `${language.date} ${hours}:mm`;
    case 37: case 38: case 39: case 40: {
      const digits = id < 39 ? '#,##0' : '#,##0.00';
      const red = id % 2 === 0 ? '[Red]' : '';
      return english ? `${digits}_);${red}(${digits})` : `${digits};${red}-${digits}`;
    }
    case 41: return '_-* #,##0_-;-* #,##0_-;_-* "-"_-;_-@_-';
    case 43: return '_-* #,##0.00_-;-* #,##0.00_-;_-* "-"??_-;_-@_-';
    case 42: case 44: {
      const digits = id === 42 ? '#,##0' : '#,##0.00';
      const none = id === 42 ? '"-"' : '"-"??';
      const sign = money(language.tag);
      return english
        ? `_-"${sign}"* ${digits}_-;-"${sign}"* ${digits}_-;_-"${sign}"* ${none}_-;_-@_-`
        : `_-* ${digits} "${sign}"_-;-* ${digits} "${sign}"_-;_-* ${none} "${sign}"_-;_-@_-`;
    }
    case 45: return 'mm:ss';
    case 46: return '[h]:mm:ss';
    case 47: return 'mm:ss.0';
    case 48: return '##0.0E+0';
    case 49: return '@';
    case 32: case 33: case 34: case 35: case 55: case 56: return `${hours}:mm`;
    default: return (id >= 27 && id <= 36) || (id >= 50 && id <= 58) ? language.date : 'General';
  }
}

const TRUTH: Record<string, [string, string]> = {
  de: ['WAHR', 'FALSCH'], fr: ['VRAI', 'FAUX'], es: ['VERDADERO', 'FALSO'], it: ['VERO', 'FALSO'], nl: ['WAAR', 'ONWAAR'], pt: ['VERDADEIRO', 'FALSO'], pl: ['PRAWDA', 'FAŁSZ'],
};
const GERMAN_ERRORS: Record<string, string> = {
  '#N/A': '#NV', '#REF!': '#BEZUG!', '#VALUE!': '#WERT!', '#NUM!': '#ZAHL!', '#SPILL!': '#ÜBERLAUF!', '#CALC!': '#KALK!', '#BLOCKED!': '#BLOCKIERT!', '#FIELD!': '#FELD!',
};

export const truthWord = (truth: boolean, language: Language): string => (TRUTH[language.short] ?? ['TRUE', 'FALSE'])[truth ? 0 : 1];
export const errorWord = (error: string, language: Language): string => (language.short === 'de' ? GERMAN_ERRORS[error] : undefined) ?? error;
