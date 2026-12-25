// Owns: the action "Talk to Autark" (iOS 18+) for Vocal Shortcuts ("Hey Autark"), Siri, the Action button and the Shortcuts app. iOS runs
// it in the app's process without opening the app, also on a locked iPhone; Apple asks an audio recording intent for a Live Activity
// while it records, and where iOS refuses one TalkCenter shows a notice. Only when iOS refuses the microphone, TalkCenter uses what the
// action itself can do: bring Autark to the front (iOS 26: the first version that does it without a question) or let Siri ask for the
// request. It sends nothing itself: everything goes through VoiceInbox, whose rule decides what a locked iPhone may send.
// Never: opens the app while the microphone works, takes a request that a shortcut filled in, or records without the consent and the
// microphone permission given in the app.
import AppIntents
import AutarkCore

/// Also listed on iOS 17, where it says what is missing: below iOS 17.4 Apple's list of App Shortcuts takes no entry for newer systems only.
struct TalkIntent: LiveActivityIntent {
    static let title: LocalizedStringResource = "Talk to Autark"
    static let description = IntentDescription("Records what you say next and sends it to Autark when you stop talking. If your iPhone does not allow the recording, Autark opens and listens, or Siri asks what Autark should do.")
    static let openAppWhenRun = false
    /// In the background, and in front only when `perform()` asks for it.
    @available(iOS 26.0, *)
    static var supportedModes: IntentModes { [.background, .foreground(.dynamic)] }
    static var authenticationPolicy: IntentAuthenticationPolicy { .alwaysAllowed }

    /// Only for Siri's question below: what a shortcut puts in here is never read, so that nothing but an answer given now goes out.
    @Parameter(title: "Request")
    var request: String?
    static var parameterSummary: some ParameterSummary { Summary("Talk to Autark") }

    init() {}

    func perform() async throws -> some IntentResult {
        guard #available(iOS 18.0, *) else {
            throw AutarkError(TalkWords.german ? "„Talk to Autark“ braucht iOS 18 oder neuer." : "“Talk to Autark” needs iOS 18 or later.")
        }
        var ways = TalkCenter.Ways()
        if #available(iOS 26.0, *) { ways.front = { try await Lab.step("FRONT") { try await self.continueInForeground(nil, alwaysConfirm: false) } } }
        ways.ask = { try await Lab.step("ASK") { try await self.$request.requestValue("\(TalkWords.question())") } }
        try await Lab.step("RUN") { try await TalkCenter.shared.talk(ways) }
        return .result()
    }
}

/// What lets iOS give the microphone to an action that runs without opening the app. The build checks that it reached the app's metadata.
@available(iOS 18.0, *)
extension TalkIntent: AudioRecordingIntent {}
