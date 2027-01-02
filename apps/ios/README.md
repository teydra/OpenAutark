# Autark für iPhone (der eine Link: Kopplung per Code, Rahmen auf dem Kanal – Stand 02.12.2026)

Native iPhone-Hülle für Autark, Schwester der Android-App (`apps/android`): tritt mit **„Enter a code“** einer Firma bei (Company ID oder My ID, 9 Ziffern,
QR-Code oder getippt), spricht nur direkt mit den Geräten der Firma und zeigt
die **Handy-Oberfläche, die die App selbst mitbringt**; Agenten, Modelle und Daten bleiben auf den Geräten der Firma. Swift 5-Sprachmodus, iOS 17+, SwiftUI +
UIKit, Apple-Frameworks und libwebrtc (App-Ziel, siehe WebRTC).

**Stand (02.12.2026, „native iPhone on the one link“):** Die App spricht dasselbe Protokoll wie die Android-App (identity-sync P5/P8, Vorlage
`apps/android/.../relay/`): Kopplung per Code mit dem 4-stelligen Abgleich und der versiegelten Zusage (Firmenzertifikat, Zeile, Firmenschlüssel, Nummern,
die PCs der Firma), Treffpunkt-Protokoll 2, Link-Protokoll 3 – **nur Rahmen** auf dem gepinnten Kanal (kein HTTP über Ströme, **kein Token**), die
Aufrufe der Seite und die eigenen der App auf **einem** Kanal. Der plattformneutrale Kern (`Autark/Core`) baut unter Linux und besteht dort alle Tests
(250, einer übersprungen ohne echte Gegenstelle) – auch mit `-DAPP_STORE` – und ist gegen einen echten Headless-Desktop und den echten Treffpunkt-Code (lokal, nicht der
Produktions-Treffpunkt) gelaufen (siehe „Gegen den echten Desktop“). Die SwiftUI/UIKit/WebKit-Teile (`Autark/App`, `Platform/KeychainStore`, `Shared`, `Widgets`, `Share`, `Tests/AppTests`)
sind **nur gelesen, nicht kompiliert** (kein Mac hier): sie müssen auf einem Mac gebaut und auf einem Gerät geprüft werden – siehe „Auf einem Mac“.

## Aufbau

| Ordner | Inhalt |
|---|---|
| `Autark/Core/` | Plattformneutraler Kern (Foundation + CryptoKit, Framework `AutarkCore`; unter Linux swift-crypto), Datei für Datei wie Androids `relay/`: `Crypto` (Ed25519, X25519, HKDF, AES-GCM, base64url, Company ID / My ID mit Luhn-Prüfziffer), `Json`, `Proofs` (Firmenzertifikat, versiegelte Zusage), `Membership` (was das Handy von seiner Firma behält), `Presence` (gepinnte PCs und die übrigen Geräte der Firma am Treffpunkt), `RelayLink` (Treffpunkt-Protokoll 2), `RemotePair` (Kopplung v2, byte-gleich mit `shared/link/sas.ts`), `DigitProof` + `Cpace` + `Elligator` (die zwei Ziffern eines neuen eigenen Geräts, byte-gleich mit `shared/link/digit-proof.ts`), `PersonKeys` + `PersonPoint` + `PersonEntries` + `PersonList` + `PersonTaking` + `PersonProof` (My ID: die unterschriebene Geräteliste einer Person, byte-gleich mit `shared/person`; noch ohne Aufrufer), `PhonePairing`/`Pairing`/`PairRun`, `CodeWords` (Sätze und Ziffern des Codes, Tasten im Feld für ein älteres Gerät), `OfferCode` (Blatt mit dem Code bei „Add to this phone“), `Enrol` (einmaliges Nachholen des Zertifikats), `PeerChannel` (Handshake `wf-peer-v1`, Link-Protokoll 3, Zeile im Hello), `PageLink` (der eine Rahmensatz zwischen Seite, App und Gerät), `AiConsent` (Einwilligung zur Weitergabe an KI-Anbieter: ohne sie lässt `PageLink` nur Lesen, Verbindung, Stoppen und Entfernen durch), `UseLink` (die eigenen Aufrufe der App auf dem Link), `PhoneConnection` + `PcLinks` (ein Kanal je Gerät, die Seite auf dem ersten offenen), `Route`/`DirectPipe`/`DirectSDP`/`DirectFrames`/`LinkPipe`, `DirectAgain` (die Schritte zurück auf den Direktweg), `Door` + `OwnNets` (fragt ein anderes Handy nach einem Port), `Entrance` + `Loopback` (lokaler Eingang), `UiFiles` + `UiUpdate`, `DownloadChunks` („Save to phone“), `Wake`, `Notices`, `PushRegistration`, `LiveState`, `UseRules`, `PhoneUseResponder`, `QuickOpen`, `BehindWatch`, `LiveTokens`, `QuickSend` + `ShareInbox`, `KeptDictations` (noch nicht gesendete Diktate, je Aufnahme eine Datei), `Companies` (mehrfirmenfähig, Port 47920+n), `ConnectionAddress`, `CssColor`, `Again`, `Sync`, `Runner/` |
| `Autark/Platform/` | `PhoneUi` (die mitgelieferte Oberfläche aus dem App-Bundle `ui/`, `URLSessionUiNet` für die Suche nach einer neueren), `URLSessionSocket` (WebSocket über `URLSessionWebSocketTask`, mit eigenem Verbindungs-Zeitlimit und Rahmengröße je Aufruf), `KeychainStore` (Schlüssel, nur dieses Gerät, `AfterFirstUnlockThisDeviceOnly`) |
| `Autark/Shared/` | App **und** Widget-Erweiterung: `LiveIntents` (ActivityKit-Attribute `AutarkAgentActivityAttributes`, Knöpfe der Live Activity als `LiveActivityIntent`, Intents der Steuerelemente, `QuickBridge`), `LiveViews` (Sperrbildschirm-Banner, Dynamic Island, Sperrbildschirm-Widgets) |
| `Autark/Widgets/` | Widget-Erweiterung `AutarkWidgets` (iOS 18): Live Activity, Sperrbildschirm-Widgets, Steuerzentrale (`ControlWidget`) |
| `Autark/Share/` | Share-Extension `AutarkShare`: Bilder, Text, Links in einen Chat (App Group, die App sendet) |
| `Autark/App/Quick/` | `LiveController` (ActivityKit, Token), `QuickCenter` (Schnellzugriffe über die eigenen Aufrufe auf dem Link), `QuickIntents` (App Intents, `AutarkShortcuts`, `ChatEntity`), `DictationView`, „Hey Autark“ (`TalkIntent`, `TalkCenter`, `TalkMic`, `TalkGuide`) |
| `Autark/App/` | SwiftUI: `AutarkApp`, `AppModel`, `Views` (Verbinden · Scanner · Code · Warten · Seite · Eingang belegt · KI-Einwilligung), `QRScanner` (AVFoundation), `QRPicture` (QR-Code aus einem Foto, „Choose from gallery“), `PageBridge` (WKWebView, Gate-Cookie, `NativePort`-Kanal, Rahmen der Seite zum Link, Teilen-Dialog für „Save to phone“), `Notifier` (lokale Benachrichtigungen über `UNUserNotificationCenter`) |
| `Tests/CoreTests/` | XCTest des Kerns (läuft auch unter Linux) inkl. `DesktopVectors.swift`, `CompanyVectors.swift`, `ProofVectors.swift` und `PersonVectors.swift` (vom echten Desktop-Code erzeugt) und den Prozess-internen Gegenstellen (`TestSupport.swift`: Firma, PC-Seite von Handshake, Rahmen und Kopplung, Treffpunkt Protokoll 2) |
| `Tests/AppTests/` | XCTest nur im Simulator: echte `WKWebView` gegen den lokalen Eingang und den Link, `AppModel`, Keychain |
| `Tools/` | `build-ui.sh` (die eigene Oberfläche ins Bündel), `embed-vectors.mjs` (Testvektoren und Relay-Liste des Desktops nach Swift; `--check` prüft nur), `check-linux.sh`, Lauf gegen einen echten Desktop und im Simulator (`e2e-pc.mjs`, `pc-up.sh`, `e2e-sim.sh`), Runner- und TestFlight-Werkzeuge |
| `project.yml` | XcodeGen-Projekt (`Autark.xcodeproj` wird erzeugt, nie eingecheckt) |
| `Package.swift` | derselbe Kern als Swift-Paket, damit seine Tests auch ohne Xcode laufen (Linux/WSL: `swift-crypto` ersetzt CryptoKit) |

## Kopplung per Code (identity-sync P5, aus `RemotePair.java`, `PhonePairing.java`, `Membership.java`)

„Enter a code“ nimmt eine **Company ID** oder **My ID** (9 Ziffern, Leerzeichen/Striche erlaubt, oder der QR-Link `https://openautark.com/pair/#<Firmenschlüssel>#<Code>`,
`autark://pair/#<Firmenschlüssel>#<Code>`; das zweite `#` darf auch als `%23` ankommen, ältere PCs zeigen den Link mit dem Code allein); für bestehende Firmen und persönliche Codes bleibt die 9. Ziffer die Luhn-Prüfziffer.
Neu reservierte Company IDs verwenden Luhn + 2 (modulo 10) und eine eigene Ableitung aus dem Firmenschlüssel.
Nur mit `companyNumbers: 1` und `directOnly: true` sucht die App sie über `find` mit `kind: "company"` – QR-Schlüssel und Geräte-Pins prüft sie lokal.
Der bestätigte Beitritt muss im verschlüsselten Paket genau dieselbe Company ID ergeben. Bei jeder Anmeldung mit Zertifikat bleibt das iPhone
unsichtbar und bestätigt die vorhandene Reservierung mit `company/have`; es vergibt selbst keine Nummern. Ein frischer
Geräteschlüssel (Ed25519) meldet sich am Treffpunkt an und fragt `find` unter dem Code; genommen wird nur ein Eintrag, dessen **Firmenzertifikat** der
Firmenschlüssel für genau diesen Schlüssel signiert hat und das den Code beweist (Company ID des Firmenschlüssels oder My ID des Nutzers, für den das Gerät
antwortet) – bei einer My ID die eigenen Geräte der Person vor denen der CEOs. Nennt der Link den Firmenschlüssel (oder kennt das Handy ihn schon, wie bei
„Add to this phone“ und einer hier gelöschten Firma), wird nur ein Gerät genau dieser Firma gefragt; ein Link mit einem unvollständigen Schlüssel wird
abgelehnt und nie als Code allein gelesen. `remote1` (v 2) mit dem Code; die Antwort muss vom gefundenen Gerät kommen und
ihr Zertifikat den Code mit der genannten Bedeutung beweisen; das Transkript deckt die Rolle (`company` / `personal:<n>`); `remote2`: beide Schlüssel
signieren, beide Geräte kennen jetzt **denselben 4-stelligen Code**. Die Person tippt den Code vom Handy auf dem Gerät ein, das schon in der Firma ist.
Hat die App den QR-Code mit Firmenschlüssel selbst gescannt, zeigt sie die vier Ziffern („Joining <Firma> … Type this code on <Gerät>.“).
Ohne Firmenschlüssel oder wenn eine andere App den Link geöffnet hat, zeigt das Handy **acht Ziffern** („Type this code on your other device.“):
die vier des Austauschs und vier eigene, für jede Anfrage neu gezogen (`remote2` mit `digits: 8`). Das andere Gerät gibt die letzten vier als MAC zurück
(`status: 'typed'`). Stimmen sie nicht, lässt das Handy die Person erneut tippen (`again`); nach dem dritten Fehlversuch endet die Anfrage.
Erst wenn der MAC stimmt, sagt das Handy etwas über sich (`about`, `proved: true`) und nimmt eine Zusage an. Ein älteres Gerät (kein `types` in der Antwort auf `remote1`) zeigt seinen Code
selbst: Im Fall mit vier Ziffern nimmt die Person dort an; im Fall mit acht fragt das Handy „Which code does your other device show?“, und erst wenn die vier
getippten Ziffern stimmen, geht es weiter (`Pairing.typed`), nach dem dritten falschen Versuch endet die Anfrage auf beiden Geräten. Bei „Add to this phone“
steht der Code in einem eigenen Blatt der App über der Seite (`OfferCode`); die Seite bekommt ihn nicht. `remote3` wartet, bis eine Person auf
einem Gerät der Firma annimmt, und endet mit der Anfrage; die Zusage muss von der Firma des gefragten Geräts sein; die Annahme trägt die **Zusage, versiegelt mit dem Sitzungsschlüssel** (`Proofs.openGrant`; eine lange in Stücken, `parts`/`part`, seit 0.3.68): Zertifikat, Zeile, Nummern, Name und
Schlüssel der Firma, ihre Geräte – die PCs werden die Pins (`Membership.pcs`). Kein Token: der Link nennt das Handy.

**iPhone-Eigenheit (wie die iPhone-Web-App):** sperrt die Person das Handy auf dem Weg zum anderen Gerät, beendet iOS den Socket; das Warten auf die Annahme
meldet denselben Schlüssel neu an und fragt `remote3` für dieselbe Sitzung mit wachsender Pause, bis die Zeit der Anfrage um ist; beim Zurückkehren prüft `Pairing.resumed()` den Socket sofort.
Ein Handy, das vor P5 gekoppelt wurde (Zeile ohne Zertifikat), fragt beim ersten Kanal einmal `{t:'enrol'}` und behält die Antwort (`Enrol`, `Companies.setCompany`).

## Der eine Link (identity-sync P8, aus `PageLink.java`, `PhoneConnection.java`, `phoneuse/UseLink.java`)

- **Treffpunkt-Protokoll 2:** mit Zertifikat meldet sich das Handy mit `v: 2`, `cert`, `users`, `removed` an (die Pins bleiben); der Treffpunkt zeigt ihm dann
  jedes Gerät seiner Firma (`Presence`: Schlüssel = Fingerabdruck, Box vom Schlüssel signiert, Zertifikat vom Firmenschlüssel). Ist kein gepinnter PC online,
  dient ein solches Gerät als Rückfall (`PhonePairing.order`). Ein Treffpunkt mit Protokoll 1 bekommt Protokoll 1.
- **Kanal:** derselbe gepinnte Handshake wie zwischen PCs; das Hello nennt **Link-Protokoll 3** und trägt die signierte Zeile des Handys (`rows: [row]`), damit
  ein Gerät, das das Handy noch nicht kennt, es aufnimmt. Ein Gerät unter Protokoll 3 (älteres Autark) gibt keinen Kanal: „Update Autark on <Gerät> – it is
  older than this app.“
- **Rahmen:** `call {id, method, params}`, `answer {id, result}`, `error {id, error}`, `cancel`, `live {event, data}`, `beat {t:'beat'}` – sonst nichts
  (`shared/link/frames.ts`). Die Aufrufe der Seite behalten ihre (positiven) ids, die eigenen der App nehmen **negative** (`PageLink.appCall`); Live-Rahmen
  gehen an die Seite und an die Hörer der App, Beats an die Seite. Ein Aufruf des Geräts geht an die App, wenn sie die Methode bedient (`phoneUse.request`),
  sonst an die Seite (das Fenster der Synchronisation, `ui/pwa/units.ts`); ohne Seite: `unavailable`. Die Themen sind die Vereinigung aus Seite und App.
- **Welcher Kanal:** ein Kanal je Gerät der Firma (höchstens 8), die Seite auf dem ersten offenen in der Reihenfolge des Handys; fällt er weg, sofort auf den
  nächsten (die Seite hört „link down/up“ und lädt neu). Ein besserer Weg zum selben Gerät (Tunnel → direkt) verschiebt nur die Rahmen – die Seite hört nichts.
  Zwischen Versuchen die eine Warteregel (`Again`: vorn 0,5 … 2 s, hinten 1 … 30 s); ein Kanal, der binnen 5 s stirbt, wartet (`PcLinks.ended`).
- **Die eigenen Aufrufe der App** (`UseLink`, Androids `phoneuse/UseLink`): bei jedem Link `events.subscribe ['system']` und `phoneUse.attach {model, screen,
  ready: false}` – genau die Schlüssel, die der Desktop nimmt (`additionalProperties: false`; das frühere `platform`/`steps` hätte er abgewiesen). Die Antwort
  listet die PCs der Firma: gepinnt und gespeichert. `phoneUse.request` (nur `say`/`done`/`shortcuts`/`open`, `PhoneUseResponder`) wird auf seinem Aufruf beantwortet;
  `notify`-Live-Rahmen werden lokale Mitteilungen (`Notifier`, wie Androids `AppNotices`); Schnellzugriffe, Share-Ablage, Diktat, `phone.liveToken`,
  `phoneUse.control` und **„Forget this phone“** (die Firma vorn, wie „Delete from this phone“) laufen auf demselben Kanal.
- **Eine Firma mit einem Tipp hinzufügen** (`Core/CompanyOffers.swift`, `App/AppOffers.swift`): der PC nennt die Firmen der anderen Geräte
  (`{t:'companies', offers}`), nichts kommt von selbst; der Tipp (`offerAdd` der Seite, Antwort `offerAdded`) schickt `{t:'add'}` mit frischem
  Schlüssel. Eine vom Handy gelöschte Firma wird ein Jahr lang wieder angeboten, ohne andere Firma auf dem Startbild; dann drückt jemand auf einem
  ihrer Geräte Accept. Die Firma vorn bleibt vorn, nur die einzige öffnet sich.
- **Eine neue Firma** (`Core/NewCompany.swift`, `App/AppNewCompany.swift`): das iPhone hostet keine. Der PC der offenen Verbindung legt sie auf
  `{t:'create', id, name}` für seinen eigenen Nutzer an, und nur, wenn das Handy diesem Nutzer gehört; dieselbe `id` ergibt immer dieselbe Firma. Danach
  holt sie der Weg oben aufs Handy, und sie öffnet sich.
- **Eine Firma verlassen** (`Core/Leaving.swift`, `App/AppLeave.swift`): im Drei-Punkte-Menü „Delete from this phone“ oder „Remove … from …“
  (`phone.leave`). Nur dieses Handy: die Firma geht sofort, auch ohne PC; `LeaveTeller` bringt den unterschriebenen Abschied später
  (`phone.forget {gone}`, `Proofs.goneText`), einen alten PC fragt er ohne. Alle Geräte: der Wunsch steht mit seiner Zeit im Schlüsselbund, bevor etwas gelöscht wird; antwortet kein PC, geht die Firma trotzdem sofort vom
  Handy, und `LeaveTeller` sagt es dem nächsten erreichbaren PC (`phone.leave {at}`: beim Start, beim Öffnen, bei neuem Netz; kein eigener
  Hintergrundmodus). Wer der Firma wieder beitritt, zieht den Wunsch zurück. `{t:'left'}` eines gepinnten PCs nimmt die Firma vom Handy; von einem anderen
  Gerät der Firma zählt es nur mit einem Austritt, den ein gepinnter PC für den Schlüssel dieses Handys unterschrieben hat (`Proofs.leaves`). Nur
  die Firma vorn hat eine Verbindung; die übrigen hören es über einen kurzen stillen Blick (`Core/LeaveLook.swift`: beim Öffnen und bei neuem Netz, höchstens
  einmal je Minute). Web-Daten verliert nur die Firma, die geht (`App/OriginWipe.swift`; WebKit selbst kennt nur den gemeinsamen Host `127.0.0.1`).
  WebKit braucht dafür manchmal viele Sekunden oder antwortet nie: Der Wunsch geht deshalb sofort an den PC, und ohne WebKits Ja löscht der nächste Start.

## Seite ↔ App

Die Seite (`apps/desktop/src/ui/pwa/native-port.ts`) wartet auf die Fensternachricht `autark-port` mit einem `MessagePort` aus ihrem **obersten
Fenster**. Android erzeugt ihn mit `postWebMessage`; **WebKit hat das nicht**. Die iOS-Hülle lässt deshalb ein Benutzerskript im Hauptframe
(`atDocumentStart`) einen `MessageChannel` bauen und dessen anderes Ende per `window.postMessage('autark-port', '*', [port])` an die Seite
geben – die Seite bleibt unverändert (`event.source === window.top` trifft zu). Das Gegenstück zum Port ist **ein**
`WKScriptMessageHandler`, der **nur den Hauptframe** annimmt (ein Agenten-iframe erreicht die App nicht) und nur, wenn die Seite zum eigenen
Origin gehört. Nach jedem neuen Dokument wird der Gruß bis zu 8-mal im Abstand von 0,5 s wiederholt, bis die Seite antwortet; `companies`, `status` und
`link.state` werden jeder neuen Seite nachgeliefert. JSON `{t, …}` wie bei Android.

**Der Link der Seite (P8):** die Seite erkennt am User-Agent `AutarkIOS/` (wie `AutarkAndroid/`), dass sie in einer App mit eigenem Link läuft
(`ui/pwa/native.ts inNativeApp`, `phone-link.ts`: seit 02.12.2026 auch für das iPhone). Ihr RPC-Socket sind dann `{t:'link', f}`-Nachrichten über den Port;
`PageBridge` reicht sie an den `PageLink` der Firma und die Rahmen des Geräts als `{t:'link', f}` zurück; `{t:'link.state', up, pc?}` öffnet und schließt
den Socket der Seite. Jedes neue Dokument meldet sich als Seite an, das alte ab (seine Themen gehen dabei am Gerät). Dateien und Medien liest die Seite über
den Link (`files.piece`), ein ```app-Rahmen kommt als `{t:'frame', key, html, policy}` (der Eingang dient ihn unter `/sandbox/frame/<key>`, Antwort
`{t:'frame', key, ok}`), „Save to phone“ als `download`-Stücke (`DownloadChunks`: der Reihe nach, höchstens 25 MB) – die Datei geht in den
**Teilen-Dialog** von iOS (Sichern in Dateien, AirDrop, andere App), danach `{t:'saved', name}`.

Die App versteht außerdem: `colors` (Statusleiste), `haptic`, `card`, `switch`, `add`, `forget`, `leave` `{id, all}`, `offers`, `offerAdd` `{key}` (Antwort `offerAdded`; `status` trägt `offers: true`), `refused`, `voice.live` (nur: kein Neuladen der Oberfläche
während eines Gesprächs), `wake` `{id, key, name}` (Antwort `woken`; `status` trägt `wake: true` – `ui/settings/device-wake.ts` fragt seit 02.12.2026 auch
die iPhone-App), `notify.enable` und `signin` `{id, url, port, path, state, open}` (Anmeldung bei einem KI-Abo, 22.12.2026: `PhoneSignIn` lauscht mit
`Core/SignInReturn` auf dem Port, zu dem der Anbieter den Browser zurückschickt, öffnet dessen Seite als `ASWebAuthenticationSession` – mit den
Anmeldungen von Safari – und schließt sie nach der Bestätigung von selbst; Antwort `signin.back` `{id, query}` oder `{id, error}`, bei jeder neuen Seite
erneut bis `signin.done` `{id}`; ohne `port` öffnet die App nur die Seite, und `signin.done` schließt sie; `status` trägt `signIn: true` und `signInPage: true`); zur Seite gehen `status` (`connected`, `pc`, `wake`, `leave`, `online`/`total`, `limit` während das Tageskontingent des
Treffpunkts erschöpft ist), `companies`, `resume`, `woken`, `push.token` und `notice.answer`. Androids `speak`, `shot`, `hear`, `clip`, `mix.*`, `bubble.*`,
`usage`, `phoneAudio` gibt es hier nicht (ignoriert). Eine angetippte Benachrichtigung bringt die Seite über ihren Hash an die Stelle.

Gate-Cookie: der Eingang lässt nur Anfragen mit dem privaten Cookie `autark_gate` durch (setzt die App per `WKHTTPCookieStore` für `127.0.0.1`);
alles andere bekommt 403. User-Agent: `… AutarkIOS/<Version> (iOS <Release>; <Modell>)`. Die Seite lädt `http://127.0.0.1:<Port>/` – ohne `#token=`.

## Eigene Oberfläche und lokaler Eingang (27.11.2026, P8 seit 02.12.2026)

Die App liefert die Handy-Oberfläche **selbst**; sie kommt weder vom PC noch ohne PC aus dem Netz (ARCHITECTURE.md §8). Wie Androids `UiFiles`/`UiUpdate`/`PhoneUi`/`Entrance`:

- **Im Paket:** `Tools/build-ui.sh` baut `apps/desktop` (`node scripts/build.mjs --only ui`), kopiert `app/ui` nach `apps/ios/build/ui` und schreibt dort die unsignierte Liste `ui.json` (`scripts/ui-list.mjs`). `project.yml` nimmt den Ordner als Ordner-Verweis auf (`<App>/ui/index.html`), alle iOS-Workflows rufen das Skript vor `xcodegen generate` auf. Nichts davon ist eingecheckt (`build/` ist ignoriert).
- **Am Eingang (`Entrance`):** Loopback `127.0.0.1:<Firmenport>` mit Gate-Cookie; `GET`/`HEAD` außerhalb der Datenpfade beantwortet er aus `UiFiles` – sofort, ohne Kanal, auch ohne erreichbares Gerät. **Sonst nichts:** kein Weiterreichen an ein Gerät (P8: die Daten der Seite sind Rahmen über ihren Port und den Kanal der App), nur die ```app-Rahmen, die die Seite über den Link holte (höchstens 16, mit ihrer Sandbox-Richtlinie); jeder andere Pfad ist 404. Der Firmenport ist fest (kein Ausweichen: sonst wechselte der Origin und der Web-Speicher ginge verloren); ist er belegt, zeigt die App den Level „Eingang belegt“ und versucht es alle 3 s neu.
- **Kalter Start:** die App startet ihre Oberfläche immer, mit oder ohne Gerät; die Seite zeigt ihren Verbindungszustand selbst. Kein nativer „Can't reach“-Bildschirm (lädt ein Dokument nicht, lädt die App es nach 3 s still neu), keine PC-Auswahl; `refused` geht weiter zum nächsten Gerät der Firma.
- **Aktualisierung:** `UiUpdate` – beim Zurückkehren in die App höchstens einmal je Minute (`PhoneUi.resumed()`, nicht im Hauptthread) `ui.json` + `ui.json.sig` holen, Ed25519 über die exakten Bytes von `ui.json` gegen die **Schlüsselliste** `UiUpdate.publicKeys` (aktiv `LdtL…`, Reserve `Haes…`), `n` über der neuesten Liste, `shell` höchstens `UiUpdate.shell` – **2 seit dem Link** (die Seite braucht `{t:'link'}`, `{t:'link.state'}`, `{t:'frame'}`; vorher 1, damit die alte App keine Oberfläche nahm, die sie nicht bedienen konnte) –, nur fehlende Dateien über `<sha256>.part` → `<sha256>`, die Liste `lists/<n>.json` zuletzt; eine Seite bekommt beim Dokument-Request die neueste fertige Liste und behält sie; Neuladen beim nächsten Zurückkehren, nicht während `voice.live`. Der Ort: `UiUpdate.base` = `https://github.com/teydra/OpenAutark/releases/latest/download/` (dieselbe Adresse wie Androids `UiUpdate.BASE`).
- **App-Store-Build (Konrad 28.11.2026):** lädt die Oberfläche **nicht** nach (Apple-Richtlinie 2.5.2: kein ausführbarer Code aus dem Netz). `project.yml` setzt für die Konfiguration Release das Compile-Flag `APP_STORE`; darunter ist `UiUpdate.publicKeys` leer, `UiUpdate.base` fehlt, `UiUpdate.updatesEnabled` ist `false`, `PhoneUi.resumed()` tut nichts und ein von einer älteren Version geladener Stand in `AutarkUi` wird nie gelesen (und gelöscht). Debug (Simulator, E2E) behält das Nachladen. `Tools/verify-archive.sh` prüft im Archiv, dass weder Adresse noch Schlüssel in den Binärdateien stehen; der Linux-Lauf testet zusätzlich mit `-Xswiftc -DAPP_STORE`.
- **Tests:** `Tests/CoreTests/UiTests.swift` (Linux und Simulator): Dateien aus dem Bundle, der Eingang (`EntranceTests`: Gate-Cookie, eigene Oberfläche, kein Datenpfad, ```app-Rahmen mit Richtlinie und die neuesten 16, fester Port), `UiUpdate` (Signatur, `n`, `shell`, Pfade, Größen, `.part`, fertig-Liste, Reihenfolge, Schlüsselliste mit Reserve). Der Simulator-Lauf (`ios-e2e.yml`, `[e2e-macos]`) koppelt die App jetzt mit der My ID des Headless-PCs (`e2e-pc.mjs` schreibt `code` nach `pc.json`), öffnet den Chat, sendet „Hallo“ und startet die App kalt ohne PC.

## Direktweg Handy → PC (F29, aus `relay/Route.java`, `DirectPipe.java`)

`PhoneConnection` öffnet den Kanal zu einem PC wie Android: **alle** Peer-Adressen des PCs (`Pc.addresses`: Router-Abbildung, LAN, Tailnet, IPv6 – höchstens 8,
nur `http(s)`) werden gleichzeitig als `ws(s)://<Adresse>/peer/phone` gewählt (`DirectPipe`, URLSession, 1,5 s zum Verbinden und Hochstufen, 8-MiB-Rahmen); die erste, die
aufgeht, führt den **gepinnten Handshake**; die späteren werden geschlossen. Scheitert der Versuch, folgt eine direkte WebRTC-Verbindung
mit demselben Handshake. Ohne direkten Weg bleibt das Gerät unerreichbar; keine Daten über den Treffpunkt.

- **Im selben WLAN zuerst (`Known`, wie Android 16.1.31):** ein bekannter PC, dessen Adresse in einem Netz liegt, in dem das iPhone selbst ist, wird sofort gewählt, neben der Leitung zum
  Treffpunkt und ohne auf ihn zu warten. Ist der Treffpunkt aus, antwortet er nach 3 s noch nicht oder nennt er den PC nicht, versucht das iPhone auch bekannte
  Adressen in anderen Netzen. Findet es so keinen PC, bekommen langsame PCs einen zweiten Versuch mit 5 s. Eine Verbindung braucht in jedem Fall den
  Nachweis des bekannten Geräteschlüssels.
- **Netzwechsel:** Ein abgebrochener WebRTC-Kanal wird neu gewählt. Eine bereits aufgebaute Verbindung braucht den Treffpunkt nicht.
- **Lebenszeichen:** URLSession beantwortet die Pings des PCs selbst und zeigt sie der App nicht; `DirectPipe.checkAlive()` pingt deshalb nach 25 s Stille (Pong zählt als Rahmen),
  `probe()` beendet den Socket erst, wenn binnen 5 s gar kein Rahmen kommt; nach 2 s Stille wird nur schon ein neuer Weg vorbereitet, damit ein PC, der gerade viel tut, seinen Kanal behält.
  Kam die Prüfung selbst zu spät (iOS hatte die App angehalten), fragt sie noch einmal. Dazu schickt das Gerät alle 15 s einen Beat, wenn sonst nichts ging (die Seite sieht ihn).
  Endet ein Kanal oder die Leitung zum Treffpunkt, steht im Log, wie lange er stand und warum er endete (`Ended`: ohne Adresse, Namen und Schlüssel).
- **Woher die Adressen kommen:** aus der Zusage der Kopplung (die Geräte der Firma mit ihren Adressen) und aus der Antwort auf `phoneUse.attach` (bei jedem Link, wie Android;
  der frühere eigene `phone.pcs`-Strom mit dem Token ist weg). Neue Adressen des Seiten-PCs probiert das nächste `check()`.
- **Berechtigung (Local Network):** iOS fragt beim ersten Zugriff im Vordergrund. Ohne Freigabe sind Geräte unter Umständen nicht erreichbar.
  Auf dem Gerät unter Datenschutz & Sicherheit › Lokales Netzwerk ändern. Der Simulator kennt diese Freigabe nicht.

## Wecken eines geschlossenen PCs (aus `relay/Wake.java`)

Die Seite schickt `{t:'wake', id, key, name}` (Einstellungen › Geräte, wenn kein PC antwortet); die App sucht den Wecker des PCs (sein eigener Schlüssel, `findable` am Treffpunkt, ohne Zertifikat) unter der Remote ID dieses Schlüssels (`RelayLink.findKey`),
schickt **eine** versiegelte Anfrage `{op:'wake', at, nonce, sig}` – `sig` ist die Ed25519-Signatur des Handy-Schlüssels über `wf-wake-v1|<Wecker-Fingerabdruck>|<Wecker-Box>|<at>|<nonce>`, Byte für Byte
`wakeText` des Desktops (Vektor in `WakeTests`, derselbe wie in Androids `WakeTest.java` und `phone-wake.test.ts`) – und meldet der Seite `woken` mit oder ohne Fehlersatz. Das geht **nur im Vordergrund**
(der Treffpunkt-Socket lebt nur dort) und nur auf Wunsch der Person; die App weckt nichts von selbst. Dass ein echter geschlossener PC davon aufwacht, belegt nur ein echtes Handy mit einem echten PC.

**Was ohne Hintergrund nicht geht:** iOS hält keine Dauerverbindung; im Hintergrund sind die Sockets weg. Bei jedem Vordergrundwechsel verbindet die App
sofort neu (`check()`), das ist alles, was ohne APNs geht. Alles, was das Handy von sich aus **melden** soll (Antwort der KI, fällige To-dos, eine Frage), braucht APNs. Gebaut ist davon genau eines: der Anruf eines Agenten (nächster Abschnitt).

## Ein Agent ruft an – Apples Anrufbildschirm (31.12.2026)

Klingelt ein Agent, schickt der PC das Push-Token dieses iPhones an den Treffpunkt und der einen **leeren** VoIP-Push an Apple: kein Name, keine Firma, keine Anrufnummer. `RingPhone` (App, dünn: PushKit, CallKit)
meldet ihn sofort als „Autark“ an CallKit – iOS beendet eine App, die das versäumt. `RingSearch` (Core) verbindet derweil **alle** Firmen direkt und fragt ihre PCs mit `calls.live`; `RingDesk` (Core) entscheidet: Name des
Agenten auf den Schirm, anderswo abgenommen oder vorbei → weg, nach `RingDesk`s Frist ohne PC → nicht angenommen. Ablehnen geht als `calls.decline` an den PC, auch wenn die Leitung erst danach steht. Das Token (`phone.ringToken`) bekommt jeder verbundene PC
bei jedem Verbinden neu; ein älterer PC lehnt die Anfrage ab, und das ist alles.

**Annehmen:** WebKit gibt einer Seite unter einem CallKit-Anruf kein Mikrofon, und der Ton des Anrufs lebt in der Seite. Darum ist der Anruf als Video gemeldet (iOS fragt nach Face ID und holt die App nach vorn), dann endet
der CallKit-Anruf, und die Seite öffnet ihn über `?answer=<Anruf>&autoAudio=1` wie bei Android. Kommt die App nicht nach vorn, sagt eine Mitteilung, dass der Anruf wartet. Nativer Ton (libwebrtc) kann später an
derselben Stelle ansetzen (`takenRing`, `openRing`). Ist die App schon vorn, klingelt die Seite selbst, und der gemeldete Anruf endet gleich. Zum Probieren ohne Push: `-AutarkRingDemo <Name>` (nur Debug). Der Simulator hat keinen Anrufbildschirm: CallKit verwirft dort jeden Anruf gleich nach der Meldung, und `simctl push` stellt keinen VoIP-Push zu (iOS 26.2, 31.12.2026). Den Bildschirm, Face ID und den Weg nach vorn zeigt nur ein echtes iPhone.
**Nur ein echtes iPhone zeigt:** ob Apples Push die geschlossene App weckt, den Weg vom Sperrbildschirm nach vorn und das Mikrofon der Seite danach.

## Benachrichtigungen – was jetzt geht und was APNs braucht

Gebaut (ohne Apple-Konto, mit Fakes getestet): `Notices` (Core) trifft dieselben Entscheidungen wie der Service Worker des PCs (`sw-notify.ts`, `badge.ts`): Nutzlast `{title, body, url, tag, kind, silent, id,
clear, ring, closeAfterMs}`; eine Mitteilung je `tag` (die neuere ersetzt die ältere); dieselbe `id` noch einmal wird leise ersetzt, mit der neuesten Vorschau; Chat-Mitteilungen zählen gebündelte Nachrichten; fällige To-dos
baut der PC selbst zu **einer** Mitteilung unter `due` („3 to-dos due“, `runtime/notify/due.ts`), mit `closeAfterMs` 6 s – die App ersetzt nur nach `tag` und schließt nach `closeAfterMs`, nur der Zeitgeber der eigenen Mitteilung; `clear` schließt einen `tag`; der Badge ist die
Summe. `Notifier` + `SystemNoticeCenter` (App) zeigen das als **lokale Benachrichtigungen** (`UNUserNotificationCenter`, Kennung = `tag`, `threadIdentifier = tag`, Delegate zeigt auch im Vordergrund), ein Tippen
bringt die Seite per Hash an die Stelle. **„KI fragt, Person tippt einmal“:** eine Mitteilung mit `ask`/`buttons` (Vorschlag, nicht in der Nutzlast des PCs) bekommt eine Kategorie mit Aktionen ✓ ✕ oder den Beschriftungen
der KI (höchstens 4; iOS zeigt nicht mehr); die Antwort (`yes`/`no`/Beschriftung wie `PhoneSayAnswer`) geht als `notice.answer` an die Seite – die App öffnet sich dabei (`.foreground`), weil sie sonst keine Verbindung hat.
Solange die App läuft, werden die `notify`-Live-Rahmen des Geräts (Thema `system`) zu solchen lokalen Mitteilungen (`UseLink.onEvent` → `Notifier`, wie Androids `AppNotices`). Keine Abfrage beim Start: `notify.enable` (Seite, Vorschlag) oder das Startargument `-AutarkNotifyDemo` für einen Gerätetest fragt einmal und zeigt zwei Beispiel-Mitteilungen.

`PushRegistration` (Core) ist die Schnittstelle für APNs: Erlaubnis → `registerForRemoteNotifications` → Token (hex, Umgebung `sandbox`/`production`, Bundle-ID) → **Senke** (`PushSink`) → Wiederholung bei Vordergrundwechsel,
bis die Senke ihn nahm; Vergessen meldet „kein Token mehr“. Die Senke der App (`PagePushSink`) schickt `{t:'push.token', token, env, bundle, platform:'apns'}` über den vorhandenen Port an die Seite (jeder neuen Seite nachgeliefert).
`Info.plist` trägt `AutarkPushEnabled: false`: solange der Schalter aus ist, fragt nichts und registriert nichts.

**Was für gewöhnliche Mitteilungen fehlt und eine Entscheidung braucht (Konrad/Felix):** (1) ein Ja dazu, dass ihr Inhalt durch Apples Server geht (der Anruf-Push oben ist leer);
(2) **wer APNs sendet.** Die PCs sprechen heute nur Web Push (VAPID, `runtime/pwa/push.ts`) – eine `WKWebView`-App bekommt das nicht. APNs verlangt einen Schlüssel (.p8) des Entwicklerkontos, den ein PC der Nutzer nicht halten darf:
es braucht einen kleinen Server (am ehesten der Treffpunkt, `services/remote-relay`), dem der PC „diese Mitteilung an dieses Gerät“ meldet (der Treffpunkt kennt die Geräteschlüssel); (3) auf dem PC einen Ort für das Token
(Vorschlag: `phone.pushToken {token, env, bundle}`, an die Geräte-Zeile des Handys; `phone.forget` löscht es) und die Seite, die `push.token` weiterreicht; (4) `UIBackgroundModes: remote-notification` und ein stilles `clear`, damit gelesene
Chats ihre Mitteilung auch ohne App verlieren. Nichts davon ist gebaut oder auf einem Gerät geprüft.

## Welle 2 – Live Activity, Dynamic Island, Schnellzugriffe (21.11.2026)

Das Gegenstück zur Android-Blase („<Agent> is using this phone“, Pause, ✕, Zeile, Frage mit ✓/✕ oder eigenen Knöpfen) ist auf dem iPhone eine **Live Activity**: auf dem Sperrbildschirm als Banner, in der **Dynamic Island** als kompakte, minimale und erweiterte Ansicht. Der gemeinsame Vertrag mit den PC-Teilen steht in `workspace/apple-plattformen/IPHONE-WELLE2.md`.

**Zustand (Kern, `LiveState`).** Er besteht aus genau den sieben Schlüsseln des Vertrags `{job, by, line, ask, buttons, state, at}` mit den Grenzen von Android: Zeile 120 Zeichen, höchstens 8 Knöpfe zu je 40 Zeichen, Name 60, Lauf 64. Das Lesen ist nachsichtig, weil ein Push Schlüssel weglassen darf. Die ActivityKit-Attribute heißen **`AutarkAgentActivityAttributes`** `{device}`, denselben Namen nennt der Start-Push des PCs (`attributes-type`).

**Antworten (Kern, `PhoneUseResponder`, `UseRules`).** Die Regeln sind Wort für Wort von Android übernommen (`UseState.java`, `SayChoices.java`). Die App beantwortet nur `say`, `done`, `shortcuts` und `open` (nächster Abschnitt), alles andere mit `bad_request` „Unknown step …“, weil auf dem iPhone WebDriverAgent vom PC aus tippt (Teil D1).
- `say` ohne Frage antwortet sofort `{ok:true}`.
- `say` mit `ask` oder Knöpfen wartet auf ✓ (`yes`), ✕ (`no`) oder ein Label. Nach 60 s ohne Antwort gilt `none`. Bis dahin hält die Frage die folgenden Schritte an.
- Pause, Weiter und Stopp gehen als **`phoneUse.control {job, action}`** an den PC.
- Stopp beantwortet die wartende Frage und alle Schritte in der Schlange mit `ended`. Schritte eines beendeten Laufs werden abgewiesen.
- `done` beendet die Aktivität. Sie bleibt dann noch 8 s mit „Done“ stehen.
- Kommt eine Frage per Push und tippt die Person, bevor die App verbunden ist, wird der Tipp gemerkt. Er beantwortet die Frage, sobald der PC sie mit derselben id erneut schickt (60 s lang).

**Eigene Aufrufe auf dem Link (Kern, `UseLink`, Android-Vorbild `phoneuse/UseLink.java`; seit 02.12.2026 kein eigener `/ws`-Socket mehr).**
- Die Aufrufe der App teilen sich den Kanal der Seite (`PageLink`, negative ids); sie leben so lange wie die Verbindung der App (unter iOS: solange die App läuft).
- Bei jedem Link zu einem Gerät: `events.subscribe ['system']`, dann **`phoneUse.attach {model, screen, ready:false}`** (genau die Schlüssel des Desktops); die Antwort listet die PCs der Firma.
- Das Gerät ruft `phoneUse.request` auf dem Link auf; der Responder antwortet auf genau diesem Aufruf (kein `phoneUse.reply` mehr). Über denselben Link laufen die eigenen Aufrufe der App (`call`/`request`).
- Endet der Link, scheitern wartende Aufrufe sofort; beim nächsten Link meldet sich die App neu an.

**Token (Kern, `LiveTokens`).** Die App meldet **`phone.liveToken`** mit `{kind:'start'|'activity', token, env, bundle, job?}`. `token:null` vergisst einen Token. Jeder Token geht einmal raus, bis der PC ihn annimmt, und nur neu, wenn er sich ändert.

**App (`App/Quick/LiveController`, `Shared/LiveViews`, `Shared/LiveIntents`, `Widgets/AutarkWidgets`).** Pro PC-Lauf gibt es eine Aktivität. Ein neuer Lauf ersetzt die alte, `ended` schließt sie nach 8 s. Die Knöpfe sind `LiveActivityIntent`s (`LiveAnswerIntent`, `LiveControlIntent`); iOS führt sie im Prozess der App aus und startet die App dafür bei Bedarf im Hintergrund. Push-Token, Push-to-Start und die Übernahme per Push gestarteter Aktivitäten sind gebaut, aber nur mit `AutarkPushEnabled` an. Der Schalter ist aus, weil noch nichts diese Pushes sendet. Das Startargument `-AutarkLiveDemo working|asking|buttons|paused|silent|ended|two` zeigt ein Beispiel ohne PC; `two` startet zwei Läufe (die minimale Island-Ansicht erschien damit im Simulator nicht).

**Schnellzugriffe.**
- **App Intents** (unter „Autark“ in Kurzbefehle, Action-Taste, Zurücktippen, Spotlight, Siri; `AutarkShortcuts`):
  - „Screenshot an Autark senden“: nimmt ein Bild entgegen, ohne Bild den neuesten Screenshot der Mediathek.
  - „Antwort an Autark senden“.
  - „Diktat an Autark“: öffnet die App.
  - „Autark öffnen“: mit einem Chat oder auf Heute.
  
  Der Chat ist jeweils ein Parameter (`ChatEntity` aus `chats.list`). Die sendenden Intents laufen ohne App-Fenster: `QuickCenter` startet die Verbindung, wartet bis 20 s auf den PC und sendet mit `files.upload` (bis 2 MiB, darüber `files.uploadChunk` in 2-MiB-Stücken). Einfach-Runde 2 Punkt 23 (30.11.2026): ohne gewählten Chat ist es eine **Aufgabe** durch die eine Aufgaben-Tür `tasks.addLine {text, clientId, attachments}` – erst als Beitrag ohne Chat in der `ShareInbox` gesichert, dann gesendet, sobald der Link steht; mit Chat und „Antwort an Autark“ bleibt es `messages.send {conversationId, body, attachments, clientId}`.
- **Steuerzentrale** (iOS 18, `ControlWidget`): „Autark öffnen“, „Screenshot senden“ (öffnet die App und gibt den neuesten Screenshot als Aufgabe) und „Diktat“.
- **Sperrbildschirm-Widgets**: rund öffnet es die App, breit hat es die Knöpfe „Shot“ und „Diktat“.
- **Share-Extension** `AutarkShare` für Bilder, Text und Links: Chat wählen, eine Zeile dazu, „Send“. Sie legt den Beitrag in die App Group `group.com.teydralab.autark` (`ShareInbox`), und die App sendet ihn, sobald ihr Link steht.
- **Diktat (nur außerhalb des Store-Builds)**: Die App nimmt als 16-kHz-WAV auf und legt es unter einer festen `clientId` in die `ShareInbox`. Der gekoppelte Rechner transkribiert es entsprechend seiner Einstellung; ohne Transkript kann die Aufnahme als Aufgabenanhang mitgehen. Ein Wiederholen nach verlorener Antwort ergibt keine zweite Aufgabe. Eine nicht gesendete Aufnahme bleibt auf dem Handy (`KeptDictations`) und wird beim nächsten Öffnen angeboten; sie geht erst mit „Senden“ oder „Discard“.
- **„Hey Autark“ (iOS 18, auch im Store-Build)**: Die Aktion „Talk to Autark“ (`TalkIntent`) nimmt auf, ohne die App zu öffnen, zeigt dabei eine Live Activity mit „Fertig“ und „Verwerfen“ und endet bei Stille. Lässt iOS keine Live Activity zu (Autark ist geschlossen), steht stattdessen eine Mitteilung da; Töne sagen in jedem Fall Anfang und Ende an. Gibt iOS das Mikrofon nicht frei (auf echten iPhones oft, solange die App noch im Hintergrund liegt, einmal schon 21 Sekunden nach dem Verlassen), gibt es zwei Wege ohne Tippen: Entsperrt holt die Aktion ab iOS 26 Autark ohne Rückfrage nach vorn und nimmt dort auf; gesperrt, auf älterem iOS oder wenn das misslingt, fragt Siri „Was soll Autark tun?“, und Autark bekommt die Antwort als Text (in Siris Sprache, ohne Aufnahme). Leer oder abgebrochen geht nichts hinaus. Meldet Siri einen Fehler, bietet Autark „Zum Sprechen tippen“ an. Bleibt die Frage ohne Fehlermeldung aus, kann man es erneut versuchen. Eine verspätete Antwort auf die erste Frage wird dann verworfen. Der Versuch in der Anleitung geht nie diese Wege. Den Ruf selbst erkennt iOS über **Stimmkurzbefehle** (Einstellungen › Bedienungshilfen), eine App bekommt kein Dauerhören; die Anleitung steht in der App unter Einstellungen › Allgemein › „Hey Autark“ (`TalkGuide`), auch mit dem Umweg über einen eigenen Kurzbefehl, falls iOS die Aktion dort nicht auflistet. Ob der Ruf bei gesperrtem iPhone gehört wird, ist nicht gezeigt. Die Aufnahme oder Siris Text liegt in einem eigenen Ordner (`VoiceInbox`) und geht nur von dort hinaus: entsperrt sofort, bei einer von iOS gemeldeten Sperre (nicht ohne Code oder unmittelbar nach dem Sperren) beim nächsten Öffnen von Autark, außer der Schalter „Auch gesperrt senden“ ist ein (am Anfang aus, `sendsWhileLockedDefault`). Ohne Zustimmung zum aktuellen KI-Datentext (`AiConsent`, Fassung 2) wird nichts aufgenommen.
- **iPhone-Store-Build (`APP_STORE`)**: Außer „Hey Autark“ keine Sprache: Kein Autark-Diktat (auch nicht über Kurzbefehl, Steuerelement, Eingabefeld oder Feedback) und keine Autark-Sprachgespräche. Die Webansicht erteilt keine Mikrofonfreigabe. Die App reicht weder Transkriptionsaufrufe der Seite noch Audio-Uploads des iPhones weiter. Bereits wartende Audio-Posts werden nicht übertragen und blockieren neue Text- oder Foto-Posts nicht. Texteingabe, schriftliches Feedback, QR-Scanner und Fotos bleiben. Desktop, Android, die separate Web-App und die Systemtastatur bleiben davon unberührt.
- **Links**: `autark://open`, `autark://chat/<id>`, `autark://dictate`, `autark://shot` (fragt vor dem Senden nach: jede App und jede Webseite kann den Link öffnen), `autark://talk` (wirkt nur kurz nach dem eigenen Angebot „Zum Sprechen tippen“).

**Ziele.** `AutarkWidgets` (Widget-Erweiterung, **iOS 18**: eine WidgetBundle mit `#available` stürzt unter iOS 17 ab, Apple-Forum 759670/762688) und `AutarkShare` (Share-Extension, iOS 17) liegen in `Autark.app/PlugIns`. Unter iOS 17 läuft die App ohne Live Activity, Widgets und Steuerelemente.

**Belege (21.11.2026).**
- Linux-Container (`ios-linux.yml`, Swift 6.4.3): **150 Tests, 1 übersprungen, 0 Fehler**, dreimal hintereinander (Lauf 44941600401). Neu sind 18 Tests in `LiveTests`: Vertrags-JSON, Grenzen, Android-Regeln, Responder (Frage, eigene Knöpfe, `none` nach 60 s, Pause/Weiter/Stopp, `done`, früher Tipp), `UseLink` gegen einen falschen PC (damals noch über den eigenen `/ws`-Socket; seit 02.12.2026 auf dem Link), `phone.liveToken`, Chatliste, Upload in Stücken, Nachricht, Share-Ablage.
- macOS-Lauf (Xcode 26.3, iPhone 17 Pro, iOS 26.2, ohne Signatur): alle Ziele gebaut (App, `AutarkWidgets.appex` mit `com.apple.widgetkit-extension` und MinimumOSVersion 18.0, `AutarkShare.appex` mit `com.apple.share-services`). Im Simulator liefen **38 Tests, 0 Fehler**: `LiveRenderTests`, `LiveTests`, `AppModelTests`, `PageBridgeTests`, `NotifierTests`; die Kern-Tests laufen vollständig unter Linux. `LiveRenderTests` rendert die Ansichten mit `ImageRenderer` zu PNG (`w2-*-rendered.png`). Das sind die eigenen Ansichten der App, **kein Bild des Systems**.
- **Echte Simulator-Bilder** (Läufe 44941600453 und 44942711486, `xcrun simctl io … screenshot`): die Live Activity auf dem gesperrten Bildschirm als Frage mit ✓/✕, mit eigenen Knöpfen (Mo 9:00 / Di 14:30 / Später / ✕) und arbeitend mit Pause/Stop, darunter beim ersten Mal die Systemfrage „Allow Live Activities from Autark?“; die kompakte Dynamic Island über den Einstellungen (grün „arbeitet“, blau „fragt“). Nicht im Simulator belegt: die erweiterte Island (braucht ein langes Drücken) und die minimale (zwei Aktivitäten zeigten nur eine) – beide nur gerendert. Bilder: Artefakt `ios-screenshots`, `workspace/apple-plattformen/screens/welle2`.

**Nur am Gerät oder mit Konto zu belegen.**
- Knöpfe der Live Activity auf dem Sperrbildschirm und in der Island: Läuft `perform` in der App, auch wenn die App beendet war?
- Antwort an einen echten PC.
- Live-Activity-Push (Teil D2): Start per Push, Token, Updates, Ende.
- Steuerelemente in der Steuerzentrale: Öffnen sie die App wirklich (`openAppWhenRun` in der Erweiterung)?
- Sperrbildschirm-Widgets mit Knöpfen.
- Action-Taste und Zurücktippen mit dem Kurzbefehl.
- Intent im Hintergrund: Reichen 30 s, um die Verbindung aufzubauen und zu senden?
- Fotomediathek-Freigabe für „neuester Screenshot“.
- Share-Extension mit echter App Group (nur signiert).
- Diktat mit echtem Mikrofon und `voice.transcribe`.
- Diktat vom Sperrbildschirm (`AudioRecordingIntent`) ist **nicht gebaut**, siehe `PLAN.md` › Teil S.
- Ein fertiger iCloud-Link für den Kurzbefehl entsteht erst auf einem Gerät (`KURZBEFEHL-ANLEITUNG.md`).

## Etwas in einem Schritt öffnen: `phone.shortcuts` und `phone.open` (14.1.7, 24.12.2026)

`Core/QuickOpen.swift` ist die Liste und sagt, was eine Anfrage meint; `App/QuickOpener.swift` öffnet es mit Apples öffentlichen Aufrufen.
Alles hier läuft in der App selbst, ohne Kabel und ohne Runner.

- **Apps:** iOS nennt einer App nicht, was installiert ist. Deshalb steht hier eine feste Liste bekannter Apps. Jede öffnet über ihren
  Universal Link mit `universalLinksOnly` (die App oder nichts, nie der Browser), sonst über das Schema, das ihr Anbieter dokumentiert. Ein
  neuer Eintrag braucht einen Link, der in `https://app-site-association.cdn-apple.com/a/v1/<domain>` für genau diese App steht, oder die Doku
  des Anbieters. `canOpenURL` und `LSApplicationQueriesSchemes` braucht es nicht: ein Versuch sagt, ob etwas aufging.
- **Einstellungen:** nur Seiten, für die Apple einen öffentlichen Aufruf hat (`UIApplication.open…SettingsURLString`, `ASSettingsHelper`,
  `AccessibilitySettings.openSettings`), je nach iOS-Version. `App-Prefs:` und `prefs:` sind privat, führen zur Ablehnung (Richtlinie 2.5.1) und
  gehen unter iOS 26 nicht mehr zuverlässig.
- **Grenze:** iOS öffnet für eine App nur etwas, solange sie vorn ist. Danach ist Autark im Hintergrund (`away` in der Antwort), und das nächste
  Öffnen geht erst, wenn die Person zurück ist. Dort hält iOS die App nach etwa einer halben Minute an, und ohne Push könnte dann niemand die Live
  Activity beenden. Darum hält `BehindWatch` diese Zeit offen, solange dort „arbeitet“ steht: Kommt das `done` des PCs nicht rechtzeitig, endet
  sie kurz vorher, und ein nächster Schritt zeigt sie wieder, sobald Autark vorn ist. Pause und Frage bleiben stehen, damit die Person sie dort
  beantworten kann. Kommt Autark dort gar nicht mehr zum Zug (die Person hat es geschlossen, oder iOS gab ihm keine Zeit), markiert iOS „arbeitet“
  zwei Minuten nach dem letzten Schritt selbst als alt (`staleDate`): Dort steht dann „No news from the PC – open Autark“ ohne Knöpfe, und die Live
  Activity geht, sobald Autark wieder vorn ist (`LiveState.seen`, `LiveController.dropSilent`).
- **Schema:** hier fragt iOS die Person beim ersten Mal, ob Autark die App öffnen darf. Ihr Abbrechen und eine fehlende App sehen für Autark gleich
  aus, deshalb nennt die Antwort beides. Geht Autark nach hinten, ohne dass iOS das Öffnen bestätigt, steht `unsure` neben `away`.
- **Rest:** Alles andere (jede App, jede Seite, Lesen und Tippen) ist Sache des Runners unten.
- **Prüfen ohne PC:** `-AutarkQuickOpen <id>` (nur Debug) schickt denselben Schritt durch denselben Weg; `E2E/QuickOpenUITests.swift` sieht nach,
  was dann vorn ist, und `Tools/quick-open-sim.sh` ohne XCTest, dass die Live Activity rechtzeitig geht: Im Lauf vom 24.12.2026 meldete die App,
  die der UI-Test gestartet hatte, auf beiden iOS-Versionen keine Grenze für ihre Zeit im Hintergrund (`.github/workflows/ios-quick-open.yml`).

## iPhone use: der Autark-Runner (Punkt 17, 21.11.2026)

Damit der PC ein iPhone sieht und bedient (Bildschirmfoto, Elementbaum, Tippen, Wischen mit Fingerkurve, Text, Tasten, Öffnen), gibt es ein eigenes
XCUITest-Ziel: **`AutarkRunnerUITests`** im eigenen Schema **`AutarkRunner`**, ohne Ziel-App (es bedient, was vorn ist). Der PC startet es über go-ios
(`ios runtest`), gibt ein frisches Lauf-Token und einen Port mit, und spricht dann das eigene Protokoll **`workspace/apple-plattformen/PROTOKOLL-RUNNER.md` v1**
(Vorspann `ATKRUN1\n`, Rahmen `u32be jsonLen | u32be binLen | JSON | Binäranhang`, beidseitiger HMAC-Nachweis). Entwurf und Begründungen:
`workspace/apple-plattformen/RUNNER-DESIGN.md`. Kein Code, keine Namen, Pfade oder Begriffe aus Appiums WebDriverAgent (Entscheidung des Inhabers, 21.11.2026).

**Seit 31.12.2026 bedient ihn auch die Autark-App auf demselben iPhone**, ohne PC am Kabel: Der PC schickt der App dieselben Schritte wie einem Android-Handy
(`phoneUse.request`), die App führt sie über `127.0.0.1` mit dem Runner aus. Alle Schritte stehen in [`Runner/COMMANDS.md`](Runner/COMMANDS.md).

- `Autark/Core/Hand/`: `RunnerClient` (die App-Seite von ATKRUN1), `HandTree` (Baum → Zeilen in Pixeln), `RunnerHand` (die Schritte), `MoonShot` + `MoonOnHand` (Moonwalk: prüft direkt vor der Berührung, ob dort noch steht, was gelesen wurde), `HandDesk` (Einrichten mit `runner`, Reihenfolge, `ready`).
- `Autark/App/HandCenter.swift` hält Port und Token im Schlüsselbund und startet den Runner über `autark-control://start`, solange Autark vorn ist. Von Hand gestartet nimmt der Runner das zuletzt mitgegebene Paar.
- `Autark/App/HandStay.swift`: iOS hält Autark etwa 30 s nach dem Wechsel in eine andere App an, dann erreicht kein Schritt mehr den Runner. Während eines Laufs spielt die App deshalb unhörbaren Ton (Hintergrundmodus `audio`). Der Store-Build (`APP_STORE`, auch TestFlight) enthält von der iPhone-Steuerung nichts: `project.yml` lässt `Core/Runner` und `Core/Hand` weg, `Tools/verify-archive.sh` prüft das fertige Archiv. Apple lehnt auch Ton allein zum Wachbleiben ab (Richtlinie 2.5.4).

| Ort | Inhalt |
|---|---|
| `Autark/Core/Runner/` | plattformneutraler Kern, auch im Framework `AutarkCore` (nicht im Store-Build) und unter Linux getestet: `RunnerWire` (Vorspann, Rahmen, Grenzen, Nachweis, Umgebung, Zeitgrenzen), `RunnerRequest` (jede Operation mit ihren Feldprüfungen, Fehlerliste, Antwortformen, `RunnerScreen`), `RunnerTree` (Element → flache Knotenliste, Abschneiden, Passwortfelder ohne Wert, zweite Wurzel für Systemdialoge, Elementarten-Tabelle; `RunnerFront`: welche App vorn ist), `RunnerLock` (gesperrt ja/nein/unbekannt aus den Signalen, welche Operationen die Sperre ablehnt, Code-Eingabe im SpringBoard-Baum sprachunabhängig erkennen), `RunnerSwipe` (gerade Linie als Rückfall, Bildschirmprüfung, Referenzkurve „glide“ wie `pointer-motion.ts`), `RunnerSession`/`RunnerHub` (Zustandsautomat je Verbindung: Anmeldung, `busy`, `not_ready`, 5 s Anmeldefrist, 60 s Stille; über alle Verbindungen: eine angemeldete, höchstens zwei unangemeldete, 5 falsche Nachweise, Leerlauf-Ende) |
| `Runner/AutarkRunnerUITests.swift` | der eine Test `testServe()`: liest `AUTARK_RUNNER_TOKEN`, `AUTARK_RUNNER_PORT`, `AUTARK_RUNNER_IDLE_S` (`AUTARK_RUNNER_DIAG=1` nur fürs CI-Protokoll), hält die Hauptschleife; `record(_:)` macht XCTest-Befunde während einer Operation zu deren Fehlercode |
| `Runner/RunnerServer.swift` | `NWListener` nur auf `127.0.0.1` (und `::1`, wenn möglich), nur auf dem gegebenen Port, reicht Operationen mit ihrer Zeitgrenze an den Haupt-Thread, beendet sich bei `end`, Leerlauf, 5 falschen Nachweisen; hängt der Haupt-Thread 60 s, `exit(1)` |
| `Runner/RunnerOps.swift` | die Operationen gegen XCUIAutomation (öffentliche API); vor jeder Eingabe die Sperrprüfung (`locked`) |
| `Runner/RunnerInput.swift`, `RunnerSnapshot.swift` | die Eingaben (Tippen, Wischen, Text, Tasten, Öffnen) und der Bildschirmbaum aus XCTests Schnappschuss |
| `Runner/Private/RunnerPrivate.{h,m}` | `@try/@catch` um XCTest-Aufrufe; Zeigerpfad der XCTest-Laufzeit (`XCPointerEventPath`, `XCSynthesizedEventRecord`) nur per `NSClassFromString`/`instancesRespondToSelector:`, kein Link gegen private Symbole – fehlt etwas, wischt der Runner gerade (`"mode":"line"`); Sperrsignale: Darwin-Benachrichtigung `com.apple.springboard.lockstate` (öffentliche notify-API) und ein `XCUIDevice`-Getter nur, wenn er per Name und Signatur gefunden wird |
| `Tools/runner-name.sh` | setzt nach jedem Bau `CFBundleDisplayName` = „Autark Control“ in der Hülle (Xcode baut sie aus seiner XCTRunner-Vorlage, keine Build-Einstellung erreicht sie) |
| `Tools/runner-probe.py` | Referenz-Client (Teil F), nur Python-Standardbibliothek, mit `--selftest` |
| `Tools/runner_simulator.py` | der Teil des CI-Beweises, der den Simulator von außen braucht (Sperre, Tasten, Home-Bildschirm); gehört zu `runner-proof.py` |
| `Tools/runner-proof.py` | der CI-Beweis: fährt den echten Runner im Simulator durch jede Operation und jeden Fehlercode, den der Simulator zeigen kann; App vorn nach `open`/Home/Link; Name auf dem Home-Bildschirm; mit `--sim-udid` die Sperr-Runde (sperren per Cmd-L, Abgleich mit `notifyutil` im Simulator, `locked`-Ablehnungen, Home auf dem Sperrbildschirm, Entsperren, Mitteilungszentrale ist keine Sperre) |
| `.github/workflows/runner.yml` | macOS-Lauf, **nur** per `workflow_dispatch` oder mit dem Wort `runner` in eckigen Klammern im Commit-Text (zehnfach gezählte Minuten) |

**Start am iPhone** (PC-Teil, `RUNNER-DESIGN.md` 4.2): `ios runtest --bundle-id=com.teydralab.autark.runner.xctrunner --test-runner-bundle-id=com.teydralab.autark.runner.xctrunner --xctest-config=AutarkRunnerUITests.xctest --test-to-run=AutarkRunnerUITests/testServe --env=AUTARK_RUNNER_TOKEN=<64 Hex> --env=AUTARK_RUNNER_PORT=<49152–65535> --udid=<udid>`, dazu `ios forward <lokal> <Port>`; nie `-v`, `-t` oder `--log-output`.
**Im Simulator / CI:** `xcodebuild build-for-testing -scheme AutarkRunner …`, dann `TEST_RUNNER_AUTARK_RUNNER_TOKEN=… TEST_RUNNER_AUTARK_RUNNER_PORT=… xcodebuild test-without-building -only-testing:AutarkRunnerUITests/AutarkRunnerUITests/testServe …` im Hintergrund und `python3 Tools/runner-proof.py --port … --token … --out …`.

**Was der Simulator belegt** (macOS-Lauf 44951831619, Commit `99927f0`, iPhone 16 Pro mit iOS 18.6, Xcode 16.4 für den Simulator, 26.3 fürs Gerätebündel, 9 Min 22 s; 38 von 40 Pflichtprüfungen, Bilder selbst angesehen):

- Das Ziel baut ohne Ziel-App (Hülle `com.teydralab.autark.runner.xctrunner`, Test-Bündel `com.teydralab.autark.runner`), startet mit `TEST_RUNNER_AUTARK_RUNNER_*` und lauscht nur auf `127.0.0.1`/`::1` des gegebenen Ports.
- Anmeldung: Vorspann, `hello`/`auth` mit beidseitigem HMAC; ein HTTP-Client wird ohne ein Byte geschlossen, Operationen vor `auth` → `unauthorized`, falscher Nachweis → `auth_failed`, `v: 0` → `unsupported_version [1]`, ein Client mit anderem Token lehnt den Nachweis des Runners ab.
- `state` (47 ms), `screenshot` PNG 1206×2622 px für 402×874 pt (genau 3,000 px/pt auf beiden Achsen, 2,7 MB roh, 172 ms) und JPEG mit `maxEdge` 800, `open` mit Bundle-ID (Einstellungen, 5,7 s beim ersten Start), `tree` (155 Knoten, 0,8 s), `tap` auf „General“ (die Seite öffnet sich), `swipe` mit 12 Punkten **über den Zeigerpfad** (`"mode":"path"`, die Seite scrollt bis zu ihrem Ende), Zurück-Knopf aus dem Baum, `text` „Grüße“ und „ 👋“ ins Suchfeld der Einstellungen (Baum liest „Grüße 👋“ zurück), `\u0008` löscht, `button home`, `open` mit `https://example.com` (Safari zeigt die Seite), `busy`, `out_of_bounds`, `bad_request` (`tel:`), `unsupported` (Lautstärke im Simulator), `unknown_op`, `app_not_found` (`tree` einer fremden Bundle-ID), `truncated`, `ping`, eine neuere angemeldete Verbindung schließt die ältere, `end` beendet den Test (xcodebuild Rückgabe 0) und schließt den Port, **Leerlauf-Ende** nach 30 s ohne Verbindung (Test endet mit 0).
- Die Zeigerpfad-Klassen der XCTest-Laufzeit samt Methoden (`initForTouchAtPoint:offset:`, `moveToPoint:atOffset:`, `liftUpAtOffset:`, `initWithName:interfaceOrientation:`, `addPointerEventPath:`, `synthesizeWithError:`) stehen im Protokoll des ersten Laufs (44950636780).

**Was der Simulator widerlegt hat und wie es jetzt gebaut ist:**

- `NWListener` mit `requiredInterfaceType = .loopback` und `acceptLocalOnly` setzte im Simulator **jede** Verbindung zurück (Lauf 44950636780). Der Runner lauscht deshalb mit einem BSD-Socket, gebunden an `127.0.0.1` (und `::1`); von außen ist er damit schon durch die Adresse unerreichbar.
- `UIScreen` meldet im Runner-Prozess 320×480 (seine Hülle hat keinen Startbildschirm, iOS fährt sie im Kompatibilitätsmodus). Die Maße kommen deshalb aus dem Rahmen von SpringBoard und den Pixeln des Bildschirmfotos.
- **App im Vordergrund:** `XCUIApplication.state` ist dafür nicht verlässlich – nach der Home-Taste meldete Einstellungen weiter „vorn“, Safari (über einen Link geöffnet, sichtbar) nie. Seit Commit `e47dddb` traut `RunnerFront` zuerst den eigenen Aktionen (`open` → diese App, Home → SpringBoard, Link → unbekannt) und fragt `state` nur noch Apps, die nicht durch eine eigene Aktion nach hinten gingen (Linux-Tests, **nicht mehr im Simulator gelaufen**). Was weiter niemand sieht: ein Tipp, der die App wechselt (Link in einer App, Symbol auf dem Home-Bildschirm) – dann bleibt `front` die App davor, bis der PC eine App öffnet. Eine verlässliche Abfrage gibt es nur über eine nicht dokumentierte Stelle (Entscheidung wie beim Zeigerpfad, `RUNNER-DESIGN.md` Abschnitt 8).
- `button action` dauerte im Simulator 5,8 s (über der Grenze von 5 s); die Fähigkeit `button.action` gibt es deshalb nur noch auf dem Gerät. `focused` kommt aus `hasKeyboardFocus`; `hasFocus` ist auf Webseiten für jedes Element wahr (Lauf 52976757215) und gilt nur, wo iOS das erste nicht beantwortet. Für „Tastatur offen“ ist `state.keyboard` verlässlich.

**Name, Sperre, App vorn (Konrad #53, 21.11.2026; Branch `ci/runner-2-20261121`, Commit `f045a89`) – gebaut, Kern unter Linux getestet, macOS-Lauf steht noch aus** (GitHub startete am 21.11. 23:12 keine Jobs mehr: Zahlung/Ausgabenlimit des Kontos; der Linux-Lauf 44955528913 lief deshalb nicht, auch die neuen Linux-Tests sind noch nicht gelaufen):

- **Name:** Die Hülle heißt auf dem Home-Bildschirm „Autark Control“ (`CFBundleDisplayName`, App-Sprache Englisch); Bundle-IDs bleiben (`com.teydralab.autark.runner.xctrunner`, `com.teydralab.autark.runner`). Xcode kopiert die Hülle aus seiner Vorlage `XCTRunner.app` und ersetzt nur Bundle-ID und `CFBundleName` (Bauprotokoll, `CopyPlistFile`); deshalb setzt `Tools/runner-name.sh` den Namen nach dem Bauen – im CI für den Simulator und fürs Gerätebündel. Wer den Runner anders baut oder signiert, muss das Skript vor dem Signieren laufen lassen. Apples Signatur der Hülle passte schon vorher nicht mehr zum Info.plist (Xcode schreibt die Bundle-ID hinein); der PC signiert ohnehin neu.
- **Sperre:** `state.locked` ist `true`/`false`, sobald eine Quelle lesbar ist (dann steht `lock_state` in `caps`): zuerst der Zustand der Darwin-Benachrichtigung `com.apple.springboard.lockstate` (öffentliche notify-API aus `notify.h`, keine Sonderrechte), dazu ein `XCUIDevice`-Getter (`isScreenLocked`, `screenLocked` oder `isLocked`), aber nur, wenn die XCTest-Laufzeit ihn mit BOOL-Rückgabe hat. Zusätzlich sucht der Runner vor jedem `tap`, `swipe` und `text` im SpringBoard-Baum eine **Code-Eingabe** – ein sichtbares Passwortfeld oder eine Zahlentastatur mit allen zehn Ziffern (Element-Typ und Ziffer, keine Sprache) – und zählt sie immer als gesperrt; ohne lesbare Quelle ist `locked` dann `true`, sonst `null`. Gesperrt: `front` ist `com.apple.springboard`, `tree` ohne `bundle` zeigt SpringBoard (den Sperrbildschirm), jede Eingabe außer `button home`/`volume_*` antwortet `locked` und wird **nicht** ausgeführt; `state`, `screenshot`, `tree` gehen weiter. Der Runner tippt nie, um die Sperre zu prüfen.
- **App vorn:** `runner-proof.py` prüft jetzt `state` nach `open` (Einstellungen), nach Home (SpringBoard), nach einem Link (unbekannt oder Safari, nie die App dahinter), nach erneutem `open` und erneutem Home.
- Was der eine macOS-Lauf belegen soll: Sperre (Cmd-L) → `locked: true`, deckungsgleich mit `notifyutil -g com.apple.springboard.lockstate` im Simulator; `tap`/`text`/`swipe`/`open` → `locked`; Home auf dem Sperrbildschirm geht; entsperrt → `false`; heruntergezogene Mitteilungszentrale → dasselbe, was iOS in dem Moment meldet (der Simulator meldete im Lauf 52966910827 selbst `1`; was ein echtes entsperrtes iPhone dort meldet, zeigt nur das iPhone); Icon „Autark Control“ im SpringBoard-Baum und auf einem Bild; `CFBundleDisplayName` im Gerätebündel. Die Diagnose (`AUTARK_RUNNER_DIAG=1`) schreibt dazu alle Methoden von `XCUIDevice` und alle sperrbezogenen Selektoren der XC-Klassen ins Protokoll und die Dauer der Code-Eingabe-Prüfung.

**Gerätebündel** (Artefakt `Autark-Runner-unsigned`, 5,6 MB, nach dem Herunterladen gelöscht; Kopie unter `workspace/apple-plattformen/runner-proof-20261121/run2/`): `Payload/AutarkRunnerUITests-Runner.app`, arm64, SDK iphoneos 26.2, Hülle mit Apples XCTRunner-Signatur (muss neu signiert werden), `PlugIns/AutarkRunnerUITests.xctest` (iOS 17.0), **mit** `Frameworks/` (XCTest, XCUIAutomation, Testing, … – Xcode 26 legt sie bei; beim Signieren mit signieren oder entfernen, am Gerät prüfen), ohne `.dSYM`.

**Nur am Gerät belegbar** (bezahltes Konto, signierter Runner): `ios runtest` mit `--env` unter Windows über den Userspace-Tunnel; ob der Loopback-Port über `ios forward` (usbmux) erreichbar ist (IPv4 oder IPv6); Signieren und Installieren; Vertrauen ins Entwicklerprofil, Code beim ersten UI-Test, Entwicklermodus; Lebensdauer des Testprozesses, Anruf; **Sperre am Gerät**: ob der Runner-Prozess im Sandkasten des iPhones `com.apple.springboard.lockstate` lesen darf und ob der Wert mit Code und Face ID der Sperre folgt (liest er immer 0, meldet der Runner fälschlich `false` – dann bleibt nur die Code-Eingabe-Erkennung, und der PC muss selbst prüfen), ob die Code-Eingabe im SpringBoard-Baum als Zahlentastatur oder Passwortfeld erscheint, was Home auf dem Sperrbildschirm mit Code bewirkt (erwartet: Code-Eingabe bzw. Face ID, nie entsperrt), wie lange die Code-Eingabe-Prüfung vor jedem Tippen dauert; Lautstärke-, Aktions- und Kamerataste; Zeigerpfad mit der XCTest-Laufzeit des iPhones; Text in echten Apps; Querformat; Apple-Gerätetreiber und Firewall am PC.

## WebRTC – nur direkte Datenkanäle (Umstellung, noch kein Freigabenachweis)

Nur das App-Ziel bindet [WebRTC 159.0.0](https://github.com/stasel/WebRTC/blob/159.0.0/Package.swift) per SwiftPM ein.
XcodeGen löst die festgelegte Version beim ersten Xcode-Lauf auf. Vor Auslieferung XCFramework inkl. Signatur,
Lizenzhinweisen, Datenschutzangaben und Einbettung im signierten Archiv prüfen. Keine Kamera, kein Mikrofon für diesen Kanal.
RTCLink nutzt nur STUN und eine vollständige Beschreibung pro Seite. DirectSDP lässt nur direkte UDP-Kandidaten zu.
Für jede versiegelte Anfrage (auch Wecken) gibt es einen eigenen geordneten Kanal; weitere Schritte suchen dasselbe Gerät erneut.
Bestehende Pins, lokale Adressen und QR-Prüfungen bleiben. Alte Server ohne directOnly liefern keine Internetverbindung.

Unter Linux läuft der Datenkanal des Swift-Kerns im Harness (unten: „Gegen den echten Desktop“); die native Implementierung prüft nur der Simulator-Lauf.
Vor Umstellung Swift-Tests inkl. DirectIntroTests und CompanyNumberTests, Xcode-App und echtes iPhone gegen aktualisierten PC prüfen: Ziffern/QR, erneutes Verbinden,
große Dateien, WLAN ↔ Mobilfunk, Schlafen/Aufwachen, blockiertes UDP ohne erreichbare Adresse und Weiterbetrieb ohne Treffpunkt.

## iPhone-Regeln – wie die App sie einhält

- **App Transport Security:** die `WKWebView` lädt die eigene Seite von `http://127.0.0.1:<Port>` (der lokale Eingang), der Direktweg wählt `ws://` zu lokalen
  Adressen – dafür steht in `project.yml` nur `NSAllowsLocalNetworking: true`, nichts Breiteres (kein `NSAllowsArbitraryLoads`); die Verschlüsselung trägt der
  Link selbst (gepinnter Handshake, AES-GCM). Der Treffpunkt ist `wss://` mit den normalen Zertifikatsprüfungen. Ob ATS `ws://` zu einer LAN-/Tailnet-IP
  ohne weitere Ausnahme zulässt, ist **am Gerät zu bestätigen** (scheitert es, springt der Tunnel ein).
- **Local Network:** `NSLocalNetworkUsageDescription` (Text in `project.yml`); kein Bonjour, also kein `NSBonjourServices`. Verweigert die Person den Zugriff
  oder hat sie noch nicht geantwortet, scheitert der Direktversuch binnen 1,5 s und der Tunnel dient (`Route.open`; was die Person dann sieht, steht oben beim Direktweg unter Berechtigung).
- **Hintergrund:** iOS beendet die Sockets im Hintergrund. Die App versucht nichts, um wach zu bleiben (keine Keep-alive-Tricks; `UIBackgroundModes` nennt nur `voip` für den Push eines Anrufs):
  bei `scenePhase == .active` und bei jedem Netzwechsel (`NWPathMonitor`) prüft `check()` die Leitungen und verbindet sofort neu; eine Kopplung
  im Warten meldet sich neu an (`Pairing.resumed()`). Push für gewöhnliche Mitteilungen bleibt **nur vorbereitet** (`AutarkPushEnabled: false`, siehe „Benachrichtigungen“).
- **Keychain:** die Firmenliste mit Geräteschlüssel, Firmenzertifikat und dem privaten Firmenschlüssel liegt im Keychain mit
  `kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly` (`KeychainStore`; kein iCloud-Abgleich, kein Backup auf ein anderes Gerät). Kein Token mehr.
- **Kamera und Mikrofon:** `NSCameraUsageDescription` (QR-Code einer Company ID / My ID, Fotos und Videoanrufe), `NSMicrophoneUsageDescription`
  (Sprachnachrichten, Anrufe, Diktat), `NSPhotoLibraryUsageDescription` (neuester Screenshot); `WKUIDelegate` gibt Kamera/Mikrofon nur der eigenen Seite.
- **Kein `postWebMessage` in WebKit:** der Port entsteht im Benutzerskript (`MessageChannel`, siehe „Seite ↔ App“) und bleibt die einzige Brücke.
- **Kein ausführbarer Code aus dem Netz im App-Store-Build:** `APP_STORE` (Release) schaltet das Nachladen der Oberfläche ab (Richtlinie 2.5.2); geprüft
  unter Linux (`-DAPP_STORE`) und im Archiv (`Tools/verify-archive.sh`).

## Bauen und testen

**CI (maßgeblich für die App-Schicht):** `.github/workflows/ios.yml` (macOS-15-Runner, Xcode 26.3) auf Branch `ci/ios-*` – **ein Push startet den Lauf nur, wenn sein letzter Commit-Text `[macos]` enthält** (private macOS-Minuten zählen zehnfach) –, `workflow_dispatch` geht auch:
`xcodegen generate` → `xcodebuild build` (Simulator, `CODE_SIGNING_ALLOWED=NO`) → `xcodebuild test` → App starten und Bildschirmfotos → Artefakte `ios-screenshots`, `ios-test-logs`. Im Simulator laufen die App-Tests (`AppModelTests`, `PageBridgeTests`, `NotifierTests`, `LiveRenderTests`) und `LiveTests`; den ganzen Kern prüft der Linux-Container (`ios-linux.yml`).

**Lokal ohne Mac (Kern, Linux/WSL):** Swift-Toolchain 6.4.3, dann in `apps/ios`: `swift build` und `swift test` (`Package.swift` zieht `swift-crypto` nur unter Linux), dazu beides mit `-Xswiftc -DAPP_STORE`; `Tools/check-linux.sh build|test` kopiert `apps/ios` nach `~/ios` und tut genau das.
Stand 02.12.2026 (WSL, Ubuntu 24.04, Swift 6.4.3): `swift build` ohne Fehler (nur die bekannten Sendable-Warnungen von `URLSessionSocket`), **`swift test`: 250 Tests, 1 übersprungen (der Lauf gegen den echten Desktop ohne seine Umgebung), 0 Fehler**; mit `-DAPP_STORE`: **249 Tests, 1 übersprungen, 0 Fehler** (ohne den Schlüsseltest, den das Flag entfernt). Neu oder neu geschrieben: `CompanyVectorTests` (Codes, Zertifikat, Zusage, Rahmen gegen die Desktop-Vektoren), `PageLinkTests`, `ConnectionTests` (Protokoll 2, Kopplung per Code, verlorener Socket beim Warten, Rückfall auf ein ungepinntes Gerät, Gerät unter Protokoll 3, Nachholen des Zertifikats), `EntranceTests`, `LiveTests` (UseLink auf dem Link), `DirectTests`, `DownloadChunksTests`, `PcLinks` mit kurzlebigen Kanälen.

**Auf einem Mac:** `brew install xcodegen && cd apps/ios && Tools/build-ui.sh && xcodegen generate && open Autark.xcodeproj`.

**Testvektoren neu erzeugen** (nach Änderungen am Desktop-Protokoll): aus `apps/desktop` `node test/link-vectors/make.ts` (schreibt `link-v1.json` und `apps/ios/Tests/CoreTests/DesktopVectors.swift`), `node test/link-vectors/company.ts`, `node test/link-vectors/frames.ts`, `node test/link-vectors/proof.ts`, `node test/link-vectors/person.ts`, `node test/link-vectors/find.ts`, `node test/link-vectors/row.ts` und `node test/link-vectors/pairing.ts`, dann `node apps/ios/Tools/embed-vectors.mjs` (bettet `company-v1.json` und `frames-v1.json` in `Tests/CoreTests/CompanyVectors.swift`, `proof-v1.json` in `Tests/CoreTests/ProofVectors.swift`, `person-v1.json` in `Tests/CoreTests/PersonVectors.swift`, `find-v1.json`, `row-v1.json` und `proof-v2.json` in `FindVectors.swift`, `RowVectors.swift` und `ProofV2Vectors.swift` daneben ein – dieselben Bytes, die Desktop und Android prüfen).

## Gegen den echten Desktop (Linux, `ios-e2e.yml`)

`Tools/e2e-pc.mjs` startet den echten Treffpunkt (`services/remote-relay`) und eine echte Headless-Runtime aus `apps/desktop` mit der Fake-Engine; der Job
`pc` koppelt damit den Swift-Kern (`RealPcInteropTests`), bevor der teure Simulator-Lauf beginnt. Der Treffpunkt stellt beide nur vor, die Bytes gehen über
einen WebRTC-Datenkanal. Den bringt nur die App mit (`RTCLink.swift`): unter Linux läuft er im Harness (`BridgeLink.swift`, nur Tests), Vorstellung, Rahmen
und Handshake bleiben die des Kerns. Der WebSocket ist dort `RawWebSocket.swift` (URLSession hat unter Linux keinen).

## Was die Tests belegen – und was nicht

Belegt (Linux):

- **Byte-Gleichheit mit dem Desktop**: Remote ID, Company ID und My ID (mit Prüfziffer), Firmenzertifikat (Text und – unter swift-crypto deterministisch – die
  Signatur), versiegelte Zusage (öffnet nur mit Sitzungsschlüssel und Transkript, versiegelt zu denselben Bytes), Rollen-Texte, `stable()`-JSON, Commitment,
  Transkript, 4-stelliger Code, MACs, Peer-Handshake mit Link-Protokoll 3 (dieselben Sitzungsschlüssel, das Hello Byte für Byte), Kanal-Rahmen und **der eine
  Rahmensatz** (die Rahmen des Handys versiegelt = die Bytes des Desktops, die des PCs öffnen sich zu seinem JSON), Treffpunkt-Versiegelung.
- RFC-Vektoren (8032, 7748, 5869).
- Ein ganzer Weg **im Prozess** gegen Gegenstellen, die aus den Desktop-Quellen nachgebaut sind: Treffpunkt Protokoll 2 (Zertifikat im Hello, Geräte der Firma
  sichtbar, Suche nach Code), PC-Seite der Kopplung v2 und des Rahmensatzes. Darüber: Kopplung per Link, Company ID und My ID, zwei Firmen mit derselben Company ID, Annehmen/Ablehnen/Abbrechen, Warten
  über einen verlorenen Socket, falsches Gerät/Zertifikat/Zusage abgewiesen, Verbinden, Rahmen der Seite und der App, Wiederverbinden nach Treffpunkt- und
  Geräteausfall, Probe bei toter Leitung, Wechsel bei `refused`, Rückfall auf ein ungepinntes Gerät der Firma, Gerät unter Protokoll 3, Nachholen des
  Zertifikats, Direktweg (zuerst, Rückfall, Hochstufen ohne dass die Seite etwas hört, Adressen aus `phoneUse.attach`), der lokale Eingang mit echten
  TCP-Clients.
- **Gegen den echten Desktop** (siehe oben): Kopplung per Code, vorgestellter Datenkanal, `PhoneBridge`, RPC über den Link.

**Nicht geprüft (nur ein Mac, ein echtes Gerät oder der echte Treffpunkt belegen es):**

- **Die App-Schicht ist nicht kompiliert:** `AppModel`, `PageBridge` (Port, `{t:'link'}`, `link.state`, Teilen-Dialog), `Views`, `QuickCenter`, die Tests in
  `Tests/AppTests` – nur gelesen. Der erste Mac-Lauf muss sie bauen (`xcodebuild build`/`test`).
- Kopplung und Betrieb aus der iOS-App gegen einen echten PC und den Produktions-Treffpunkt; `URLSessionWebSocketTask` gegen `wss://telecoding-relay.onrender.com`.
- Der QR-Scanner, die Kameraerlaubnis, Anruf-/Mikrofon-Seiten, Dateiauswahl, der Teilen-Dialog für „Save to phone“.
- Hintergrund und Sperre am Gerät: Neuverbindung nach dem Entsperren, das Warten auf die Annahme über einen gesperrten Bildschirm.
- **Direktweg auf einem echten iPhone:** Freigabe „Lokales Netzwerk“, ATS für `ws://` zu LAN-/Tailnet-Adressen, 1,5 s im echten WLAN, Wechsel WLAN ↔ Mobilnetz.
- **Wecken** eines echten geschlossenen PCs; **Benachrichtigungen** am echten `UNUserNotificationCenter`, APNs.
- Keychain auf einem signierten Build (unsigniert fällt `KeychainStore` nur bei `errSecMissingEntitlement` auf eine Datei im App-Ordner zurück).
- Universal Links (`https://openautark.com/pair/#<Firmenschlüssel>#<Code>` öffnet die App): braucht die signierte App mit „Associated Domains“ und die Datei
  `apple-app-site-association` auf der Website; der Rückfall `autark://pair/#<Firmenschlüssel>#<Code>` steht in `Info.plist`.
- Eine Kopplung ohne Firmenausweis (von vor den Ausweisen) kann keinen Abschied unterschreiben: „Delete from this phone“ fragt dort weiter den
  PC, und endet die App vor dessen Antwort, bleibt die Firma in der Liste, bis man sie noch einmal löscht.

## Auf einem Mac – was zu tun bleibt

1. `brew install xcodegen`, dann in `apps/ios`: `Tools/build-ui.sh` (baut `apps/desktop` und legt die eigene Oberfläche nach `build/ui`), `xcodegen generate`.
2. `xcodebuild -scheme Autark -destination 'platform=iOS Simulator,name=iPhone 16' build test CODE_SIGNING_ALLOWED=NO` – die App-Schicht ist hier zum ersten
   Mal kompiliert; Fehler darin sind Tippfehler einer ungeprüften Schicht, keine Protokollfragen (der Kern ist unter Linux geprüft).
3. Signieren (SIGNING.md: Team, App-IDs, App Group `group.com.teydralab.autark`), auf ein iPhone spielen und prüfen: QR-Code bzw. Code einer Firma eingeben,
   den Code vom iPhone auf einem Gerät der Firma eintippen und dort annehmen, die Seite lädt und zeigt Chats, eine Nachricht geht; Handy sperren und entsperren
   (Neuverbindung), im WLAN „Lokales Netzwerk“ erlauben (Statuszeile „directly“), ablehnen (Tunnel), „Save to phone“, „Delete from this phone“.
4. App-Store-Build (Release, `APP_STORE`): `Tools/archive-release.sh` und `Tools/verify-archive.sh`, dann TestFlight (`.github/workflows/testflight.yml`).

## Nicht portiert

Handy-Bedienung **durch die App** (Androids `UseService`: iOS erlaubt einer App nicht, andere Apps zu bedienen – auf dem iPhone tippt der eigene Runner vom PC
aus; die App beantwortet nur `say`/`done`), Benachrichtigungen vom PC ohne laufende App (APNs und der Server dazu), Diktat vom Sperrbildschirm ohne Entsperren
(`AudioRecordingIntent`), Handy-Stimme (`speak`), Hören des Diktats über den eigenen Plan (`hear`), Bildschirmfoto für Feedback (`shot`), Zwischenablage-Bild
(`clip`), To-do-Blase, Feedback-Tour/-Absturzbericht, Update-Zeile, das Forget-Journal.

## Signieren und TestFlight (vorbereitet, noch nie gelaufen)

Eigener Workflow `.github/workflows/testflight.yml`, startet nur von Hand (`workflow_dispatch`). Er signiert **manuell mit vorhandenem
Material** und ändert bei Apple nichts: Ein Linux-Vorlauf prüft alle neun Secrets offline (Zertifikat mit privatem Schlüssel, Apple-Signatur
und Inhalt der drei App-Store-Profile) und liest App-Eintrag und nächste Build-Nummer; der macOS-Job prüft erneut, legt eine temporäre
Keychain und die Profile an, archiviert, exportiert, räumt beides wieder weg und lädt dann per `altool` hoch (Schlüssel mit Rolle
Developer). Keine Artefakte. Die einmalige Einrichtung durch Menschen (Vereinbarungen, App-IDs und App-Gruppe, App-Eintrag, Zertifikat,
Profile, Schlüssel, Secrets) steht in **[SIGNING.md](SIGNING.md)**, mit Quellen und den Punkten, die erst der erste echte Lauf belegt.
Noch offen für den App Store: Associated Domains (`applinks:openautark.com`), App-Store-Datenschutzangaben (Kamera, Mikrofon).
Das App-Symbol ist das Autark-Zeichen (`apps/website/public/img/brand/autark-app-icon-1024.png`, die Ecken mit der Kachelfarbe gefüllt: App-Store-Symbole haben keinen Alphakanal).
