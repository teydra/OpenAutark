# App-Datenschutz („Privacy Nutrition Label“) der iPhone-App im App Store – Variante B

Stand 04.12.2026, Juri, nach Veras Label aus dem Quelltext des Store-Builds (`STORE-PRIVACY-LABEL.md`, 04.12. 23:00; Konrad:
wo etwas offen ist, lieber mehr angeben als zu wenig). Grundlage ist `8a095c99` (PR #150). Variante A („Data Not Collected“) ist
verworfen, weil sie nicht belegt ist. Die Datei gilt für den App-Store-Build (Konfiguration Release, Flag `APP_STORE`), nicht für
Debug-, Simulator- oder Nicht-Store-Builds. Das Manifest `Autark/Resources/PrivacyInfo.xcprivacy` sagt dasselbe wie diese Datei.
**App Store Connect wird erst nach der Freigabe** auf genau diese eine Angabe gesetzt.
**Nachtrag 31.12.2026 (Konrad):** Der Store-Build kann Anrufe mit Agenten, und ein Anruf klingelt über Apples Anrufbildschirm (zwei Zeilen
unten: Anrufe, Push-Token). Die neue Datenschutzprüfung dafür steht aus; vorher wird kein Build damit hochgeladen.

Apples Maßstab (developer.apple.com/app-store/app-privacy-details): „Erfasst“ heißt, Daten verlassen das Gerät so, dass **wir oder ein
Drittpartner** (dessen Code in der App steckt oder der in unserem Auftrag arbeitet) **länger darauf zugreifen können, als für die
Bearbeitung der Anfrage in Echtzeit nötig ist**. Der eigene PC der Person ist weder „wir“ noch ein Drittpartner.

## Kurzantwort

**„Do you or your third-party partners collect data from this app?“ → Ja**, genau ein Datentyp:

| Apple-Kategorie | Was konkret | Zweck | Mit Identität verknüpft | Tracking |
|---|---|---|---|---|
| **Identifiers › Device ID** | IP-Adresse beim Treffpunkt, öffentlicher Geräteschlüssel (dauerhaft je Gerät), Verbindungszeit, Push-Token für Anrufe | **App Functionality** (Verbindung zum eigenen PC herstellen) | **Nein** | **Nein** |

Warum angegeben: Der Treffpunkt läuft bei Render hinter Cloudflare. Render hält IP-Daten laut eigener Datenschutzerklärung „as long as
we need it“ und verarbeitet sie laut DPA (Z. 1.4, 6.2.4) als eigener Verantwortlicher. Apple zählt das als „erfasst“, sobald ein
Drittpartner Daten länger lesbar hält, als die Anfrage braucht, und ordnet IP-Adressen nach ihrer Verwendung ein, z. B. als Device ID.

Warum „nicht verknüpft“: Die App hat kein Konto und keine E-Mail; ein Name, den die Person beim Beitritt eintippt, geht nur an
ihre eigene Firma. Der Geräteschlüssel ist ein Gerätemerkmal, kein Konto, und der Treffpunkt kennt keine Person. Das ist eine Auslegung (Vera). Verlangt Apple auf Rückfrage „verknüpft“, stellen wir um.

Manifest: `NSPrivacyCollectedDataTypes` mit genau einem Eintrag (`NSPrivacyCollectedDataTypeDeviceID`, Linked false, Tracking false,
Zweck `NSPrivacyCollectedDataTypePurposeAppFunctionality`), `NSPrivacyTracking` false, `NSPrivacyTrackingDomains` leer,
Required-Reason-API `UserDefaults` mit `CA92.1` (unverändert).

Die drei Kategorien der Angabe in App Store Connect vom 03.12. (Kundensupport, Fotos, Diagnose) kommen **nicht** zurück, denn sie
waren mit dem Feedback-Formular begründet, und das ist im Store-Build nicht vorhanden.

## Was der Store-Build sendet und wie es eingeordnet ist

| Weg | Was dort ankommt | Einordnung | Fundstelle |
|---|---|---|---|
| Eigener PC der Person (direkt) | Chats, Fotos, Dokumente, Text, geteilte Inhalte | Ende-zu-Ende verschlüsselt an das eigene Gerät der Person: Handshake mit ephemerem X25519, beide Geräteschlüssel signieren, je Richtung ein AES-256-GCM-Schlüssel; nach dem Handshake keine Klartextframes. Seit 0.3.77 läuft das nur noch direkt zwischen den Geräten (WebRTC oder dasselbe WLAN); der Treffpunkt stellt sie einander vor und leitet nichts davon weiter → nicht erfasst | `Core/PeerChannel.swift` (Kopf: „ephemeral X25519, both device keys sign the transcript, HKDF into one AES-256-GCM key per direction“; „Never: … a text frame after the handshake“), `services/remote-relay/src/relay.ts` Kopf („No application frames“), `Core/DirectPipe.swift` |
| Treffpunkt-Server `wss://telecoding-relay.onrender.com/autark` | IP-Adresse und Port, öffentlicher Geräteschlüssel, Verbindungszeit; je Vorstellung eine Verbindungsbeschreibung (WebRTC) | Unser Relay-Code hält das nur im Arbeitsspeicher, solange das Gerät verbunden ist, und schreibt laut Code keine Adressen, Schlüssel oder Inhalte in Logs oder auf Platte. Er gibt die gesehene Adresse an Geräte weiter, die das Gerät gekoppelt haben oder zur selben Firma gehören (Anwesenheit). Der Dienst läuft auf **Render** hinter dessen **Cloudflare**-Netz; beide verarbeiten Verbindungsdaten (IP, Zeit) unter eigenen Bedingungen. Render hält IP-Daten laut seiner Datenschutzerklärung „as long as we need it“, ohne feste Frist, und verarbeitet sie laut DPA (Z. 1.4, 6.2.4) als eigener Verantwortlicher (Vera, 04.12.). **Angegeben als Device ID, App Functionality, nicht verknüpft, kein Tracking** | `Core/ConnectionAddress.swift`, `services/remote-relay/src/relay.ts` (Kopf, `entry`/`presence`), `services/remote-relay/src/company.ts` Kopf („every device of a company sees the others online, with the address it is seen on“), openautark.com/privacy#meeting-server |
| Oberflächen-Aktualisierung | – | Im Store-Build aus: `UiUpdate.updatesEnabled = false`, keine Schlüssel, kein Abruf; die Oberfläche kommt nur aus dem App-Bundle | `Core/UiUpdate.swift` (`#if APP_STORE`) |
| Feedback-Formular | – | Im Store-Build nicht vorhanden (Einstellungen, Befehlspalette, Versand und Warteschlange gesperrt); die CSP des Store-Builds erlaubt nur `connect-src 'self' blob:` | `apps/desktop/src/ui/feedback/*` (`iosStoreTextOnly()`), `Core/UiFiles.swift` Z. 27, `Tests/CoreTests/UiTests.swift` |
| „Hey Autark“ („Talk to Autark“) | Was die Person nach dem Ton sagt, als Aufnahme; verweigert iOS die Aufnahme, ihre Antwort auf Siris Frage „Was soll Autark tun?“ als Text (Siri schreibt ihn nach Apples eigenen Bedingungen, die App öffnet dafür kein Mikrofon) | Nur auf ihren Ruf oder Tipp, mit Mikrofonzeichen, Ton und Live Activity oder Mitteilung; Ende-zu-Ende verschlüsselt an den eigenen PC wie Chats und Fotos (Zeile 1), kein Server von uns liest mit. Zustimmung vorher im Text der KI-Datennutzung (`AiConsent`, seit Fassung 2). Keine neue Datenart auf dem Label, solange Zeile 1 so eingeordnet ist; vor der Einreichung datenschutzseitig gegenlesen | `App/Quick/TalkCenter.swift`, `Core/VoiceInbox.swift` |
| Anruf mit einem Agenten | Die Stimme der Person, live, solange der Anruf dauert | Nur wenn die Person anruft oder abnimmt, mit Apples Mikrofonzeichen. Über WebRTC (DTLS-SRTP) oder den Kanal aus Zeile 1 an den eigenen PC, von dort an den KI-Anbieter der Stimme, den die Person gewählt hat; kein Server von uns hört mit, die App speichert nichts. Zustimmung vorher im Text der KI-Datennutzung (`AiConsent`, Fassung 3), auch wenn der Anruf auf Apples Anrufbildschirm beginnt. Eingeordnet wie Zeile 1; bei der ausstehenden Prüfung ist zu entscheiden, ob „Audio Data“ dazukommt | `App/RingPhone.swift`, `Core/AiConsent.swift`, `apps/desktop/src/ui/chat/call/*` |
| Diktat, Sprachnachrichten, Aufnahmen | – | Im Store-Build gesperrt, in der Oberfläche und nativ (`StoreVoicePolicy`); das Mikrofon öffnet sich der Seite nur für einen Anruf | `Core/StoreVoicePolicy.swift`, `App/PageBridge.swift` |
| Nutzungssignal | – | Die iPhone-App sendet keines; Aktivität kann nur am verbundenen PC als dessen Nutzung zählen, das sendet der PC | `git grep usage` in `apps/ios`: kein Aufruf |
| Push-Token für Anrufe (PushKit) | Eine Kennung, die Apple dieser App auf diesem iPhone gibt | Ende-zu-Ende verschlüsselt an die eigenen PCs der Person. Klingelt ein Agent, gibt der PC sie dem Treffpunkt-Server und der Apple; der Push ist leer: kein Name, keine Firma, keine Anrufnummer. Alles Weitere holt die App direkt vom PC. Gehört zur angegebenen Device ID, App Functionality | `Core/RingDesk.swift`, `Core/RingSearch.swift`, `App/RingPhone.swift`, `services/remote-relay` |
| Push für gewöhnliche Mitteilungen | – | Aus (`AutarkPushEnabled: false`) | `project.yml`, `Core/PushRegistration.swift` |
| Direktverbindung (WebRTC, seit 0.3.77) | IP-Adresse und Port bei `stun.cloudflare.com` | Die App fragt dort ihre eigene öffentliche Adresse, um das Gerät der Person direkt zu erreichen; Inhalte gehen nicht dorthin. Dieselbe Datenart wie beim Treffpunkt (IP-Adresse, Device ID), keine neue Angabe | `App/RTCLink.swift` |
| Öffentliche Relays (Nostr, ab der nächsten iPhone-Version) | IP-Adresse, wann die App verbunden ist und sendet, verschlüsselte Nachrichten unter stündlich wechselnden Namen | Darüber finden sich die Geräte ohne den Treffpunkt: bis zu einigen der 70 Relays aus der mitgelieferten Liste, betrieben von Dritten; einige fragt die App nach der Uhrzeit. Jede Nachricht hat einen eigenen Wegwerfschlüssel. Lesen kann ein Relay nichts. Wer eine neunstellige Nummer kennt oder alle durchprobiert, kann erkennen, dass ein Gerät nach ihr fragt. Daneben fragt die App auch `stun.l.google.com` nach ihrer öffentlichen Adresse. Dieselben Datenarten wie beim Treffpunkt, aber neue Empfänger: vor der Einreichung gegenlesen | `Core/Find/*`, `Core/Finding.swift`, `App/RTCLink.swift` |
| Nummer einer neuen Firma (Company ID) | Firmenschlüssel und Nummer | Der Treffpunkt speichert dauerhaft nur, dass eine Nummer vergeben ist, an welchen Schlüssel (Fingerabdruck) und ob sie fertig eingerichtet ist, ohne Name, Gerät oder Adresse. Das Handy lässt sich die Nummer nur bestätigen, es vergibt keine | `Core/RelayLink.swift` („A phone joins, it never allocates numbers“), `services/remote-relay/src/numbers.ts` Kopf |
| Name beim Beitritt mit Company ID | Der Name, den die Person eintippt | Geht in der verschlüsselten Direktverbindung an ein Gerät der eigenen Firma, nicht an den Treffpunkt → nicht erfasst | `Core/WhoJoins.swift`, `Core/RemotePair.swift` |
| Drittanbieter-Code | – | Einziges Paket im Store-Build ist WebRTC (`stasel/WebRTC`); sein eigenes Manifest nennt keine erfassten Daten und kein Tracking. `apple/swift-crypto` gehört nur zu den Kerntests, nicht zur App. Kein Analyse-, Absturz- oder Werbe-SDK | `project.yml`, `Package.swift` |
| Protokolle, Keychain, App-Group | – | Bleiben auf dem Gerät (`os.Logger`, `AfterFirstUnlockThisDeviceOnly`) | `Core/RelayLink.swift`, `Platform/KeychainStore.swift` |

Daten, die Apple selbst über TestFlight, Absturzberichte mit Opt-in der Person oder die Systemeinstellungen erhebt, sind Apples
Erhebung und gehören nicht in dieses Label.

**Tracking: Nein.** Kein IDFA, kein AdSupport/AppTrackingTransparency, keine Tracking-Domains.

## Freigabe und Nachträge (Vera, 04.12.)

Variante B ist von Vera datenschutzseitig freigegeben (Konrads Ja), unter diesen Bedingungen:

- Das Archiv des freigegebenen Builds enthält das `PrivacyInfo.xcprivacy` der App mit genau dem Inhalt oben und daneben höchstens das
  von WebRTC (seit 31.12.2026), solange dieses keine erfassten Daten und kein Tracking nennt. `Tools/verify-archive.sh` druckt jedes
  Datenschutz-Manifest des Archivs per `plutil -p` und bricht bei jedem weiteren oder abweichenden ab.
- App Store Connect wird erst nach Veras Gegenlesung der SHA und des Archivberichts auf diese eine Angabe gesetzt (Device ID ›
  App Functionality › nicht verknüpft › kein Tracking).
- Keine Änderung am Store-Build ohne erneute Prüfung (siehe unten).

Offen sind noch einige Punkte. Sie können das Label nur verkleinern, und keiner davon hält die Angabe auf:

1. Render: Log-Stream-Ziele, Aufbewahrung und Zugriff auf Dienst- und Edge-Protokolle mit IP. Anfrage am 04.12. gesendet.
   Felix' Angabe (04.12., von Vera nicht bestätigt):
   - Die Anwendungslogs der letzten zwei Tage zeigen keine Client-IPs.
   - Ein Log-Stream-Ziel ist nicht eingerichtet.
   - Der Tarif hält Dienstlogs 7 Tage und hat keine HTTP-Request-Logs.
   - Render-interne Edge-Protokolle sind über unseren Zugang nicht einsehbar.

   Antwortet Render, dass nichts länger gehalten wird, als die Verbindung braucht, kann die Angabe entfallen.
2. Cloudflare: Zugriffs- oder Edge-Protokolle, die wir einsehen könnten.
3. Region: Das Einstellungsfeld zeigt „Frankfurt (EU Central)“, der DNS-Name führt aber auf `gcp-us-west1-1.origin.onrender.com`. Bis
   das geklärt ist, machen wir keine Aussage zur Region.
4. Der laufende Relay-Stand ist noch gegen den geprüften Quellstand zu belegen (Deploy-Commit des Dienstes).

## Wenn sich der Store-Build ändert

Neu prüfen, bevor ein Build mit dieser Änderung hochgeladen wird: Feedback, Nutzungssignal, ein weiterer Push oder ein weiterer Weg für Ton im Store-Build, ein neues
Paket oder SDK, ein neuer Netzwerkweg in `apps/ios` oder in der gebündelten Oberfläche, eine eigene Datenhaltung des Treffpunkts.

Geprüft am 31.12.2026 für 0.3.78, am Code: neu sind das Paket WebRTC, der Netzwerkweg zu `stun.cloudflare.com` und die gespeicherten
Nummern des Treffpunkts (Zeilen oben). Die Angabe bleibt eine einzige: Device ID, App Functionality, nicht verknüpft, kein Tracking.

Am 2.1.2027 ergänzt, noch nicht gegen die Angabe geprüft: die öffentlichen Relays und `stun.l.google.com` (Zeile oben).

## Weitere Pflicht aus 5.1.1(i): Datenschutz-Link in der App

Settings › Devices › Connection verlinkt `https://openautark.com/privacy/#meeting-server` (`apps/desktop/src/ui/settings/connect-text.ts`).
Konto-Löschung (5.1.1(v)) entfällt: Die App hat kein Konto.

## Weitere Pflicht aus 5.1.2(i): Einwilligung vor der Weitergabe an KI-Anbieter

Beim ersten Start, auch nach einem Update, zeigt die App einmal `ConsentScreen` (`Autark/App/Views.swift`): was gesendet wird, wohin es geht,
`https://openautark.com/privacy/`, Agree / Not now. Ohne Zustimmung lässt `PageLink` nur die in `Core/AiConsent.swift` genannten Aufrufe
(Lesen, Verbindung, Stoppen, Entfernen) durch. Ändern und widerrufen: Settings › Devices › AI data use.

Offen: Die Datenschutzseite nennt die verbundenen KI-Anbieter nur bei Kalender, Gmail, Transkription und Feedback. Ein allgemeiner Abschnitt
über Chats, Fotos und Dateien fehlt dort noch.
