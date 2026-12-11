// The anonymous usage count's one line (owner 25.11.2026; 02.12.2026 no switch – "das soll einfach mitgesendet
// werden"; 10.12.2026 one switch again, "Count my use anonymously", for all devices (settings.usage.count); 08.12.2026: once a day also on how many of the last 7 days this PC was used). The
// first run shows it under the choices; README › What Autark counts and the website's
// privacy page say the same in full; runtime/usage/service.ts is what it does.
// Owns: the text. Never: renders or calls the runtime.

/** The switch's label (Settings › General) – the Android app says the same (usage/UsageText.java). */
export const COUNT_LABEL = 'Count my use anonymously';
/** The hint under it. */
export const COUNT_HINT = 'Adds 1 to an anonymous counter, at most once an hour – no ID, no content. One switch for all your devices.';

/** What goes out, in one line (first run). */
export const USAGE_LINE = 'Autark adds 1 to an anonymous hourly counter when this PC is used – platform and hour and, once a day, on how many of the last 7 days it was used (a number 1–7); no ID, no version, no content, and we store no IP address. Settings › General has the switch.';
