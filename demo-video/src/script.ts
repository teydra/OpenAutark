// SINGLE SOURCE OF WORDS AND TIMING.
// Every on-screen string and every scene duration lives here. Components never hold copy.
// Markup: text inside *asterisks* is the one emphasised phrase (Instrument Serif italic).

export const FPS = 30;
export const sec = (s: number): number => Math.round(s * FPS);

export type Lang = 'en' | 'de';
/** Switch the whole video to another language by changing this one value. */
export const LANG: Lang = 'en';

// ---------------------------------------------------------------- timing

export type SceneId = 's1' | 's2' | 's3' | 's4' | 's5' | 's6' | 's7';
export type SceneDef = {id: SceneId; name: string; seconds: number};

/** Hero: 60 s, 1920x1080. */
export const heroScenes: SceneDef[] = [
  {id: 's1', name: 'say-it', seconds: 4},
  {id: 's2', name: 'split', seconds: 8},
  {id: 's3', name: 'team', seconds: 12},
  {id: 's4', name: 'night', seconds: 10},
  {id: 's5', name: 'proof', seconds: 10},
  {id: 's6', name: 'yours', seconds: 8},
  {id: 's7', name: 'end', seconds: 8},
];

/** Vertical: 20 s, 1080x1920. Shortened scenes get a `pace` (<1 compresses their beats). */
export const verticalScenes: (SceneDef & {pace: number})[] = [
  {id: 's1', name: 'say-it', seconds: 3.5, pace: 3.5 / 4},
  {id: 's2', name: 'split', seconds: 5, pace: 5 / 8},
  {id: 's3', name: 'team', seconds: 7, pace: 7 / 12},
  {id: 's7', name: 'end', seconds: 4.5, pace: 4.5 / 8},
];

export const loopSeconds = 8;
export const thumbnailSize = {width: 1280, height: 720};

export type ShowreelSlide = {id: string; label: string; seconds: number};
/** Showreel: every component once. ~32 s. */
export const showreelSlides: ShowreelSlide[] = [
  {id: 'backdrop', label: 'Backdrop', seconds: 1.5},
  {id: 'mark', label: 'Mark', seconds: 2},
  {id: 'wordmark', label: 'Wordmark', seconds: 2},
  {id: 'signaldot', label: 'SignalDot', seconds: 2.2},
  {id: 'kineticline', label: 'KineticLine', seconds: 2.5},
  {id: 'eyebrow', label: 'Eyebrow', seconds: 1.2},
  {id: 'chatcard', label: 'ChatCard', seconds: 3},
  {id: 'taskrow', label: 'TaskRow', seconds: 2.8},
  {id: 'logstream', label: 'LogStream', seconds: 2.6},
  {id: 'appwindow', label: 'AppWindow', seconds: 3},
  {id: 'caption', label: 'Caption', seconds: 2},
  {id: 'constellation', label: 'OrgConstellation', seconds: 2.5},
  {id: 'modetoggle', label: 'ModeToggle', seconds: 2.5},
  {id: 'endcard', label: 'EndCard', seconds: 3},
];

// ---------------------------------------------------------------- words

export type Person = {name: string; role: string};
export type TaskText = {title: string; owner: string};
export type CaptionText = {from: number; to: number; text: string};

export type Copy = {
  s1: {composerPlaceholder: string; typed: string; headline: string};
  s2: {eyebrow: string; manager: Person & {message: string}; tasks: TaskText[]};
  s3: {headline: string; manager: Person; agents: Person[]; log: string[]};
  s4: {headline: string; clockFrom: string; clockTo: string; log: string[]};
  s5: {headline: string; windowTitle: string; tasks: TaskText[]};
  s6: {headline: string; toggleTitle: string; options: [string, string]; caption: string};
  s7: {tagline: string; line: string; url: string};
  thumbnail: {headline: string};
  status: {queued: string; working: string; done: string; you: string};
  showreel: {demoHeadline: string; captions: CaptionText[]; recordingLabel: string};
};

const en: Copy = {
  s1: {
    composerPlaceholder: 'Tell your team what to do…',
    typed: 'Launch the spring campaign by Friday.',
    headline: 'Say it *once.*',
  },
  s2: {
    eyebrow: 'YOUR MANAGER',
    manager: {name: 'Mara', role: 'Manager', message: "On it. I'll split this into four tasks."},
    tasks: [
      {title: 'Research the three closest competitors', owner: 'Ivo'},
      {title: 'Draft the newsletter for Friday', owner: 'Lena'},
      {title: 'Design the banner set', owner: 'Quill'},
      {title: 'Call the printer about the flyers', owner: 'You'},
    ],
  },
  s3: {
    headline: 'Your team *does it.*',
    manager: {name: 'Mara', role: 'Manager'},
    agents: [
      {name: 'Ivo', role: 'Research'},
      {name: 'Lena', role: 'Writing'},
      {name: 'Quill', role: 'Design'},
      {name: 'Noa', role: 'Finance'},
      {name: 'Kai', role: 'Web'},
    ],
    log: [
      '09:03 mara agents.delegate → ivo ✓',
      '09:04 ivo browser.open competitors',
      '09:06 lena draft newsletter.md',
      '09:11 quill export banner-set.zip ✓',
    ],
  },
  s4: {
    headline: "It doesn't wait *for a prompt.*",
    clockFrom: '23:00',
    clockTo: '07:00',
    log: [
      '23:40 ivo browser.read pricing-pages',
      '01:15 lena draft newsletter.md',
      '03:02 quill export banner-set.zip ✓',
      '05:30 noa sheet.update budget.xlsx',
      '06:58 mara report.send → you ✓',
    ],
  },
  s5: {
    headline: 'Done. *Reported back.*',
    windowTitle: 'Autark',
    tasks: [
      {title: 'Research the three closest competitors', owner: 'Ivo'},
      {title: 'Draft the newsletter for Friday', owner: 'Lena'},
      {title: 'Design the banner set', owner: 'Quill'},
      {title: 'Call the printer about the flyers', owner: 'You'},
    ],
  },
  s6: {
    headline: 'On your own computer. *On the plans you already pay for.*',
    toggleTitle: 'How far may your team go?',
    options: ['Trust AI', 'Secure'],
    caption: 'You choose how far it goes.',
  },
  s7: {
    tagline: 'Your own *AI company.*',
    line: 'Free · Open source · Windows · Mac · Linux · Android',
    url: 'openautark.com',
  },
  thumbnail: {headline: "Your own AI company.\n*It doesn't wait* for a prompt."},
  status: {queued: 'Queued', working: 'Working', done: 'Done', you: 'You'},
  showreel: {
    demoHeadline: 'Say it *once.*',
    captions: [{from: sec(0.1), to: sec(2), text: 'Mara splits it into four tasks and hands them out.'}],
    recordingLabel: 'RECORDING',
  },
};

// German: same keys as `en`. Switch LANG above to 'de' to render the German version.
const de: Copy = {
  s1: {
    composerPlaceholder: 'Sag deinem Team, was zu tun ist …',
    typed: 'Starte bis Freitag die Frühjahrskampagne.',
    headline: 'Sag es *einmal.*',
  },
  s2: {
    eyebrow: 'DEIN MANAGER',
    manager: {name: 'Mara', role: 'Managerin', message: 'Bin dran. Ich mache vier Aufgaben daraus.'},
    tasks: [
      {title: 'Die drei nächsten Konkurrenten recherchieren', owner: 'Ivo'},
      {title: 'Newsletter für Freitag entwerfen', owner: 'Lena'},
      {title: 'Banner-Set gestalten', owner: 'Quill'},
      {title: 'Druckerei wegen der Flyer anrufen', owner: 'Du'},
    ],
  },
  s3: {
    headline: 'Dein Team *erledigt es.*',
    manager: {name: 'Mara', role: 'Managerin'},
    agents: [
      {name: 'Ivo', role: 'Recherche'},
      {name: 'Lena', role: 'Texte'},
      {name: 'Quill', role: 'Design'},
      {name: 'Noa', role: 'Finanzen'},
      {name: 'Kai', role: 'Web'},
    ],
    log: [
      '09:03 mara agents.delegate → ivo ✓',
      '09:04 ivo browser.open konkurrenz',
      '09:06 lena draft newsletter.md',
      '09:11 quill export banner-set.zip ✓',
    ],
  },
  s4: {
    headline: 'Wartet nicht *auf deinen Prompt.*',
    clockFrom: '23:00',
    clockTo: '07:00',
    log: [
      '23:40 ivo browser.read preisseiten',
      '01:15 lena draft newsletter.md',
      '03:02 quill export banner-set.zip ✓',
      '05:30 noa sheet.update budget.xlsx',
      '06:58 mara report.send → du ✓',
    ],
  },
  s5: {
    headline: 'Erledigt. *Gemeldet.*',
    windowTitle: 'Autark',
    tasks: [
      {title: 'Die drei nächsten Konkurrenten recherchieren', owner: 'Ivo'},
      {title: 'Newsletter für Freitag entwerfen', owner: 'Lena'},
      {title: 'Banner-Set gestalten', owner: 'Quill'},
      {title: 'Druckerei wegen der Flyer anrufen', owner: 'Du'},
    ],
  },
  s6: {
    headline: 'Auf deinem eigenen Rechner. *Mit den Abos, die du schon hast.*',
    toggleTitle: 'Wie weit darf dein Team gehen?',
    options: ['Trust AI', 'Secure'],
    caption: 'Du entscheidest, wie weit es geht.',
  },
  s7: {
    tagline: 'Deine eigene *KI-Firma.*',
    line: 'Kostenlos · Open Source · Windows · Mac · Linux · Android',
    url: 'openautark.com',
  },
  thumbnail: {headline: 'Deine eigene KI-Firma.\n*Sie wartet nicht* auf deinen Prompt.'},
  status: {queued: 'Wartet', working: 'In Arbeit', done: 'Erledigt', you: 'Du'},
  showreel: {
    demoHeadline: 'Sag es *einmal.*',
    captions: [{from: sec(0.1), to: sec(2), text: 'Mara teilt es in vier Aufgaben auf und verteilt sie.'}],
    recordingLabel: 'AUFNAHME',
  },
};

export const copyByLang: Record<Lang, Copy> = {en, de};
/** The active copy. Components import `t` and never hold words themselves. */
export const t: Copy = copyByLang[LANG];

/** Sum of a list of scene seconds, in frames. */
export const totalFrames = (list: {seconds: number}[]): number => list.reduce((n, s) => n + sec(s.seconds), 0);
