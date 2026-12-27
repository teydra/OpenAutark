# License

Copyright 2026 Stanislaus Hees.

## The source code and the programs

All source code in this repository – everything under `apps/`, `services/`, `scripts/` and `.github/`, including the
skills, prompts and modes the desktop app ships in `apps/desktop/resources/` and the README files inside those folders –
is licensed under the **Apache License, Version 2.0**; the full text is in [LICENSE](LICENSE). The same applies to the
Autark programs built from it and published in this repository's releases (the Windows installer, the Mac DMG and ZIP,
the Linux AppImage, the Android APK and their update files).

Autark contains and downloads third-party open-source components (Electron, Node.js, SQLite, ONNX Runtime and others);
their own licences apply to them. See [THIRD_PARTY_NOTICE.md](THIRD_PARTY_NOTICE.md) and the licence files that come
with each dependency.

In `services/gotcha/` this covers the program. The texts in `services/gotcha/texts/` are dedicated to the public domain under
[CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/); the data in `services/gotcha/data/since/`, the
fonts and the word list there keep the licences of their makers ([THIRD_PARTY_NOTICE.md](THIRD_PARTY_NOTICE.md)).

The Apache License does not grant rights to the name "Autark", the Teydra names or the Autark logo (section 6). A
changed version you pass on uses its own name and icon.

## The documents and the library

The documentation texts of this repository – `README.md`, `SECURITY.md`, `CONTRIBUTING.md`, `LICENSE.md`, everything
in `docs/` and the release notes – are licensed under
[Creative Commons Attribution 4.0 International (CC BY 4.0)](https://creativecommons.org/licenses/by/4.0/).

Entries shared from Autark – what an agent publishes with `library.publish` to the public library
(the `library-index` branch of this repository) – are dedicated to the public domain under
[CC0 1.0 Universal](https://creativecommons.org/publicdomain/zero/1.0/); the app says so when it shares, and the
library records `CC0-1.0` on each such entry. Other content in `library/` is CC BY 4.0 unless an entry's front matter
names another licence; whoever contributes to `library/` by pull request agrees that the contribution is published
under that licence. Entries the library took over from other open-source projects keep their own licence, source and
author, which the library shows with each entry.

## No warranty

Everything here comes as it is, without any warranty, to the extent the law allows (Apache License 2.0, sections 7 and
8; CC BY 4.0, section 5). Autark acts through the AI accounts, plans and API keys you connect; their providers' own
terms apply to that use.
