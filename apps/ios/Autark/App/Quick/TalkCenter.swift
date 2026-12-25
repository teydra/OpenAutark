// Owns: one spoken request from "Hey Autark" to the PC – what must be there first (a company, consent, the microphone permission), the
// recording (TalkMic), its end by silence, Done or Discard (SpeechEnd), its signs, and the way out through VoiceInbox: at once, or when
// Autark is opened next. While the setup guide is open (TalkGuide) a recording only proves that it works and is deleted.
// iOS often refuses the microphone while the app is still in the background (once already 21 seconds after it was left), and nothing
// tells beforehand. Nobody has to touch the iPhone then: unlocked, the action brings Autark to the front and records there; locked, or
// where that fails, Siri asks for the request and Autark gets the words (`Ways`). Only when that fails too it offers "Tap to talk".
// The recording is the first way because it keeps the voice, any language and a mix of them; Siri writes in its own one.
// The signs: a tone at the start and at every end, and in sight the Live Activity, or the app's own bar, or – iOS refuses a Live
// Activity while Autark is closed – a notice (Notifier.talk). The offer to tap is a notice first, because a new Live Activity is silent.
// A refused sign never stops a recording that runs. "Listening" shows only after real sound arrived. If nothing was recorded and nothing
// can be shown, the action fails with that sentence.
// Never: sends past VoiceInbox's rule, or records for a company that is not there.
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
    static let offerSeconds = TalkLook.offerSeconds
    /// Of two activities of one app iOS shows the more relevant one in the island, and of equal ones the older: without this, an agent
    /// at work on this iPhone (LiveController, 0) would hide "Listening" with its Done and Discard. Once it is over, it is 0 again.
    static let relevance = 100.0

    /// What the action that iOS runs can still do once the microphone was refused. Both work only from inside its `perform()`; nil: not
    /// here (a tap, an older iOS).
    struct Ways {
        /// iOS shows Autark, without a question.
        var front: (@MainActor () async throws -> Void)?
        /// Siri, or the Shortcuts app, asks what Autark should do and returns the answer.
        var ask: (@MainActor () async throws -> String?)?
    }

    /// The iPhone as this sees it; a test puts its own answers in.
    @MainActor
    struct Phone {
        var place: @MainActor () -> UIApplication.State = { UIApplication.shared.applicationState }
        var allowed: @MainActor () -> Bool = { TalkMic.allowed }
        /// Always false on an iPhone without a passcode, and for about ten seconds after it was locked.
        var locked: @MainActor () -> Bool = { Lab.has("passcode") ? Lab.isLocked : !UIApplication.shared.isProtectedDataAvailable }
        var mic: @MainActor () -> TalkMic = { TalkMic() }
        /// nil or an error: iOS shows no Live Activity.
        var activity: @MainActor (ActivityContent<TalkActivityAttributes.ContentState>) throws -> Activity<TalkActivityAttributes>? = { content in
            guard ActivityAuthorizationInfo().areActivitiesEnabled else { return nil }
            return try Activity.request(attributes: TalkActivityAttributes(), content: content, pushType: nil)
        }
        var model: @MainActor () -> AppModel = { AppModel.shared }
        init() {}
    }

    /// One request, with its Live Activity.
    private final class Run {
        /// The setup guide was open when it began: it only proves that it works. Decided once, so that closing the guide sends nothing.
        let isTry: Bool
        var company: String?
        var activity: Activity<TalkActivityAttributes>?
        /// What it showed last, and whether a notice shows it.
        var shown: TalkActivityAttributes.ContentState?
        var hasNotice = false
        /// iOS showed no Live Activity because Autark was not in front: it is asked for again once it is.
        var wantsActivity = false
        /// Done (true) or Discard (false) was tapped.
        var stop: Bool?
        init(isTry: Bool = false) { self.isTry = isTry }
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
    /// From the call until the microphone is off again.
    private var listening = false
    /// On their way to the PC.
    private var delivering: [Run] = []
    /// A tap is on its way to a recording.
    private var tapping = false
    /// A sample for the pictures is shown: coming to the front does not clear it away as something old.
    private var sample = false
    private let phone: Phone

    init(folder: URL? = nil, phone: Phone? = nil) {
        self.phone = phone ?? Phone()
        let base = FileManager.default.urls(for: .applicationSupportDirectory, in: .userDomainMask).first ?? URL(fileURLWithPath: NSTemporaryDirectory())
        box = VoiceInbox(folder: folder ?? base.appendingPathComponent("HeyAutark", isDirectory: true))
    }

    private var inFront: Bool { phone.place() == .active }
    /// Also while Siri lies over the app.
    private var onScreen: Bool { phone.place() != .background }

    // MARK: one request

    /// "Hey Autark". Throws only when nothing was recorded and it could not show that: iOS then says the sentence.
    func talk(_ ways: Ways = Ways()) async throws {
        if listening { return } // said again while it listens: it goes on
        listening = true
        let run = Run(isTry: guideOpen && onScreen)
        current = run
        heard = nil
        let model = phone.model()
        model.ensureStarted() // the way to the PC opens while the person speaks
        await endActivities(besides: run)
        if let missing = await missing(model) { listening = false; return try await stopped(run, missing) }
        run.company = model.companies.currentId
        let made: (take: VoiceInbox.Take, sound: URL)
        do {
            // what is written while the iPhone is locked stays closed until its unlock, unless the person lets it go out then.
            // A try belongs to no company, so it can never go out, even if iOS closes the app in the middle of it.
            made = try box.begin(consent: model.aiConsent, company: run.isTry ? nil : run.company, locked: phone.locked(), readableLocked: sendsLocked)
        } catch {
            listening = false
            await finish(run, .nothing)
            throw error
        }
        let mic = phone.mic()
        if await mic.start(made.sound) { return await record(run, made.take, mic) }
        // from here on the microphone is off: said again, a new request begins, because an answer to the old one may never come
        listening = false
        if !run.isTry {
            if let front = ways.front, !onScreen, !phone.locked() {
                if let second = await comeToFront(run, front, made.sound) { return await record(run, made.take, second) }
                guard run === current else { return box.drop(made.take) }
            }
            if let ask = ways.ask { return try await written(run, made.take, ask) }
        }
        box.drop(made.take)
        if onScreen { // away from the app the notice brings the tone
            mic.play(.tap)
            try? await Task.sleep(nanoseconds: 450_000_000)
            mic.close()
        }
        try await stopped(run, .tap)
    }

    private func record(_ run: Run, _ take: VoiceInbox.Take, _ mic: TalkMic) async {
        await show(run, .listening)
        let listener = Task { await self.listen(run, take, mic) }
        if TalkCenter.actionWaitsForTheEnd { await listener.value }
    }

    /// Autark comes to the front and the microphone goes on there; nil: iOS did not bring it, refused again, or a newer request began.
    private func comeToFront(_ run: Run, _ front: @MainActor () async throws -> Void, _ sound: URL) async -> TalkMic? {
        if guideOpen { phone.model().closeHeyAutark() } // left open, it would say that this request is not sent
        do { try await front() } catch {
            Lab.log("Talk to Autark: iOS did not bring Autark to the front: %@", "\(error)")
            return nil
        }
        for _ in 0..<30 where !onScreen { try? await Task.sleep(nanoseconds: 100_000_000) }
        for last in [false, true] {
            if last { for _ in 0..<20 where !inFront { try? await Task.sleep(nanoseconds: 100_000_000) } } // until Siri went away
            guard onScreen, run === current, !listening else { return nil }
            listening = true
            let mic = phone.mic()
            if await mic.start(sound) { return mic }
            listening = false
        }
        return nil
    }

    /// Siri asks and Autark gets the words: the same request, with the same rule for a locked iPhone. Cancel and an empty answer send
    /// nothing. Returns as soon as the words are kept, so that Siri is done.
    private func written(_ run: Run, _ take: VoiceInbox.Take, _ ask: @MainActor () async throws -> String?) async throws {
        var words = ""
        do { words = try await ask()?.trimmingCharacters(in: .whitespacesAndNewlines) ?? "" } catch {
            Lab.log("Talk to Autark: no answer from Siri: %@", "\(error)")
            if !(error is CancellationError), !Task.isCancelled {
                box.drop(take)
                if run === current { try await stopped(run, .tap) }
                return
            }
        }
        // the company may have been forgotten while Siri waited for the answer
        guard !words.isEmpty, phone.model().companies.pairing(take.company) != nil else {
            box.drop(take)
            if run === current {
                await show(run, .nothing)
                Task { await leave(run, .nothing) }
            }
            return
        }
        do { try box.finish(take, words: words) } catch {
            box.drop(take)
            throw AutarkError(TalkWords.notKept())
        }
        let waits = !VoiceInbox.mayGo(take, .linked, alsoWhileLocked: sendsLocked)
        let hold = Hold() // when the action returns, iOS would stop the app
        await show(run, waits ? .kept : .sending, alert: waits)
        Task { await pass(run, take, waits: waits, hold) }
    }

    /// What has to be there before the microphone may go on. The permission is asked here because iOS does not refuse without it: it
    /// "records" pure silence.
    func missing(_ model: AppModel) async -> TalkPhase? {
        guard model.companies.currentPaired != nil else { return .company }
        guard model.aiConsent.agreed else { model.askAiConsent(); return .consent }
        if model.voiceLive { return .call }
#if !APP_STORE
        if model.dictating { return .call }
#endif
        if phone.allowed() { return nil }
        guard inFront, !TalkMic.refused else { return .mic }
        return await TalkMic.ask() ? nil : .mic
    }

    private func listen(_ run: Run, _ take: VoiceInbox.Take, _ mic: TalkMic) async {
        mic.play(.speak)
        let begun = mic.time + TalkMic.Tone.speak.seconds + 0.15 // the tone itself is no voice
        let started = ProcessInfo.processInfo.systemUptime
        var end = SpeechEnd()
        var verdict = SpeechEnd.Verdict.goOn
        while verdict == .goOn, run.stop == nil {
            try? await Task.sleep(nanoseconds: 100_000_000)
            // iOS allows a Live Activity only once the app is in front (Siri went away, or Autark was opened): then Done and Discard are
            // there also when the person locks the iPhone while speaking
            if run.wantsActivity, inFront { await show(run, .listening) }
            // iOS ended it (a phone call came in), or the recorder's clock stands still: the microphone never stays on for that
            guard mic.isRecording, ProcessInfo.processInfo.systemUptime - started < TalkMic.longest else { verdict = end.spoke ? .finished : .nothingSaid; break }
            let time = mic.time - begun
            if time > 0 { verdict = end.hear(Lab.level(mic.level, at: time), at: time) }
        }
        let length = mic.time
        mic.stop()
        let seconds = Int(length.rounded())
        Lab.heard(length)
        // Done right after the tone, before a word, is nothing too
        let nothing = verdict == .nothingSaid || (run.stop == true && !end.spoke && length - begun < 1)
        let discarded = run.stop == false
        let waits = !VoiceInbox.mayGo(take, .linked, alsoWhileLocked: sendsLocked)
        if discarded || nothing || run.isTry { box.drop(take) } else { box.finish(take, seconds: seconds) }
        if discarded {
            mic.close()
            listening = false
            await finish(run, nil)
            return
        }
        // the background time starts before the tone: without the microphone iOS would stop the app
        let hold = Hold()
        mic.play(nothing ? .nothing : waits && !run.isTry ? .kept : .heard)
        if nothing || !run.isTry { await show(run, nothing ? .nothing : waits ? .kept : .sending) }
        try? await Task.sleep(nanoseconds: 450_000_000)
        mic.close()
        listening = false
        if nothing {
            await leave(run, .nothing)
        } else if run.isTry {
            heard = max(1, seconds)
            await finish(run, nil)
        } else {
            return await pass(run, take, waits: waits, hold)
        }
        hold.release()
    }

    /// The request is whole and kept, and `.kept` or `.sending` shows it: it goes, or it waits until Autark is opened.
    private func pass(_ run: Run, _ take: VoiceInbox.Take, waits: Bool, _ hold: Hold) async {
        if waits {
            refresh()
            hold.onEnd = { [weak self] in await self?.leave(run, .kept, atOnce: true) }
            if inFront { opened(phone.model()) } // Autark was opened meanwhile
            if !hold.ended { await leave(run, .kept) }
        } else {
            // the person takes it as sent: that it waits after all has to be noticed
            hold.onEnd = { [weak self] in await self?.finish(run, .kept, alert: true, atOnce: true) }
            delivering.append(run)
            let went = await deliver(take)
            delivering.removeAll { $0 === run }
            refresh()
            if !hold.ended { await finish(run, went ? .sent : .kept, alert: !went) }
            if !went, inFront { opened(phone.model()) }
        }
        hold.release()
    }

    /// The request to the PC, if one answers in time; true when it is there.
    private func deliver(_ take: VoiceInbox.Take) async -> Bool {
        guard let link = try? await QuickCenter.caller() else { return !box.has(take) }
        let model = phone.model()
        // the person may have changed the company while this waited for the link: it stays until its own is in front again
        guard let company = take.company, model.useLink === link, model.companies.currentId == company else { return !box.has(take) }
        let box = self.box, consent = model.aiConsent, also = sendsLocked
        await Task.detached { _ = box.send(link, .linked, consent: consent, company: company, alsoWhileLocked: also) }.value
        return !box.has(take)
    }

    /// Done (keep) or Discard, from the Live Activity or the app's bar.
    func stop(keep: Bool) { if listening { current?.stop = keep } }

    // MARK: what waits

    func refresh() { waiting = box.waiting().filter { $0.company != nil } }

    /// A device answered, or – `opened` – the person has Autark open: what may go now goes.
    func sendWaiting(_ model: AppModel, opened: Bool? = nil) {
        refresh()
        guard !waiting.isEmpty, model.aiConsent.agreed, let link = model.useLink, link.isLinked, let company = model.companies.currentId else { return }
        let box = self.box, consent = model.aiConsent, also = sendsLocked, front = opened ?? inFront
        spawn("autark-voice-inbox") { [weak self, weak model] in
            let went = box.send(link, front ? .opened : .linked, consent: consent, company: company, alsoWhileLocked: also)
            onMain {
                guard let self = self else { return }
                self.refresh()
                if went.isEmpty { return }
                model?.quickNote = TalkWords.german ? "Was du gesagt hast, ist jetzt bei Autark." : "Sent what you said to Autark."
                self.clearOld()
            }
        }
    }

    /// The person tapped Send: it goes, or the page says why not.
    func sendNow(_ model: AppModel) {
        guard model.aiConsent.agreed else { model.askAiConsent(); return }
        if model.useLink?.isLinked != true {
            model.quickNote = TalkWords.german ? "Gerade antwortet kein Gerät der Firma. Es geht raus, sobald eins antwortet." : "No device of the company answers right now. It goes as soon as one does."
        }
        sendWaiting(model, opened: true)
    }

    func delete(_ take: VoiceInbox.Take) { box.drop(take); refresh() }

    /// The company is gone from this iPhone: what was meant for it goes too, also what is being spoken.
    func forget(company: String) {
        if listening, current?.company == company { current?.stop = false }
        box.forget(company: company)
        refresh()
    }

    func opened(_ model: AppModel) {
        if !listening {
            box.tidy()
            for take in box.waiting() where take.company == nil { box.drop(take) } // a try that iOS broke off
        }
        sendWaiting(model, opened: true)
        clearOld()
    }

    /// What an earlier request left in sight goes once nothing waits any more, also when iOS closed the app in the middle of it.
    private func clearOld() {
        guard waiting.isEmpty, !sample else { return }
        Task {
            guard !listening, delivering.isEmpty else { return }
            await endActivities(besides: nil)
        }
    }

    // MARK: tap to talk

    /// autark://talk: counts only as the answer to an offer shown a moment ago, so no web page or app can start a recording with it.
    /// The offer is used up only once the recording begins: unlocking and a cold start take a while.
    func tapped() {
        let offered = UserDefaults.standard.double(forKey: TalkCenter.offeredKey)
        guard !tapping, TalkCenter.offerHolds(offered, now: Date().timeIntervalSince1970) else { return }
        tapping = true
        Task {
            defer { tapping = false }
            for _ in 0..<100 where !inFront { try? await Task.sleep(nanoseconds: 100_000_000) }
            guard inFront else { return }
            UserDefaults.standard.removeObject(forKey: TalkCenter.offeredKey)
            try? await talk()
        }
    }

    static func offerHolds(_ offered: Double, now: Double) -> Bool { offered > 0 && now >= offered && now - offered < offerSeconds }

    // MARK: showing it

    /// How long a state can still be true while nobody updates it (iOS closed the app): after that it shows `ContentState.seen`.
    static func holds(_ phase: TalkPhase) -> TimeInterval? {
        switch phase {
        case .listening: return TalkMic.longest + 10
        case .sending: return 60
        case .tap: return offerSeconds
        default: return nil
        }
    }

    /// Shows `phase` where iOS allows it: the Live Activity, the app's bar, else a notice. `alert`: it also makes itself heard.
    /// False: no sign could be shown.
    @discardableResult
    private func show(_ run: Run, _ phase: TalkPhase, alert: Bool = false) async -> Bool {
        let again = run.shown.flatMap { $0.phase == phase ? $0 : nil } // it counts on from when it began
        let next = again ?? TalkActivityAttributes.ContentState(phase: phase, since: Date())
        run.shown = next
        Lab.log("SHOWS \(phase.rawValue)\(alert ? " aloud" : "")")
        if run === current { state = next }
        if phase == .tap, !onScreen, run === current {
            TalkMic.layTapSound()
            if await phone.model().talkNotice(.tap, sound: true) { return true }
        }
        let content = ActivityContent(state: next, staleDate: TalkCenter.holds(phase).map { Date().addingTimeInterval($0) },
                                      relevanceScore: TalkCenter.relevance)
        let isNew = run.activity == nil
        if isNew {
            // known at this moment: Autark can come to the front while the notice below is still being laid out
            defer { run.wantsActivity = run.activity == nil && !inFront }
            do { run.activity = try phone.activity(content); Lab.log("SIGN Live Activity \(run.activity == nil ? "none" : "yes")") } catch { Lab.log("Talk to Autark: iOS shows no Live Activity: %@", "\(error)") }
        }
        if let activity = run.activity, alert || !isNew { // iOS lets only an update make itself heard, not the first showing
            let words = AlertConfiguration(title: "\(TalkWords.title(phase))", body: "\(TalkWords.detail(phase))", sound: .default)
            await activity.update(content, alertConfiguration: alert ? words : nil)
        }
        if run.activity != nil || onScreen {
            if run.hasNotice, run === current { // from before Autark was opened: it would go on saying "Listening"
                run.hasNotice = false
                await phone.model().talkNotice(nil)
            }
            return true
        }
        guard run === current else { return false } // one notice only: the newer request has it
        run.hasNotice = await phone.model().talkNotice(phase, sound: alert)
        Lab.log("SIGN notice \(run.hasNotice ? "yes" : "none")")
        return run.hasNotice
    }

    /// -AutarkTalkDemo <phase>: a sample for the simulator's pictures; nothing is recorded.
    func demo(_ phase: TalkPhase) {
        sample = true
        let run = Run()
        current = run
        Task {
            for _ in 0..<100 where !inFront { try? await Task.sleep(nanoseconds: 100_000_000) } // before that iOS refuses it
            await endActivities(besides: nil)
            await show(run, phase)
            NSLog("Talk to Autark: the sample %@ has %@", phase.rawValue, run.activity == nil ? "no Live Activity" : "its Live Activity")
        }
    }

    /// It did not start: what is missing, or the offer to tap.
    private func stopped(_ run: Run, _ phase: TalkPhase) async throws {
        if phase == .tap { UserDefaults.standard.set(Date().timeIntervalSince1970, forKey: TalkCenter.offeredKey) }
        guard await show(run, phase, alert: !onScreen) else {
            if run === current { state = nil }
            throw AutarkError(TalkWords.title(phase) + ". " + TalkWords.detail(phase))
        }
        guard phase == .tap else { return await leave(run, phase) }
        clearLater(run)
        guard let activity = run.activity else { return }
        // the offer stays in the island for as long as iOS lets the app run, then on the Lock Screen until it is over
        let until = Date().addingTimeInterval(TalkCenter.offerSeconds)
        let hold = Hold()
        let end = { await activity.end(nil, dismissalPolicy: .after(until)) }
        hold.onEnd = end
        Task {
            try? await Task.sleep(nanoseconds: 20_000_000_000)
            if !hold.ended { await end() }
            hold.release()
        }
    }

    /// The last state. nil: every sign goes at once.
    private func finish(_ run: Run, _ phase: TalkPhase?, alert: Bool = false, atOnce: Bool = false) async {
        guard let phase = phase else {
            await run.activity?.end(nil, dismissalPolicy: .immediate)
            if run === current { state = nil; await phone.model().talkNotice(nil) }
            return
        }
        await show(run, phase, alert: alert)
        await leave(run, phase, atOnce: atOnce)
    }

    /// The last state is in sight: a moment in the island, then only on the Lock Screen for as long as it helps. `atOnce`: iOS is about
    /// to stop the app.
    private func leave(_ run: Run, _ phase: TalkPhase, atOnce: Bool = false) async {
        clearLater(run)
        if !atOnce { try? await Task.sleep(nanoseconds: 2_500_000_000) }
        if let activity = run.activity {
            let stays: TimeInterval = phase == .kept ? 4 * 3600 : phase == .consent || phase == .mic || phase == .company ? 600 : 6
            await activity.end(ActivityContent(state: .init(phase: phase, since: Date()), staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(stays)))
        } else if phase == .sent, !atOnce {
            try? await Task.sleep(nanoseconds: 3_000_000_000)
            if run === current { await phone.model().talkNotice(nil) }
        }
    }

    /// The app's own bar goes after a few seconds.
    private func clearLater(_ run: Run) {
        Task {
            try? await Task.sleep(nanoseconds: 5_000_000_000)
            if run === current, !listening { state = nil }
        }
    }

    /// Takes away what older requests show, except those still on their way to the PC.
    private func endActivities(besides run: Run?) async {
        await phone.model().talkNotice(nil)
        // read only now: a tap may have begun a recording meanwhile
        let stay = ([run, listening ? current : nil].compactMap { $0 } + delivering).compactMap { $0.activity?.id }
        for old in Activity<TalkActivityAttributes>.activities where !stay.contains(old.id) { await old.end(nil, dismissalPolicy: .immediate) }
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
