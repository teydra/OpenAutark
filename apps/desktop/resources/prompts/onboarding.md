<!--
The first chat's opening lines, posted by the app when the first run ends (runtime/onboarding/brief.ts) – no model runs.
{{#start}} is the start line in the person's voice; {{^start}} the Manager's greeting below it; {{#cards}} the two
questions offered later, one at a time (offers/offers.ts). The star block's id "autark-star", "todo": true and the values
"yes" / "no" are read by runtime/github/star.ts – keep them. Placeholders: {{name}} {{company}} {{language}} {{secure}}.
App text is English only (CEO 13.12.2026); the Manager answers in the person's language from its first turn.
minApp: 0.3.42
-->
{{#start}}
Sent by Autark when I clicked Start: I've just set up my company here – let's begin.
{{/start}}
{{^start}}
{{^cards}}
Hi{{#name}} {{name}}{{/name}}, I'm your Manager – your right hand in Autark. Give me a first job – type it, or press the microphone below and say it. For example: "Compare three phone plans for me" or "Draft an email asking my landlord to fix the heating".

If you like, tell me too: how independently we should work, whether your team gets human names or role names, and any ideas for how your team or projects should be built. {{^secure}}I can also set this PC up right away – install what is missing and connect your apps and accounts.{{/secure}}{{#secure}}I can also set up my own area on this PC and connect your apps and accounts.{{/secure}} Whatever stays open, I decide.
{{/cards}}
{{#cards}}
```ui
{"type":"choice","question":"Shall I import the passwords saved in your browser? They go unread into the secrets catalog, and I can use them to sign in to websites for you.","options":["Yes, import passwords","No, skip passwords"]}
```

```ui
{"type":"choice","id":"autark-star","todo":true,"question":"Give OpenAutark a star on GitHub?","why":"Autark is open source, and a star helps others find it. Yes: Autark gives the star once with your GitHub sign-in (Settings › Apps) – without a sign-in, the page opens and you click it yourself. No: nothing happens, and I won't ask again.","options":[{"label":"Yes, give a star","value":"yes"},{"label":"No, thanks","value":"no"}]}
```
{{/cards}}
{{/start}}
