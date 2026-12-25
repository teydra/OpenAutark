// Owns: what the app and its widget extension share for "Talk to Autark": the Live Activity's attributes and states, its words (English
// and German, by the iPhone's language), its two buttons (Done: over and sent; Discard: over and deleted) and its views for the Lock
// Screen, the banner, the Dynamic Island and the app's own bar. The buttons run in the app's process; the extension has no handler.
// Never: records or sends anything (App/Quick/TalkCenter.swift does), or keeps state.
import ActivityKit
import AppIntents
import SwiftUI

enum TalkPhase: String, Codable, Hashable, CaseIterable {
    case listening, sending, sent, kept, nothing
    /// iOS gave no microphone: a tap opens Autark, which records there.
    case tap
    /// What is missing before the first recording.
    case company, consent, mic
    /// A call, a voice chat or a dictation of Autark has the microphone.
    case call
}

struct TalkActivityAttributes: ActivityAttributes {
    struct ContentState: Codable, Hashable {
        var phase: TalkPhase
        var since: Date

        /// What it says once nobody updates it any more (`TalkCenter.holds`): an old offer to tap is over, and what was being recorded
        /// or sent when iOS closed the app waits for Autark to be opened.
        func seen(stale: Bool) -> ContentState {
            guard stale else { return self }
            switch phase {
            case .tap: return ContentState(phase: .nothing, since: since)
            case .listening, .sending: return ContentState(phase: .kept, since: since)
            default: return self
            }
        }
    }
}

enum TalkWords {
    static var german: Bool { (Locale.preferredLanguages.first ?? "en").hasPrefix("de") }

    static func title(_ phase: TalkPhase, german: Bool = TalkWords.german) -> String {
        switch phase {
        case .listening: return german ? "Autark hört zu" : "Autark is listening"
        case .sending: return german ? "Wird gesendet …" : "Sending…"
        case .sent: return german ? "An Autark gesendet" : "Sent to Autark"
        case .kept: return german ? "Auf diesem iPhone aufbewahrt" : "Kept on this iPhone"
        case .nothing: return german ? "Nichts aufgenommen" : "Nothing recorded"
        case .tap: return german ? "Zum Sprechen tippen" : "Tap to talk"
        case .company, .consent, .mic: return german ? "Öffne zuerst Autark" : "Open Autark first"
        case .call: return german ? "Autark nutzt das Mikrofon schon" : "Autark is using the microphone"
        }
    }

    static func detail(_ phase: TalkPhase, german: Bool = TalkWords.german) -> String {
        switch phase {
        case .listening: return german ? "Endet von selbst, wenn du still bist." : "Ends by itself when you stop talking."
        case .sending, .sent: return ""
        case .kept: return german ? "Öffne Autark, dann geht es raus." : "Open Autark to send it."
        case .nothing: return german ? "Sag „Hey Autark“ und sprich nach dem Ton." : "Say “Hey Autark” and speak after the tone."
        case .tap: return german ? "Es wurde noch nichts aufgenommen. Tippe und sprich nach dem Ton." : "Nothing was recorded yet. Tap, then speak after the tone."
        case .company: return german ? "Verbinde es dort einmal mit einer Firma. Es wurde nichts aufgenommen." : "Connect it to a company there once. Nothing was recorded."
        case .consent: return german ? "Stimme dort einmal der KI-Datennutzung zu. Es wurde nichts aufgenommen." : "Agree to AI data use there once. Nothing was recorded."
        case .mic: return german ? "Erlaube dort einmal das Mikrofon. Es wurde nichts aufgenommen." : "Allow the microphone there once. Nothing was recorded."
        case .call: return german ? "Beende zuerst den Anruf oder das Diktat. Es wurde nichts aufgenommen." : "End the call or dictation first. Nothing was recorded."
        }
    }

    /// What Siri asks when iOS refused the microphone.
    static func question(german: Bool = TalkWords.german) -> String { german ? "Was soll Autark tun?" : "What should Autark do?" }
    static func notKept(german: Bool = TalkWords.german) -> String {
        german ? "Autark konnte deine Worte nicht aufbewahren. Es wurde nichts gesendet." : "Autark could not keep your words. Nothing was sent."
    }

    static func done(german: Bool = TalkWords.german) -> String { german ? "Fertig" : "Done" }
    static func discard(german: Bool = TalkWords.german) -> String { german ? "Verwerfen" : "Discard" }
}

/// The app's handler for the activity's buttons (set in the app at launch; nil in the widget extension). True: keep and send it.
enum TalkBridge {
    static var stop: ((Bool) async -> Void)?
}

/// Done / Discard on the activity: they only end a recording that runs, so they work on the Lock Screen without an unlock.
struct TalkStopIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Stop talking to Autark"
    static let isDiscoverable = false
    static var authenticationPolicy: IntentAuthenticationPolicy { .alwaysAllowed }

    @Parameter(title: "Keep") var keep: Bool

    init() {}
    init(keep: Bool) { self.keep = keep }

    func perform() async throws -> some IntentResult {
        await TalkBridge.stop?(keep)
        return .result()
    }
}

// MARK: views

enum TalkLook {
    /// How long a tap on "Tap to talk" starts a recording.
    static let offerSeconds = 600.0
    /// The sound of its notice, a file in the app's Library/Sounds (TalkMic.layTapSound).
    static let tapSound = "autark-tap-to-talk.wav"
    /// iOS cuts a Live Activity off below this height, and its lowest row are Done and Discard …
    static let tallest: CGFloat = 160
    /// … so its text grows with the person's text size only this far (LiveRenderTests measures every state). The app's own bar has no limit.
    static let largestText = DynamicTypeSize.xxLarge

    static func tint(_ phase: TalkPhase) -> Color {
        switch phase {
        case .listening: return Color(red: 0.92, green: 0.26, blue: 0.24) // recording
        case .sending: return Color(red: 0.20, green: 0.45, blue: 0.95)
        case .sent: return Color(red: 0.20, green: 0.70, blue: 0.40)
        case .kept, .tap, .company, .consent, .mic: return Color(red: 0.95, green: 0.60, blue: 0.15)
        case .nothing, .call: return .gray
        }
    }

    /// Where a tap on it leads: to the recording while it offers one (AppModel.openLink), else to Autark.
    static func link(_ phase: TalkPhase) -> URL? { URL(string: phase == .tap ? "autark://talk" : "autark://open") }

    static func symbol(_ phase: TalkPhase) -> String {
        switch phase {
        case .listening, .tap: return "mic.fill"
        case .sending: return "arrow.up"
        case .sent: return "checkmark"
        case .kept: return "tray.full.fill"
        case .company: return "link"
        case .consent, .mic: return "hand.raised.fill"
        case .nothing: return "mic.slash.fill"
        case .call: return "waveform"
        }
    }
}

struct TalkBadge: View {
    let phase: TalkPhase
    var size: CGFloat = 24

    var body: some View {
        ZStack {
            Circle().fill(TalkLook.tint(phase))
            Image(systemName: TalkLook.symbol(phase)).font(.system(size: size * 0.46, weight: .bold)).foregroundStyle(.white)
        }
        .frame(width: size, height: size)
        .accessibilityHidden(true)
    }
}

struct TalkButtons: View {
    var german = TalkWords.german

    var body: some View {
        HStack(spacing: 8) {
            Button(intent: TalkStopIntent(keep: true)) {
                Label(TalkWords.done(german: german), systemImage: "checkmark").font(.subheadline.weight(.semibold)).frame(maxHeight: .infinity)
            }
            .buttonStyle(.borderedProminent).tint(TalkLook.tint(.sent))
            Button(intent: TalkStopIntent(keep: false)) {
                Label(TalkWords.discard(german: german), systemImage: "trash").font(.subheadline.weight(.semibold)).frame(maxHeight: .infinity)
            }
            .buttonStyle(.borderedProminent).tint(Color.gray)
        }
        .lineLimit(1).minimumScaleFactor(0.6) // large text: both words stay whole
        .fixedSize(horizontal: false, vertical: true) // both as high as the higher symbol makes one
    }
}

/// The Lock Screen, the banner and the app's own bar.
struct TalkLockView: View {
    let state: TalkActivityAttributes.ContentState
    var german = TalkWords.german

    var body: some View {
        VStack(alignment: .leading, spacing: 10) {
            HStack(spacing: 10) {
                TalkBadge(phase: state.phase, size: 32)
                VStack(alignment: .leading, spacing: 1) {
                    Text(TalkWords.title(state.phase, german: german)).font(.subheadline.weight(.semibold))
                    let detail = TalkWords.detail(state.phase, german: german)
                    if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
                }
                Spacer(minLength: 4)
                if state.phase == .listening { TalkClock(since: state.since) }
            }
            if state.phase == .listening { TalkButtons(german: german) }
        }
        .padding(14)
    }
}

/// The Lock Screen and the banner: every state fits the height iOS gives, whatever text size the person has set.
struct TalkBanner: View {
    let state: TalkActivityAttributes.ContentState
    var german = TalkWords.german

    var body: some View { TalkLockView(state: state, german: german).dynamicTypeSize(...TalkLook.largestText) }
}

struct TalkClock: View {
    let since: Date
    /// A running clock takes all the width it gets, so it has its own; it grows with the text.
    @ScaledMetric(relativeTo: .subheadline) var width: CGFloat = 46
    @Environment(\.isLuminanceReduced) private var dimmed
    var body: some View {
        // on a dimmed Lock Screen iOS counts no seconds and writes "<1 min" instead, cut off and of no use
        if !dimmed {
            Text(since, style: .timer).font(.subheadline.monospacedDigit()).foregroundStyle(.secondary).multilineTextAlignment(.trailing).lineLimit(1).frame(width: width, alignment: .trailing)
        }
    }
}

/// The Dynamic Island's expanded lower part.
struct TalkExpandedBottom: View {
    let state: TalkActivityAttributes.ContentState
    var german = TalkWords.german

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            let detail = TalkWords.detail(state.phase, german: german)
            if !detail.isEmpty { Text(detail).font(.caption).foregroundStyle(.secondary).fixedSize(horizontal: false, vertical: true) }
            if state.phase == .listening { TalkButtons(german: german) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
        .dynamicTypeSize(...TalkLook.largestText)
    }
}

/// The island as iOS lays it out, for the rendered pictures only.
struct TalkIslandPreview: View {
    let state: TalkActivityAttributes.ContentState
    var german = TalkWords.german

    var body: some View {
        VStack(spacing: 16) {
            HStack {
                TalkBadge(phase: state.phase, size: 22)
                Spacer()
                if state.phase == .listening { TalkClock(since: state.since) }
            }
            .padding(.horizontal, 10).frame(width: 230, height: 37).background(Color.black, in: Capsule())
            VStack(alignment: .leading, spacing: 8) {
                HStack(spacing: 10) {
                    TalkBadge(phase: state.phase, size: 32)
                    Text(TalkWords.title(state.phase, german: german)).font(.subheadline.weight(.semibold))
                    Spacer()
                    if state.phase == .listening { TalkClock(since: state.since) }
                }
                TalkExpandedBottom(state: state, german: german)
            }
            .padding(16).frame(width: 370).background(Color.black, in: RoundedRectangle(cornerRadius: 40, style: .continuous))
        }
        .foregroundStyle(.white)
        .environment(\.colorScheme, .dark)
        .dynamicTypeSize(...TalkLook.largestText)
    }
}
