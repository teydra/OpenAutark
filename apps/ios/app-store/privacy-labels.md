# App-Datenschutz („Privacy Nutrition Label“) der iPhone-App im App Store – Variante A

Stand 04.12.2026, Juri. **Entwurf** auf Konrads Auftrag (#423) auf Basis von `8a095c99` (PR #150), eingeordnet nach Veras Befund
zu `d68252cf` (`EINORDNUNG-PR150-d68252cf.md`). Er gilt für den App-Store-Build (Konfiguration Release, Flag `APP_STORE`), nicht für
Debug-, Simulator- oder Nicht-Store-Builds. **App Store Connect bleibt unverändert**, bis der Datenfluss des Treffpunkt-Servers
belegt ist (unten, „Offen“). Das Manifest `Autark/Resources/PrivacyInfo.xcprivacy` sagt dasselbe wie diese Datei.

Apples Maßstab (developer.apple.com/app-store/app-privacy-details): „Erfasst“ heißt, Daten verlassen das Gerät so, dass **wir oder ein
Drittpartner** (dessen Code in der App steckt oder der in unserem Auftrag arbeitet) **länger darauf zugreifen können, als für die
Bearbeitung der Anfrage in Echtzeit nötig ist**. Der eigene PC der Person ist weder „wir“ noch ein Drittpartner.

## Kurzantwort

**„Do you or your third-party partners collect data from this app?“ → Entwurf: Nein** („Data Not Collected“) – nur, wenn die
Punkte unter „Offen“ tragen; sonst Variante B.

Manifest: `NSPrivacyCollectedDataTypes` leer, `NSPrivacyTracking` false, `NSPrivacyTrackingDomains` leer, Required-Reason-API
`UserDefaults` mit `CA92.1` (unverändert).

## Was der Store-Build sendet und warum es nicht „erfasst“ ist

| Weg | Was dort ankommt | Einordnung | Fundstelle |
|---|---|---|---|
| Eigener PC der Person (direkt oder über den Treffpunkt) | Chats, Fotos, Dokumente, Text, geteilte Inhalte | Ende-zu-Ende verschlüsselt an das eigene Gerät der Person: Handshake mit ephemerem X25519, beide Geräteschlüssel signieren, je Richtung ein AES-256-GCM-Schlüssel; nach dem Handshake keine Klartextframes. Der Treffpunkt leitet beim Umweg laut seinem Code-Kommentar nur diese verschlüsselten Frames weiter → nicht erfasst | `Core/PeerChannel.swift` (Kopf: „ephemeral X25519, both device keys sign the transcript, HKDF into one AES-256-GCM key per direction“; „Never: … a text frame after the handshake“), `services/remote-relay/src/relay.ts` Kopf („opaque binary frames (the devices' own end-to-end-encrypted peer channel)“), `Core/DirectPipe.swift` |
| Treffpunkt-Server `wss://telecoding-relay.onrender.com/autark` | IP-Adresse und Port, öffentlicher Geräteschlüssel, Verbindungszeit; verschlüsselte Bytes beim Umweg | Unser Relay-Code hält das nur im Arbeitsspeicher, solange das Gerät verbunden ist, und schreibt laut Code keine Adressen, Schlüssel oder Inhalte in Logs oder auf Platte. Er gibt die gesehene Adresse an Geräte weiter, die das Gerät gekoppelt haben oder zur selben Firma gehören (Anwesenheit). Der Dienst läuft auf **Render** hinter dessen **Cloudflare**-Netz; beide verarbeiten Verbindungsdaten (IP, Zeit) unter eigenen Bedingungen. Render hält IP-Daten laut seiner Datenschutzerklärung „as long as we need it“, ohne feste Frist, und verarbeitet sie laut DPA (Z. 1.4, 6.2.4) als eigener Verantwortlicher (Vera, 04.12.). **Einordnung offen, siehe „Offen“** | `Core/ConnectionAddress.swift`, `services/remote-relay/src/relay.ts` (Kopf, `entry`/`presence`), `services/remote-relay/src/company.ts` Kopf („every device of a company sees the others online, with the address it is seen on“), openautark.com/privacy#meeting-server |
| Oberflächen-Aktualisierung | – | Im Store-Build aus: `UiUpdate.updatesEnabled = false`, keine Schlüssel, kein Abruf; die Oberfläche kommt nur aus dem App-Bundle | `Core/UiUpdate.swift` (`#if APP_STORE`) |
| Feedback-Formular | – | Im Store-Build nicht vorhanden (Einstellungen, Befehlspalette, `/feedback`, Versand und Warteschlange gesperrt); die CSP des Store-Builds erlaubt nur `connect-src 'self' blob:` | `apps/desktop/src/ui/feedback/*` (`iosStoreTextOnly()`), `Core/UiFiles.swift` Z. 27, `Tests/CoreTests/UiTests.swift` |
| Sprache, Aufnahme, Anrufe | – | Im Store-Build gesperrt, in der Oberfläche und nativ (`StoreVoicePolicy`) | `Core/StoreVoicePolicy.swift` |
| Nutzungssignal | – | Die iPhone-App sendet keines; Aktivität kann nur am verbundenen PC als dessen Nutzung zählen, das sendet der PC | `git grep usage` in `apps/ios`: kein Aufruf |
| Push-Token | – | Aus (`AutarkPushEnabled: false`); wird Push eingeschaltet, ist das Label vorher neu zu prüfen | `project.yml`, `Core/PushRegistration.swift` |
| Drittanbieter-Code | – | Einzige Paketabhängigkeit `apple/swift-crypto`; kein Analyse-, Absturz- oder Werbe-SDK | `Package.swift` |
| Protokolle, Keychain, App-Group | – | Bleiben auf dem Gerät (`os.Logger`, `AfterFirstUnlockThisDeviceOnly`) | `Core/RelayLink.swift`, `Platform/KeychainStore.swift` |

Daten, die Apple selbst über TestFlight, Absturzberichte mit Opt-in der Person oder die Systemeinstellungen erhebt, sind Apples
Erhebung und gehören nicht in dieses Label.

**Tracking: Nein.** Kein IDFA, kein AdSupport/AppTrackingTransparency, keine Tracking-Domains.

## Offen, bevor App Store Connect geändert wird (Vera, Nachtrag 04.12.)

Variante A ist damit **nicht belegt**; diese Datei und das Manifest sind ein Entwurf für den Fall, dass die Punkte unten tragen.

1. Der laufende Relay-Stand ist gegen den geprüften Quellstand zu belegen (Deploy-Commit des Dienstes).
2. Render: Log-Stream-Ziele, Aufbewahrung und Zugriff auf Dienst- und Edge-Protokolle mit IP. Felix' Angabe (04.12., nicht von Vera
   bestätigt): Die Anwendungslogs der letzten zwei Tage zeigen keine Client-IPs, kein Log-Stream-Ziel ist eingerichtet, der Tarif hält
   Dienstlogs 7 Tage und hat keine HTTP-Request-Logs; Render-interne Edge-Protokolle sind über unseren Zugang nicht einsehbar. Das
   Dashboard nennt die Instanz „Free“, nicht „Hobby“. Belegt ist (Vera): Render hält IP-Daten ohne feste Frist und als eigener
   Verantwortlicher. Eine Anfrage an Render ist in Vorbereitung (Vera an Konrad).
3. Cloudflare: Zugriffs- oder Edge-Protokolle, die wir einsehen könnten.
4. Region: Das Einstellungsfeld zeigt „Frankfurt (EU Central)“, der DNS-Name führt auf `gcp-us-west1-1.origin.onrender.com`. Ungeklärt.
5. Archivbericht des freigegebenen Archivs: alle `*.xcprivacy` per `plutil -p`; erwartet genau dieses eine Manifest mit leeren
   `NSPrivacyCollectedDataTypes` (`Tools/verify-archive.sh`).

Ergibt einer dieser Punkte, dass wir oder ein Drittpartner IP-Adressen oder Geräteschlüssel länger einsehen können als für die
Verbindung nötig, gilt **Variante B**. Sie nennt nur, was belegt ist: **IP-Adresse und öffentlicher Geräteschlüssel, Zweck
Verbindungsherstellung (App-Funktionalität)**. Die Zuordnung zu Apples Kategorien und die Angaben „verknüpft“ und „Tracking“ werden
dann je für sich begründet und nicht vorausgesetzt: Der Geräteschlüssel ist ein dauerhaftes Merkmal des Geräts, das der Server
zusammen mit der IP sieht; ob das „mit der Identität verknüpft“ heißt, ist eine Auslegung, die vor der Angabe zu klären ist. Die drei
Kategorien der Angabe vom 03.12. (Kundensupport, Fotos, Diagnose) werden nicht übernommen. Manifest und Label sagen dasselbe.

## Wenn sich der Store-Build ändert

Neu prüfen, bevor ein Build mit dieser Änderung hochgeladen wird: Feedback, Nutzungssignal oder Push im Store-Build, ein neues
Paket oder SDK, ein neuer Netzwerkweg in `apps/ios` oder in der gebündelten Oberfläche, eine eigene Datenhaltung des Treffpunkts.

## Weitere Pflicht aus 5.1.1(i): Datenschutz-Link in der App

Settings › Devices › Connection verlinkt `https://openautark.com/privacy/#meeting-server` (`apps/desktop/src/ui/settings/connect-text.ts`).
Konto-Löschung (5.1.1(v)) entfällt: Die App hat kein Konto.
