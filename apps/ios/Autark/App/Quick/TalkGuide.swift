// Owns: the setup of "Hey Autark" (Settings › General › Hey Autark, iOS 18+): the microphone permission, the steps through Apple's
// Vocal Shortcuts with the exact names of its pages (English and German, by the iPhone's language), the way round when iOS does not
// list Autark's action there (a shortcut made with it), the try at the end, the switch "Also send while locked", and what still waits
// on this iPhone. Optional: Autark works the same without it. The steps are one list (TalkGuideWords.steps): the names are Apple's and
// change with iOS. The page promises nothing about a locked iPhone hearing the phrase: nobody has shown that yet.
// Also TalkBar: the state of a running recording inside the app, where iOS shows no Live Activity.
// Never: records or sends itself (TalkCenter), or opens Apple's settings pages by a private link (the Shortcuts app has a public one).
import SwiftUI
import AutarkCore

struct TalkGuideWords {
    let german: Bool
    init(german: Bool = TalkWords.german) { self.german = german }
    private func say(_ english: String, _ german: String) -> String { self.german ? german : english }

    var intro: String {
        say("Say “Hey Autark”, then speak after the rising tone or answer Siri’s question. Your iPhone listens for the phrase with Apple’s Vocal Shortcuts. Autark gets your recording or Siri’s text.",
            "Sag „Hey Autark“. Sprich nach dem steigenden Ton oder antworte auf Siris Frage. Auf den Ruf hört dein iPhone mit Apples Stimmkurzbefehlen. Autark bekommt deine Aufnahme oder Siris Text.")
    }
    var microphone: String { say("Allow the microphone", "Mikrofon erlauben") }
    var microphoneOff: String { say("The microphone is off for Autark. Open Settings", "Das Mikrofon ist für Autark aus. Einstellungen öffnen") }
    var notices: String { say("Allow notifications", "Mitteilungen erlauben") }
    var noticesWhy: String {
        say("So your iPhone can show what became of your words while Autark is closed.", "Damit dein iPhone zeigen kann, was aus deinen Worten wurde, wenn Autark geschlossen ist.")
    }
    var stepsTitle: String { say("Set it up once", "Einmal einrichten") }
    var steps: [String] {
        german ? [
            "Öffne die App **Einstellungen**, dann **Bedienungshilfen** › **Stimmkurzbefehle**.",
            "Tippe auf **Stimmkurzbefehle einrichten**, dann auf **Fortfahren**. Ist dort schon etwas eingerichtet, füge eine neue Aktion hinzu.",
            "Wähle unter **Aktion wählen** die Aktion **\(TalkGuideWords.action)** von Autark.",
            "Tippe auf **Eigene Phrase** und schreibe: **Hey Autark**.",
            "Sag es dreimal, wenn dein iPhone dich darum bittet.",
            "Komm hierher zurück und probier es aus.",
        ] : [
            "Open the **Settings** app, then **Accessibility** › **Vocal Shortcuts**.",
            "Tap **Set Up Vocal Shortcuts**, then **Continue**. If something is already set up there, add a new action.",
            "Under **Choose Action** pick Autark's action **\(TalkGuideWords.action)**.",
            "Tap **Custom Phrase** and type: **Hey Autark**.",
            "Say it three times when your iPhone asks you to.",
            "Come back here and try it.",
        ]
    }
    /// The action's name in every language (TalkIntent.title), and the step that asks for it.
    static let action = "Talk to Autark"
    static let actionStep = 2
    /// Minutes after an install iOS did not list the action there, only the person's own shortcuts.
    var notListed: String {
        say("Not in the list? Make a shortcut first: in the Shortcuts app search for **Autark**, tap **\(TalkGuideWords.action)** and save. Then pick that shortcut in the list.",
            "Nicht in der Liste? Mach zuerst einen Kurzbefehl: Suche in der App Kurzbefehle nach **Autark**, tippe auf **\(TalkGuideWords.action)** und sichere. Wähle dann diesen Kurzbefehl in der Liste.")
    }
    var newShortcut: String { say("Make the shortcut", "Kurzbefehl anlegen") }
    /// Apple's own address for a new, empty shortcut (iPhone User Guide for Shortcuts, "Open, create, and run a shortcut").
    static let newShortcutLink = URL(string: "shortcuts://create-shortcut")!
    var tryTitle: String { say("Try it", "Ausprobieren") }
    var tryNow: String { say("Say “Hey Autark”, wait for the tone, then say anything. This try is not sent.", "Sag „Hey Autark“, warte auf den Ton und sag dann irgendetwas. Dieser Versuch wird nicht gesendet.") }
    var trying: String { say("Autark is listening. Speak, then stop.", "Autark hört zu. Sprich, dann hör auf.") }
    func works(_ seconds: Int) -> String {
        say("It works. Autark heard you for \(seconds) \(seconds == 1 ? "second" : "seconds").", "Es klappt. Autark hat dich \(seconds) \(seconds == 1 ? "Sekunde" : "Sekunden") gehört.")
    }
    var lockedSwitch: String { say("Also send while locked", "Auch gesperrt senden") }
    var lockedRisk: String {
        say("Off: when iOS reports a lock, requests wait until you open Autark. Without a passcode or just after locking, iOS can still report the phone as unlocked. On: requests go out immediately, even from someone nearby.",
            "Aus: Meldet iOS eine Sperre, warten Aufträge, bis du Autark öffnest. Ohne Code oder kurz nach dem Sperren kann das iPhone noch als entsperrt gelten. Ein: Aufträge gehen sofort raus, auch von anderen in deiner Nähe.")
    }
    var waitingTitle: String { say("Not sent yet", "Noch nicht gesendet") }
    var send: String { say("Send", "Senden") }
    var delete: String { say("Delete", "Löschen") }
    var helpTitle: String { say("Good to know", "Gut zu wissen") }
    var help: String {
        say("If Autark was open before, your iPhone often holds the microphone back. Then Autark opens by itself and listens, or Siri asks “\(TalkWords.question(german: false))”: just answer. Siri writes your answer down in its own language, and Autark gets the text. If you see “Tap to talk”, tap it and speak. No tone or question? Unlock your iPhone and try again.\n\nThe tones: rising means speak, falling means heard. Three short tones: tap first. Two low tones: it is kept until you open Autark. One low tone: nothing was recorded.\n\nThe microphone sign stays on while Vocal Shortcuts is active. If the phrase stops working, turn Vocal Shortcuts off and on again. You can remove it there at any time.",
            "War Autark vorher offen, hält dein iPhone das Mikrofon oft zurück. Dann öffnet sich Autark von selbst und hört zu, oder Siri fragt „\(TalkWords.question(german: true))“: Antworte einfach. Siri schreibt deine Antwort in seiner eigenen Sprache auf, und Autark bekommt den Text. Siehst du „Zum Sprechen tippen“, tippe darauf und sprich. Kein Ton und keine Frage? Entsperre dein iPhone und versuch es noch einmal.\n\nDie Töne: Steigend heißt sprich, fallend heißt gehört. Drei kurze Töne: Tippe zuerst. Zwei tiefe Töne: Es bleibt hier, bis du Autark öffnest. Ein tiefer Ton: Es wurde nichts aufgenommen.\n\nDas Mikrofonzeichen bleibt an, solange Stimmkurzbefehle aktiv ist. Reagiert der Ruf nicht mehr, schalte Stimmkurzbefehle aus und wieder ein. Dort kannst du ihn auch jederzeit entfernen.")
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
    @State private var asksNotices = false
    @Environment(\.scenePhase) private var phase

    var body: some View {
        VStack(spacing: 0) {
            HStack {
                Button { model.closeHeyAutark() } label: { Image(systemName: "chevron.left").font(.system(size: 20, weight: .semibold)).frame(width: 48, height: 48) }
                    .foregroundStyle(Look.link).accessibilityLabel(words.back).accessibilityIdentifier("hey-back")
                Spacer()
            }
            .padding(.horizontal, 8)
            ScrollView { TalkGuideContent(model: model, talk: talk, words: words, allowed: allowed, refused: refused, ask: ask, asksNotices: asksNotices, askNotices: { model.enableNotifications { look() } }) }
        }
        .background(Look.bg.ignoresSafeArea())
        .onAppear { talk.guideOpen = true; talk.heard = nil; talk.refresh(); look() }
        .onDisappear { talk.guideOpen = false }
        .onChange(of: phase) { _, _ in look() }
    }

    private func look() {
        allowed = TalkMic.allowed
        refused = TalkMic.refused
        Task { asksNotices = await model.noticeAuthorization() == .notDetermined }
    }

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
    /// iOS has not asked yet whether Autark may show notices: the only sign in sight while Autark is closed.
    var asksNotices = false
    var askNotices: () -> Void = {}
    @Environment(\.openURL) private var open
    /// The steps' numbers grow with the text.
    @ScaledMetric(relativeTo: .callout) private var number: CGFloat = 18

    var body: some View {
        VStack(alignment: .leading, spacing: 24) {
            VStack(alignment: .leading, spacing: 8) {
                Text("Hey Autark").font(.title.weight(.bold)).foregroundStyle(Look.ink)
                    .accessibilityAddTraits(.isHeader).accessibilityIdentifier("hey-title")
                text(words.intro)
            }
            if !allowed {
                button(refused ? words.microphoneOff : words.microphone, ask).accessibilityIdentifier("hey-microphone")
            } else if asksNotices {
                VStack(alignment: .leading, spacing: 8) {
                    button(words.notices, askNotices).accessibilityIdentifier("hey-notices")
                    text(words.noticesWhy)
                }
            }
            if !talk.waiting.isEmpty { waiting }
            VStack(alignment: .leading, spacing: 12) {
                title(words.stepsTitle)
                ForEach(Array(words.steps.enumerated()), id: \.offset) { index, step in
                    HStack(alignment: .firstTextBaseline, spacing: 12) {
                        Text("\(index + 1)").font(.callout.weight(.semibold).monospacedDigit()).foregroundStyle(Look.link).frame(width: number, alignment: .trailing)
                        Text(LocalizedStringKey(step)).font(.callout).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true)
                    }
                    .accessibilityElement(children: .combine)
                    if index == TalkGuideWords.actionStep { notListed.padding(.leading, number + 12) }
                }
            }
            tryIt
            card {
                Toggle(isOn: $talk.sendsLocked) {
                    Text(words.lockedSwitch).font(.body.weight(.medium)).foregroundStyle(Look.ink).fixedSize(horizontal: false, vertical: true)
                }
                    .tint(Look.accent).accessibilityIdentifier("hey-locked")
                text(words.lockedRisk)
            }
            VStack(alignment: .leading, spacing: 4) { title(words.helpTitle); text(words.help) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 24).padding(.top, 8).padding(.bottom, 32)
    }

    /// The way round, set back under its step: only who misses the action needs it.
    private var notListed: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(LocalizedStringKey(words.notListed)).font(.subheadline).foregroundStyle(Look.muted).fixedSize(horizontal: false, vertical: true)
            Button { open(TalkGuideWords.newShortcutLink) } label: {
                Label(words.newShortcut, systemImage: "arrow.up.forward.app").font(.callout.weight(.semibold)).multilineTextAlignment(.leading)
                    .frame(minHeight: 44).fixedSize(horizontal: false, vertical: true).contentShape(Rectangle()) // in this order: two lines need more than 44
            }
            .foregroundStyle(Look.link).accessibilityIdentifier("hey-shortcut")
        }
    }

    private var tryIt: some View {
        card {
            HStack(spacing: 12) {
                if let shown = shown { TalkBadge(phase: shown, size: 28) }
                VStack(alignment: .leading, spacing: 4) {
                    title(failed.map { TalkWords.title($0, german: words.german) } ?? words.tryTitle)
                    text(tryText).accessibilityIdentifier("hey-try")
                }
            }
        }
        .contentShape(Rectangle())
        .onTapGesture { if failed == .tap { talk.tapped() } }
        .accessibilityAddTraits(failed == .tap ? .isButton : [])
    }

    /// What the try shows now: it listens, it worked, or why it did not.
    private var shown: TalkPhase? { talk.state?.phase ?? (talk.heard == nil ? nil : .sent) }
    private var failed: TalkPhase? {
        guard let phase = talk.state?.phase, phase != .listening, phase != .sending, phase != .sent else { return nil }
        return phase
    }
    private var tryText: String {
        if let failed = failed { return TalkWords.detail(failed, german: words.german) }
        if talk.state?.phase == .listening { return words.trying }
        return talk.heard.map { words.works($0) } ?? words.tryNow
    }

    private var waiting: some View {
        card {
            title(words.waitingTitle)
            ForEach(talk.waiting) { take in
                HStack {
                    Text(words.take(take)).font(.callout).foregroundStyle(Look.ink)
                    Spacer()
                    Button(words.delete, role: .destructive) { talk.delete(take) }.font(.callout.weight(.medium)).frame(minHeight: 44)
                }
            }
            Button(words.send) { talk.sendNow(model) }.font(.callout.weight(.semibold)).foregroundStyle(Look.link).frame(minHeight: 44).fixedSize(horizontal: false, vertical: true)
        }
    }

    private func button(_ words: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            Text(words).font(.headline).foregroundStyle(.white)
                .multilineTextAlignment(.center)
                .padding(12).frame(maxWidth: .infinity, minHeight: 56).fixedSize(horizontal: false, vertical: true)
                .background(Look.accent, in: RoundedRectangle(cornerRadius: 14, style: .continuous))
        }
    }
    private func title(_ words: String) -> some View { Text(words).font(.headline).foregroundStyle(Look.ink) }
    private func text(_ words: String) -> some View { Text(words).font(.subheadline).foregroundStyle(Look.muted).fixedSize(horizontal: false, vertical: true) }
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
                    .accessibilityAddTraits(state.phase == .tap ? .isButton : [])
                    .accessibilityIdentifier("talk-bar")
                    .transition(.move(edge: .top).combined(with: .opacity))
            }
            Spacer(minLength: 0)
        }
        .animation(.easeInOut(duration: 0.15), value: talk.state)
    }
}
