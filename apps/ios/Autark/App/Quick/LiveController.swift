// Owns: the one Live Activity "<agent> is using this phone" on this iPhone (ActivityKit) – started at the first LiveState of a PC run,
// updated with every change of the same run, ended a few seconds after `ended` (or replaced when another run begins) – and its push
// tokens: the push-to-start token (iOS 17.2+) and each activity's token go to the PC as phone.liveToken through LiveTokens, but only
// when this build has push (Info.plist AutarkPushEnabled; it needs the paid Apple account and the aps-environment entitlement, so it is
// off and the activity is local only). Activities the PC starts by push (part D2) are adopted, so their buttons and tokens work too.
// An activity the PC started by push while the app was not running is found again by its run (`job`) – at launch, when a line or
// question of that run arrives, and when the person's Pause / Stop went straight to the PC (mark): it is updated, never doubled.
// Without push the PC cannot take an activity off the Lock Screen while iOS has Autark suspended. So while one says "working" and Autark is
// behind something else, this holds iOS's background time and ends it when that runs out before the PC's `done` (Core/BehindWatch).
// Where Autark cannot do that either (the person closed it, or iOS gave it no turn), iOS marks the activity as old at its staleDate: it then
// says that there is no news (LiveState.seen), and goes when Autark is in front again.
// The launch argument -AutarkLiveDemo working|asking|buttons|paused|silent shows a sample (simulator screenshots, a first device check).
// Never: starts an activity the person switched off (ActivityAuthorizationInfo), or keeps one past its run.
import ActivityKit
import Foundation
import UIKit
import AutarkCore

@MainActor
final class LiveController {
    static let shared = LiveController()

    /// How long an ended activity stays on the Lock Screen.
    static let endedSeconds: TimeInterval = 8
    /// How long "working" stands without a new step. iOS seems to take no less: 45 s became 120 (Simulator, iOS 18 and 26, 24 Dec 2026).
    static let silentSeconds: TimeInterval = 120

    let pushEnabled = (Bundle.main.object(forInfoDictionaryKey: "AutarkPushEnabled") as? Bool) == true
    /// The PC's side of the tokens (AppModel sets it with the app's calls on the link, UseLink).
    var tokens: LiveTokens?
    /// The last ActivityKit failure (diagnostics, tests).
    private(set) var lastError: String?
    private var activity: Activity<AutarkAgentActivityAttributes>?
    /// The activities that are on their way out: a step right after the end starts a new one and does not write into these.
    private var ending = Set<String>()
    private var watching = false
    /// The activities whose push token is watched already (one watch each).
    private var tokenWatched = Set<String>()
    /// The activity Core/BehindWatch looks after (nil: none, or this build has push), and the background time held for it.
    private var watched: Activity<AutarkAgentActivityAttributes>?
    private var task = UIBackgroundTaskIdentifier.invalid
    /// Background time that close() still holds, until iOS has taken the activity off or wants the time back (expired).
    private var closing = Set<UIBackgroundTaskIdentifier>()
    private lazy var behindWatch = BehindWatch(
        behind: UIApplication.shared.applicationState == .background,
        after: { ms, work in DispatchQueue.main.asyncAfter(deadline: .now() + .milliseconds(ms)) { work() } },
        remaining: { UIApplication.shared.backgroundTimeRemaining },
        hold: { [unowned self] in self.hold() },
        release: { [unowned self] in self.release() },
        close: { [unowned self] in self.close() })

    private init() {
        for (name, behind) in [(UIApplication.didEnterBackgroundNotification, true), (UIApplication.willEnterForegroundNotification, false), (UIApplication.didBecomeActiveNotification, false)] {
            NotificationCenter.default.addObserver(forName: name, object: nil, queue: .main) { [weak self] _ in
                MainActor.assumeIsolated {
                    self?.behindWatch.set(behind: behind)
                    if !behind { self?.dropSilent(own: name == UIApplication.willEnterForegroundNotification) }
                }
            }
        }
        if UIApplication.shared.applicationState == .active { dropSilent(own: false) }
    }

    /// Autark is in front: an activity that says "no news" goes; the run's next step shows a new one. `own`: also the one of this start of the app –
    /// not when Autark was never away (the person only looked at the notifications), for its run may still be on. An activity that was told to go and
    /// still stands is told again: its first end can get lost when iOS suspends Autark meanwhile.
    private func dropSilent(own: Bool) {
        guard !pushEnabled else { return }
        for old in Activity<AutarkAgentActivityAttributes>.activities where old.activityState == .stale && (own || old.id != activity?.id) {
            ending.insert(old.id)
            if old.id == activity?.id { activity = nil; report(nil, working: false) }
            Task { await old.end(nil, dismissalPolicy: .immediate) }
        }
    }

    /// Only "working" gets old, and only without push: with push the PC reaches the activity itself.
    private func content(_ state: LiveState) -> ActivityContent<LiveState> {
        ActivityContent(state: state, staleDate: !pushEnabled && state.state == .working ? Date().addingTimeInterval(LiveController.silentSeconds) : nil)
    }

    /// Shows `state`: updates the run's activity, starts one for a new run, ends it after `ended`.
    func show(_ state: LiveState) {
        if state.state == .ended { end(state); return }
        if let current = running(job: state.job) {
            endOthers(than: current.id)
            if activity?.id != current.id { activity = current; watchToken(current) } // started by push: adopted, not doubled
            let fresh = content(state)
            Task { await current.update(fresh) }
            report(current, working: state.state == .working)
            return
        }
        report(nil, working: false)
        endOthers(than: nil)
        activity = nil
        guard ActivityAuthorizationInfo().areActivitiesEnabled else { lastError = "Live Activities are off for Autark."; return }
        do {
            let next = try Activity.request(attributes: AutarkAgentActivityAttributes(device: UIDevice.current.name),
                                            content: content(state),
                                            pushType: pushEnabled ? .token : nil)
            activity = next
            lastError = nil
            watchToken(next)
            report(next, working: state.state == .working)
        } catch {
            lastError = error.localizedDescription
        }
    }

    /// One phone, one activity: every other one that still runs goes at once. Without push also one that an earlier start of the app left there:
    /// nothing else would end it, and its buttons would take the watch off the run that is on. With push the PC ends those it started.
    /// Retry an end if the old activity still stands. Leave a finished activity its few seconds to say goodbye.
    private func endOthers(than kept: String?) {
        let shown = pushEnabled ? [activity].compactMap { $0 } : Activity<AutarkAgentActivityAttributes>.activities
        for old in shown where old.id != kept && LiveController.stands(old) {
            ending.insert(old.id)
            Task { @MainActor in
                guard LiveController.stands(old) else { return }
                await old.end(nil, dismissalPolicy: .immediate)
            }
        }
    }

    /// The run is over: the activity shows `state` (ended) and goes a few seconds later; its token is withdrawn on the PC.
    func end(_ state: LiveState) {
        report(nil, working: false)
        guard let current = running(job: state.job) ?? activity else { return }
        if activity?.id == current.id { activity = nil }
        ending.insert(current.id)
        let job = current.content.state.job
        Task { await current.end(ActivityContent(state: state, staleDate: nil), dismissalPolicy: .after(Date().addingTimeInterval(LiveController.endedSeconds))) }
        if pushEnabled { tokens?.activity(job: job, token: nil) }
    }

    /// Pause / Continue / Stop that went straight to the PC (the responder did not know the run: the PC started this activity by push):
    /// the activity shows it – paused, working again, or ended and gone a few seconds later.
    func mark(job: String, action: String) {
        guard let current = running(job: job) else { return }
        var next = current.content.state
        next.at = Clock.nowMs()
        switch action {
        case "pause": next.state = .paused
        case "continue": next.state = .working
        default:
            next.state = .ended
            next.ask = false
            next.buttons = []
            end(next)
            return
        }
        if next.ask { return } // a question keeps its buttons; Pause and Continue are not on it
        let fresh = content(next)
        Task { await current.update(fresh) }
        report(current, working: next.state == .working)
    }

    /// Tells the watch what the Lock Screen says now. With push the PC ends the activity itself (watchPush).
    private func report(_ shown: Activity<AutarkAgentActivityAttributes>?, working: Bool) {
        guard !pushEnabled else { return }
        watched = shown
        behindWatch.set(working: working)
    }

    private func hold() -> Bool {
        task = UIApplication.shared.beginBackgroundTask(withName: "autark-live") { [weak self] in MainActor.assumeIsolated { self?.expired() } }
        return task != .invalid
    }

    /// Gives the background time back, a moment later: what was just written to the activity gets through first.
    private func release() {
        let held = task
        task = .invalid
        guard held != .invalid else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { MainActor.assumeIsolated { UIApplication.shared.endBackgroundTask(held) } }
    }

    /// iOS wants the time back and gets it a second later. Also what close() holds, from before or from just now: ending the activity can hang, and
    /// iOS closes an app that keeps its background time.
    private func expired() {
        behindWatch.limit()
        release()
        let late = closing
        DispatchQueue.main.asyncAfter(deadline: .now() + 1) { MainActor.assumeIsolated { late.forEach { self.closed($0) } } }
    }

    private func closed(_ held: UIBackgroundTaskIdentifier) {
        if closing.remove(held) != nil { UIApplication.shared.endBackgroundTask(held) }
    }

    /// iOS is about to suspend Autark and no `done` came: the activity goes at once. It does not say "ended" – the run may still go on, and its
    /// next step shows it again once Autark is in front.
    private func close() {
        guard let gone = watched else { release(); return }
        watched = nil
        if activity?.id == gone.id { activity = nil }
        ending.insert(gone.id)
        let held = task
        task = .invalid
        if held != .invalid { closing.insert(held) }
        Task { @MainActor in
            await gone.end(nil, dismissalPolicy: .immediate)
            self.closed(held)
        }
    }

    /// Ends every activity of Autark, also those of an earlier start of the app.
    func clear() async {
        report(nil, working: false)
        for old in Activity<AutarkAgentActivityAttributes>.activities {
            ending.insert(old.id)
            await old.end(nil, dismissalPolicy: .immediate)
        }
        activity = nil
    }

    /// It stands for a run: working, asking or paused, also one that iOS marked as old – the next step makes it a working one again.
    private static func stands(_ one: Activity<AutarkAgentActivityAttributes>) -> Bool { one.activityState == .active || one.activityState == .stale }

    /// The running activity of the PC's run `job`: the app's own, or one the PC started by push (not adopted yet after a relaunch).
    private func running(job: String) -> Activity<AutarkAgentActivityAttributes>? {
        if let current = activity, LiveController.stands(current), current.content.state.job == job { return current }
        return Activity<AutarkAgentActivityAttributes>.activities.first { LiveController.stands($0) && !ending.contains($0.id) && $0.content.state.job == job }
    }

    #if DEBUG
    /// How many activities say that this phone is in use (QuickOpener.runDemo).
    var running: Int { Activity<AutarkAgentActivityAttributes>.activities.filter { LiveController.stands($0) }.count }
    /// The state of each one the Lock Screen may still show: also one that has ended and was not taken off.
    var shown: [String] { Activity<AutarkAgentActivityAttributes>.activities.filter { $0.activityState != .dismissed }.map { "\($0.activityState)" } }
    #endif

    /// The push-to-start token and activities the PC started by push (once, at launch; only with push).
    func watchPush() {
        guard pushEnabled, !watching else { return }
        watching = true
        // A push started an activity while the app was not running (or iOS relaunched it for a button): it is adopted, its token goes to the PC.
        if activity == nil, let started = Activity<AutarkAgentActivityAttributes>.activities.first(where: { $0.activityState == .active }) {
            activity = started
            watchToken(started)
        }
        if #available(iOS 17.2, *) {
            Task { @MainActor in
                for await data in Activity<AutarkAgentActivityAttributes>.pushToStartTokenUpdates { self.tokens?.start(token: Bytes(data)) }
            }
        }
        Task { @MainActor in
            for await started in Activity<AutarkAgentActivityAttributes>.activityUpdates where self.activity?.id != started.id {
                self.activity = started // a push started it: its buttons act on its run, its token goes to the PC
                self.watchToken(started)
            }
        }
    }

    private func watchToken(_ running: Activity<AutarkAgentActivityAttributes>) {
        guard pushEnabled, tokenWatched.insert(running.id).inserted else { return }
        Task { @MainActor in
            for await data in running.pushTokenUpdates { self.tokens?.activity(job: running.content.state.job, token: Bytes(data)) }
        }
    }

    /// -AutarkLiveDemo: ends every activity of Autark, then shows the sample `kind`; "two" starts a second run beside it, so the
    /// Dynamic Island shows its minimal view (iOS shows one activity compact and the other minimal). A sample has no run, so it stays
    /// ("working" says "no news" after two minutes, as a real one).
    func startDemo(_ kind: String) {
        Task { @MainActor in
            await self.clear()
            if kind == "two" {
                self.show(LiveController.demo("working"))
                _ = try? Activity.request(attributes: AutarkAgentActivityAttributes(device: UIDevice.current.name),
                                          content: ActivityContent(state: LiveState(job: "run_demo_2", by: "Mika", line: "Prüft den Kalender", state: .working, at: Clock.nowMs()), staleDate: nil),
                                          pushType: nil)
            } else {
                self.show(LiveController.demo(kind))
            }
            self.report(nil, working: false)
        }
    }

    /// The sample of -AutarkLiveDemo: what the AI's question, its line or a pause look like.
    static func demo(_ kind: String, now: Int64 = Clock.nowMs()) -> LiveState {
        switch kind {
        case "asking": return LiveState(job: "run_demo", by: "Juri", line: "Darf ich die Mail an Konrad jetzt senden?", ask: true, buttons: [SayChoices.yes], state: .asking, at: now)
        case "buttons": return LiveState(job: "run_demo", by: "Juri", line: "Welchen Termin soll ich nehmen?", ask: true, buttons: ["Mo 9:00", "Di 14:30", "Später"], state: .asking, at: now)
        case "paused": return LiveState(job: "run_demo", by: "Juri", line: "Öffne Einstellungen › WLAN", state: .paused, at: now)
        case "silent": return demo("working", now: now).seen(stale: true)
        case "ended": return LiveState(job: "run_demo", by: "Juri", line: "Fertig – WLAN ist eingerichtet.", state: .ended, at: now)
        default: return LiveState(job: "run_demo", by: "Juri", line: "Öffne Einstellungen › WLAN", state: .working, at: now)
        }
    }
}
