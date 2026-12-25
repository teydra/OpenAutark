// Owns: one spoken request from "Hey Autark" to the PC – consent and microphone permission, the Live Activity, the recording (TalkMic),
// its end by silence, Done or Discard (SpeechEnd), and the way out through VoiceInbox: at once, or when Autark is opened next. If iOS
// refuses the microphone it tries once more in full, then offers "Tap to talk", which opens Autark and records there. While the setup
// guide is open (TalkGuide) a recording only proves that it works and is deleted.
// Every end is shown: sent, kept, nothing recorded, or what is missing. If nothing can be shown, the action fails with that sentence.
// Never: records without a sign (iOS's own microphone sign, the Live Activity, the app's bar), or sends past VoiceInbox's rule.
import ActivityKit
import Foundation
import UIKit
import AutarkCore

@MainActor
final class TalkCenter: ObservableObject {
    static let shared = TalkCenter()

    /// false: the action is over once the microphone is on and the recording goes on by itself (Siri lets go of the sound then);
    /// true: iOS sees it as running until the request was heard.
    static let actionWaitsForTheEnd = false
    static let offerSeconds = 600.0

    /// One request, with its Live Activity.
    private final class Run {
        var activity: Activity<TalkActivityAttributes>?
        /// Done (true) or Discard (false) was tapped.
        var stop: Bool?
    }

    @Published private(set) var state: TalkActivityAttributes.ContentState?
    @Published private(set) var waiting: [VoiceInbox.Take] = []
    /// The setup guide's try: how many seconds it heard.
    @Published var heard: Int?
    @Published var sendsLocked = TalkCenter.savedSendsLocked {
        didSet { UserDefaults.standard.set(sendsLocked, forKey: TalkCenter.sendsLockedKey) }
    }
    var guideOpen = false

    private static let sendsLockedKey = "autark.talk.sendsLocked"
    private static let offeredKey = "autark.talk.offered"
    private static var savedSendsLocked: Bool { UserDefaults.standard.object(forKey: sendsLockedKey) as? Bool ?? VoiceInbox.sendsWhileLockedDefault }

    /// The app's own folder, not the App Group: nothing else can lay a recording there.
    let box: VoiceInbox
    private var current: Run?
    private var listening = false
    private var delivering = 0

    init(folder: URL? = nil) {
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        box = VoiceInbox(folder: folder ?? base.appendingPathComponent("HeyAutark", isDirectory: true))
    }

    private var inFront: Bool { UIApplication.shared.applicationState == .active }
    /// Also while Siri lies over the app.
    private var onScreen: Bool { UIApplication.shared.applicationState != .background }

    // MARK: one request

    /// "Hey Autark". Throws only when it could show nothing: iOS then says the sentence.
    func talk() async throws {
        if listening { return } // said again while it listens: it goes on
        listening = true
        let run = Run()
        current = run
        heard = nil
        let model = AppModel.shared
        model.ensureStarted() // the way to the PC opens while the person speaks
        await endActivities(besides: run)
        if let missing = await missing(model) { listening = false; return try await stopped(run, missing) }
        guard await show(run, .listening) else { listening = false; throw TalkCenter.noActivity }
        let made: (take: VoiceInbox.Take, sound: URL)
        do {
            // what is written while the iPhone is locked stays closed until its unlock, unless the person lets it go out then.
            // iOS calls the iPhone unlocked for about ten seconds after it was locked.
            made = try box.begin(consent: model.aiConsent, company: model.companies.currentId, locked: !UIApplication.shared.isProtectedDataAvailable, readableLocked: sendsLocked)
        } catch {
            listening = false
            await finish(run, .nothing)
            throw error
        }
        let mic = TalkMic()
        var on = await mic.start(made.sound)
        if !on {
            try? await Task.sleep(nanoseconds: 600_000_000)
            on = await mic.start(made.sound)
        }
        guard on else {
            box.drop(made.take)
            listening = false
            return try await stopped(run, .tap)
        }
        let listener = Task { await self.listen(run, made.take, mic) }
        if TalkCenter.actionWaitsForTheEnd { await listener.value }
    }

    static let noActivity = AutarkError(TalkWords.german
        ? "Schalte Live-Aktivitäten für Autark ein (Einstellungen › Apps › Autark). Es wurde nichts aufgenommen."
        : "Turn on Live Activities for Autark (Settings › Apps › Autark). Nothing was recorded.")

    /// What has to be there before the microphone may go on.
    private func missing(_ model: AppModel) async -> TalkPhase? {
        guard model.aiConsent.agreed else { model.askAiConsent(); return .consent }
        if model.voiceLive { return .call }
        if TalkMic.allowed { return nil }
        guard inFront, !TalkMic.refused else { return .mic }
        return await TalkMic.ask() ? nil : .mic
    }

    private func listen(_ run: Run, _ take: VoiceInbox.Take, _ mic: TalkMic) async {
        mic.play(.speak)
        let begun = mic.time + TalkMic.Tone.speak.seconds + 0.15 // the tone itself is no voice
        var end = SpeechEnd()
        var verdict = SpeechEnd.Verdict.goOn
        while verdict == .goOn, run.stop == nil {
            try? await Task.sleep(nanoseconds: 100_000_000)
            guard mic.isRecording else { verdict = end.spoke ? .finished : .nothingSaid; break } // iOS ended it: a phone call came in
            let time = mic.time - begun
            if time > 0 { verdict = end.hear(mic.level, at: time) }
        }
        let seconds = Int(mic.time.rounded())
        mic.stop()
        let nothing = run.stop == nil && verdict == .nothingSaid
        let isTry = guideOpen && onScreen
        let discarded = run.stop == false
        let waits = !VoiceInbox.mayGo(take, .linked, alsoWhileLocked: sendsLocked)
        listening = false
        if discarded || nothing || isTry { box.drop(take) } else { box.finish(take, seconds: seconds) }
        if discarded {
            mic.close()
            await finish(run, nil)
            return
        }
        // the background time starts before the tone: without the microphone iOS would stop the app
        let hold = Hold()
        if !nothing { mic.play(waits && !isTry ? .kept : .heard) }
        if !isTry || nothing { await show(run, nothing ? .nothing : waits ? .kept : .sending) }
        try? await Task.sleep(nanoseconds: 450_000_000)
        mic.close()
        if nothing {
            await finish(run, .nothing)
        } else if isTry {
            heard = max(1, seconds)
            await finish(run, nil)
        } else {
            hold.onEnd = { [weak self] in await self?.finish(run, .kept) }
            delivering += 1
            let went = waits ? false : await deliver(take)
            delivering -= 1
            refresh()
            if !hold.ended { await finish(run, went ? .sent : .kept) }
            if !went, inFront { opened(AppModel.shared) } // Autark was opened meanwhile
        }
        hold.release()
    }

    /// The recording to the PC, if one answers in time; true when it is there.
    private func deliver(_ take: VoiceInbox.Take) async -> Bool {
        guard let link = try? await QuickCenter.caller() else { return !box.has(take) }
        let box = self.box, consent = AppModel.shared.aiConsent, company = AppModel.shared.companies.currentId, also = sendsLocked
        await Task.detached { _ = box.send(link, .linked, consent: consent, company: company, alsoWhileLocked: also) }.value
        return !box.has(take)
    }

    /// Done (keep) or Discard, from the Live Activity or the app's bar.
    func stop(keep: Bool) { if listening { current?.stop = keep } }

    // MARK: what waits

    func refresh() { waiting = box.waiting() }

    /// Autark came to the front, a device answered, or the person tapped Send: what may go now goes.
    func sendWaiting(_ model: AppModel) {
        refresh()
        guard !waiting.isEmpty, model.aiConsent.agreed, let link = model.useLink, link.isLinked else { return }
        let box = self.box, consent = model.aiConsent, company = model.companies.currentId, also = sendsLocked, front = inFront
        spawn("autark-voice-inbox") { [weak self, weak model] in
            let went = box.send(link, front ? .opened : .linked, consent: consent, company: company, alsoWhileLocked: also)
            onMain {
                guard let self = self else { return }
                self.refresh()
                if went.isEmpty { return }
                model?.quickNote = TalkWords.german ? "Was du gesagt hast, ist jetzt bei Autark." : "Sent what you said to Autark."
                if self.waiting.isEmpty, !self.listening, self.delivering == 0 { Task { await self.endActivities(besides: nil) } }
            }
        }
    }

    func delete(_ take: VoiceInbox.Take) { box.drop(take); refresh() }
    func forget(company: String) { box.forget(company: company); refresh() }

    func opened(_ model: AppModel) {
        if !listening { box.tidy() }
        sendWaiting(model)
        if waiting.isEmpty, !listening, delivering == 0 { Task { await endActivities(besides: nil) } }
    }

    // MARK: tap to talk

    /// autark://talk: counts only as the answer to an offer shown a moment ago, so no web page or app can start a recording with it.
    func tapped() {
        let offered = UserDefaults.standard.double(forKey: TalkCenter.offeredKey)
        UserDefaults.standard.removeObject(forKey: TalkCenter.offeredKey)
        guard TalkCenter.offerHolds(offered, now: Date().timeIntervalSince1970) else { return }
        Task {
            for _ in 0..<30 where !inFront { try? await Task.sleep(nanoseconds: 100_000_000) }
            guard inFront else { return }
            try? await talk()
        }
    }

    static func offerHolds(_ offered: Double, now: Double) -> Bool { offered > 0 && now >= offered && now - offered < offerSeconds }

    // MARK: showing it

    /// Shows `phase`; false when neither a Live Activity nor the app itself can.
    @discardableResult
    private func show(_ run: Run, _ phase: TalkPhase, alert: Bool = false) async -> Bool {
        let next = TalkActivityAttributes.ContentState(phase: phase, since: Date())
        if run === current { state = next }
        let content = ActivityContent(state: next, staleDate: phase == .tap ? Date().addingTimeInterval(TalkCenter.offerSeconds) : nil)
        if let activity = run.activity {
            let words = AlertConfiguration(title: "\(TalkWords.title(phase))", body: "\(TalkWords.detail(phase))", sound: .default)
            await activity.update(content, alertConfiguration: alert ? words : nil)
        } else if ActivityAuthorizationInfo().areActivitiesEnabled {
            run.activity = try? Activity.request(attributes: TalkActivityAttributes(), content: content, pushType: nil)
        }
        return run.activity != nil || onScreen
    }

    /// -AutarkTalkDemo <phase>: a sample for the simulator's pictures; nothing is recorded.
    func demo(_ phase: TalkPhase) {
        let run = Run()
        current = run
        Task { await endActivities(besides: nil); await show(run, phase) }
    }

    /// It did not start: what is missing, or the offer to tap.
    private func stopped(_ run: Run, _ phase: TalkPhase) async throws {
        if phase == .tap { UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: TalkCenter.offeredKey) }
        let shown = await show(run, phase, alert: !onScreen)
        if phase != .tap { await finish(run, phase) } else { clearLater(run) }
        if !shown { throw AutarkError(TalkWords.title(phase) + ". " + TalkWords.detail(phase)) }
    }

    /// The last state: a moment in the island, then only on the Lock Screen for as long as it helps. nil: it goes at once.
    private func finish(_ run: Run, _ phase: TalkPhase?) async {
        guard let phase = phase else {
            if run === current { state = nil }
            await run.activity?.end(nil, dismissalPolicy: .immediate)
            return
        }
        await show(run, phase)
        clearLater(run)
        guard let activity = run.activity else { return }
        try? await Task.sleep(nanoseconds: 2_500_000_000)
        let stays: TimeInterval = phase == .kept ? 4 * 3600 : phase == .consent || phase == .mic ? 600 : 6
        await activity.end(ActivityContent(state: .init(phase: phase, since: Date()), staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(stays)))
    }

    /// The app's own bar goes after a few seconds.
    private func clearLater(_ run: Run) {
        Task {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if run === current, !listening { state = nil }
        }
    }

    private func endActivities(besides run: Run?) async {
        for old in Activity<TalkActivityAttributes>.activities where old.id != run?.activity?.id { await old.end(nil, dismissalPolicy: .immediate) }
    }

    /// The time iOS gives after the recording (about 30 seconds). When it runs out, `onEnd` says so before the app sleeps.
    @MainActor
    private final class Hold {
        private var id = UIBackgroundTaskIdentifier.invalid
        private(set) var ended = false
        var onEnd: (() async -> Void)?

        init() {
            id = UIApplication.shared.beginBackgroundTask(withName: "autark-talk") { [weak self] in
                MainActor.assumeIsolated {
                    guard let self = self else { return }
                    self.ended = true
                    Task { await self.onEnd?(); self.release() }
                }
            }
        }

        func release() {
            if id != .invalid { UIApplication.shared.endBackgroundTask(id); id = .invalid }
        }
    }
}
