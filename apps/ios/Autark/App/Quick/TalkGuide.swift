// Owns: the setup of "Hey Autark" (Settings › General › Hey Autark, iOS 18+): the microphone permission, the six steps through Apple's
// Vocal Shortcuts with the exact names of its pages (English and German, by the iPhone's language), the try at the end, the switch
// "Also send while locked", and what still waits on this iPhone. Optional: Autark works the same without it. The steps are one list
// (TalkGuideWords.steps): the names are Apple's and change with iOS.
// Also TalkBar: the state of a running recording inside the app, where iOS shows no Live Activity.
// Never: records or sends itself (TalkCenter), or opens Apple's settings pages by a private link.
import SwiftUI
import AutarkCore

struct TalkGuideWords {
    let german: Bool
    init(german: Bool = TalkWords.german) { self.german = german }
    private func say(_ english: String, _ german: String) -> String { self.german ? german : english }

    var intro: String {
        say("Say “Hey Autark”, wait for the tone and speak. When you stop, it goes to Autark. Your iPhone listens for the phrase itself, with Apple's Vocal Shortcuts; Autark hears only what you say after the tone.",
            "Sag „Hey Autark“, warte auf den Ton und sprich. Wenn du aufhörst, geht es an Autark. Auf den Ruf hört dein iPhone selbst, mit Apples Stimmkurzbefehlen; Autark hört nur, was du nach dem Ton sagst.")
    }
    var microphone: String { say("Allow the microphone", "Mikrofon erlauben") }
    var microphoneOff: String { say("The microphone is off for Autark. Open Settings", "Das Mikrofon ist für Autark aus. Einstellungen öffnen") }
    var stepsTitle: String { say("Set it up once", "Einmal einrichten") }
    var steps: [String] {
        german ? [
            "Öffne die App **Einstellungen**, dann **Bedienungshilfen** › **Stimmkurzbefehle**.",
            "Tippe auf **Stimmkurzbefehle einrichten**, dann auf **Fortfahren**.",
            "Wähle als Aktion **Siri-Anfrage** und schreibe: **Mit Autark sprechen**",
            "Schreibe als eigene Phrase: **Hey Autark**",
            "Sag es dreimal: einmal nah, einmal mit einer Armlänge Abstand, einmal quer durchs Zimmer.",
            "Komm hierher zurück und probier es aus.",
        ] : [
            "Open the **Settings** app, then **Accessibility** › **Vocal Shortcuts**.",
            "Tap **Set Up Vocal Shortcuts**, then **Continue**.",
            "As the action choose **Siri Request** and type: **Talk to Autark**",
            "As the custom phrase type: **Hey Autark**",
            "Say it three times: once close, once at arm's length, once from across the room.",
            "Come back here and try it.",
        ]
    }
    var tryTitle: String { say("Try it", "Ausprobieren") }
    var tryNow: String { say("Say “Hey Autark”, wait for the tone, then say anything. This try is not sent.", "Sag „Hey Autark“, warte auf den Ton und sag dann irgendetwas. Dieser Versuch wird nicht gesendet.") }
    var trying: String { say("Autark is listening. Speak, then stop.", "Autark hört zu. Sprich, dann hör auf.") }
    func works(_ seconds: Int) -> String {
        say("It works. Autark heard you for \(seconds) \(seconds == 1 ? "second" : "seconds").", "Es klappt. Autark hat dich \(seconds) \(seconds == 1 ? "Sekunde" : "Sekunden") gehört.")
    }
    var lockedSwitch: String { say("Also send while locked", "Auch gesperrt senden") }
    var lockedRisk: String {
        say("Off: what is said to the locked iPhone waits here until you open Autark. On: it goes out at once, and anyone near your iPhone could give Autark orders.",
            "Aus: Was dem gesperrten iPhone gesagt wird, wartet hier, bis du Autark öffnest. Ein: Es geht sofort raus, und jeder in der Nähe deines iPhones könnte Autark Aufträge geben.")
    }
    var waitingTitle: String { say("Not sent yet", "Noch nicht gesendet") }
    var send: String { say("Send", "Senden") }
    var delete: String { say("Delete", "Löschen") }
    var helpTitle: String { say("Good to know", "Gut zu wissen") }
    var help: String {
        say("Siri has to be switched on. The microphone sign stays on while Vocal Shortcuts is active. If the phrase stops working, turn Vocal Shortcuts off and on again. You can remove it there at any time.",
            "Siri muss eingeschaltet sein. Das Mikrofonzeichen bleibt an, solange Stimmkurzbefehle aktiv ist. Reagiert der Ruf nicht mehr, schalte Stimmkurzbefehle aus und wieder ein. Dort kannst du ihn auch jederzeit entfernen.")
    }
    var back: String { say("Back", "Zurück") }
    func take(_ take: VoiceInbox.Take) -> String {
        let when = Date(timeIntervalSince1970: Double(take.at) / 1000).formatted(date: .omitted, time: .shortened)
        guard let seconds = take.seconds else { return when }
        return when + " · " + say("\(seconds) s", "\(seconds) Sek.")
    }
}

struct TalkGuide: View {
    @ObservedObject var model: AppModel
    @ObservedObject var talk = TalkCenter.shared
    var words = TalkGuideWords()
    /// Read again whenever Autark comes back from Settings.
    @State private var allowed = TalkMic.allowed
    @State private var refused = TalkMic.refused
    @Environment(\.scenePhase) private var phase

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button { model.closeHeyAutark() } label: { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48) }
                    .foregroundStyle(Look.link).accessibilityLabel(words.back).accessibilityIdentifier("hey-back")
                Spacer()
            }
            .padding(.horizontal, 8)
            ScrollView { TalkGuideContent(model: model, talk: talk, words: words, allowed: allowed, refused: refused, ask: ask) }
        }
        .background(Look.bg.ignoresSafeArea())
        .onAppear { talk.guideOpen = true; talk.heard = nil; talk.refresh() }
        .onDisappear { talk.guideOpen = false }
        .onChange(of: phase) { _, _ in look() }
    }

    private func look() { allowed = TalkMic.allowed; refused = TalkMic.refused }

    private func ask() {
        if refused {
            if let settings = URL(string: UIApplication.openSettingsURLString) { UIApplication.shared.open(settings) }
        } else {
            Task { _ = await TalkMic.ask(); look() }
        }
    }
}

/// The page without its scroll view (the rendered pictures draw it whole).
struct TalkGuideContent: View {
    let model: AppModel
    @ObservedObject var talk: TalkCenter
    let words: TalkGuideWords
    let allowed: Bool
    let refused: Bool
    let ask: () -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Hey Autark").font(.system(size: 26, weight: .bold)).foregroundStyle(Look.ink)
                    .accessibilityAddTraits(.isHeader).accessibilityIdentifier("hey-title")
                text(words.intro)
            }
            if !allowed {
                Button(action: ask) {
                    Text(refused ? words.microphoneOff : words.microphone).font(.system(size: 17, weight: .semibold)).foregroundStyle(.white)
                        .multilineTextAlignment(.center).padding(.horizontal, 12).frame(maxWidth: .infinity, minHeight: 56)
                        .background(Look.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
                }
                .accessibilityIdentifier("hey-microphone")
            }
            if !talk.waiting.isEmpty { waiting }
            VStack(alignment: .leading, spacing: 12) {
                title(words.stepsTitle)
                ForEach(Array(words.steps.enumerated()), id: \.offset) { index, step in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(index + 1)").font(.system(size: 15, weight: .semibold).monospacedDigit()).foregroundStyle(Look.link).frame(width: 18, alignment: .trailing)
                        Text(LocalizedStringKey(step)).font(.system(size: 16)).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                }
            }
            tryIt
            card {
                Toggle(isOn: $talk.sendsLocked) { Text(words.lockedSwitch).font(.system(size: 17, weight: .medium)).foregroundStyle(Look.ink) }
                    .tint(Look.accent).accessibilityIdentifier("hey-locked")
                text(words.lockedRisk)
            }
            VStack(alignment: .leading, spacing: 4) { title(words.helpTitle); text(words.help) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 24).padding(.top, 8).padding(.bottom, 32)
    }

    private var tryIt: some View {
        card {
            HStack(spacing: 12) {
                if talk.state?.phase == .listening { TalkBadge(phase: .listening, size: 28) } else if talk.heard != nil { TalkBadge(phase: .sent, size: 28) }
                VStack(alignment: .leading, spacing: 4) {
                    title(words.tryTitle)
                    text(talk.state?.phase == .listening ? words.trying : talk.heard.map { words.works($0) } ?? words.tryNow)
                        .accessibilityIdentifier("hey-try")
                }
            }
        }
    }

    private var waiting: some View {
        card {
            title(words.waitingTitle)
            ForEach(talk.waiting) { take in
                HStack {
                    Text(words.take(take)).font(.system(size: 16)).foregroundStyle(Look.ink)
                    Spacer()
                    Button(words.delete, role: .destructive) { talk.delete(take) }.font(.system(size: 16, weight: .medium)).frame(minHeight: 44)
                }
            }
            Button(words.send) { talk.sendWaiting(model) }.font(.system(size: 16, weight: .semibold)).foregroundStyle(Look.link).frame(minHeight: 44)
        }
    }

    private func title(_ words: String) -> some View { Text(words).font(.system(size: 17, weight: .semibold)).foregroundStyle(Look.ink) }
    private func text(_ words: String) -> some View { Text(words).font(.system(size: 15)).foregroundStyle(Look.muted).fixedSize(horizontal: false, vertical: true) }
    private func card<Content: View>(@ViewBuilder _ content: () -> Content) -> some View {
        VStack(alignment: .leading, spacing: 8) { content() }
            .frame(maxWidth: .infinity, alignment: .leading).padding(16)
            .background(Look.card, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
            .overlay { RoundedRectangle(cornerRadius: 14, style: .continuous).stroke(Look.line) }
    }
}

/// A recording's state while Autark itself is on screen.
struct TalkBar: View {
    @ObservedObject var talk = TalkCenter.shared

    var body: some View {
        VStack {
            if let state = talk.state {
                TalkLockView(state: state)
                    .background(Look.card, in: RoundedRectangle(cornerRadius: 18, style: .continuous))
                    .overlay { RoundedRectangle(cornerRadius: 18, style: .continuous).stroke(Look.line) }
                    .shadow(color: .black.opacity(0.15), radius: 12, y: 4)
                    .padding(.horizontal, 12).padding(.top, 4)
                    .onTapGesture { if state.phase == .tap { talk.tapped() } }
                    .accessibilityIdentifier("talk-bar")
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            Spacer(minLength: 0)
        }
        .animation(.easeInOut(duration: 0.15), value: talk.state)
    }
}
