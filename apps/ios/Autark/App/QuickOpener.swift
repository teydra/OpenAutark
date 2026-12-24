// Owns: opening what an AI named on this iPhone (Core/QuickOpen says what that is) with Apple's public calls, and which settings pages
// this iOS version lets an app open.
// iOS lets an app open something only while that app is in front, and Autark is behind as soon as it has: the reply is sent under a
// background task, and the next open needs the person to come back to Autark.
// Never: uses a private settings link, or asks whether an app is installed – it tries, and says when nothing took the link.
import Accessibility
import AuthenticationServices
import UIKit
import UserNotifications
import AutarkCore

enum QuickOpener {
    static let behind = "Autark is not in front on this iPhone, and iOS lets an app open something only while it is. The person opens Autark, then this works."
    static let covered = "Something lies over Autark on this iPhone, such as a question from iOS or the notifications. Once it is gone, this works."
    static let missing = "Nothing opened: this app is not on this iPhone, or its links are set to open in the browser."
    /// iOS asks the person before it opens another app by its scheme, and tells an app the same for their Cancel as for a missing app.
    static let missingOrRefused = "Nothing opened: this app is not on this iPhone, or the person said no when iOS asked them."
    static let noAddress = "Nothing opened: iOS did not take this address."
    static let noPage = "iOS did not open that settings page."
    /// iOS gives an app its notifications page only once the person was asked, and says nothing when it opens Settings without the page.
    static let notAsked = "Autark has not asked for notifications on this iPhone yet, so iOS has no page for them. The person turns them on in Autark first."

    /// The settings pages this iOS version opens for an app.
    static var pages: Set<QuickOpen.Page> {
        var out: Set<QuickOpen.Page> = [.autark, .notifications, .passwords, .verificationCodes]
        if #available(iOS 18.0, *) { out.insert(.personalVoice) }
        if #available(iOS 18.2, *) { out.insert(.callAudio) }
        if #available(iOS 18.3, *) { out.insert(.defaultApps) }
        if #available(iOS 26.0, *) { out.formUnion([.assistiveTouch, .assistiveTouchDevices, .dwellControl]) }
        return out
    }

    /// One opening. Autark goes behind while it runs: without the background task iOS may suspend it before the PC has its answer. iOS calls
    /// back only once the other app is up, which can take longer than the PC waits; Autark being behind for a moment says the same earlier –
    /// unless iOS may ask first (`asks`): then the person can also have left with the question open, so iOS gets longer and the reply says it.
    /// Back in Autark by then they can still answer it: iOS's own word ends the opening, or the PC's wait (openMs).
    @MainActor
    private final class Opening {
        private var done: ((PhoneUseResponder.Outcome) -> Void)?
        private var task = UIBackgroundTaskIdentifier.invalid
        private var watch: NSObjectProtocol?

        init(asks: Bool, _ done: @escaping (PhoneUseResponder.Outcome) -> Void) {
            self.done = done
            task = UIApplication.shared.beginBackgroundTask(withName: "autark-quick-open") { [weak self] in MainActor.assumeIsolated { self?.release() } }
            watch = NotificationCenter.default.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { [weak self] _ in
                DispatchQueue.main.asyncAfter(deadline: .now() + (asks ? 4 : 1.5)) { MainActor.assumeIsolated { self?.wentBehind(asks) } }
            }
        }

        private func wentBehind(_ asks: Bool) {
            if asks, UIApplication.shared.applicationState != .background { return }
            finish(asks ? .left : .opened)
        }

        func finish(_ outcome: PhoneUseResponder.Outcome) {
            guard let tell = done else { return }
            done = nil
            if let watch = watch { NotificationCenter.default.removeObserver(watch) }
            watch = nil
            tell(outcome)
            DispatchQueue.main.asyncAfter(deadline: .now() + 3) { MainActor.assumeIsolated { self.release() } }
        }

        private func release() {
            guard task != .invalid else { return }
            UIApplication.shared.endBackgroundTask(task)
            task = .invalid
        }
    }

    /// `done` hears what came of it (on the main thread, once).
    @MainActor
    static func open(_ target: QuickOpen.Target, done: @escaping (PhoneUseResponder.Outcome) -> Void) {
        let state = UIApplication.shared.applicationState
        guard state == .active else { done(.no(state == .inactive ? covered : behind)); return }
        var asks = false
        if case .scheme = target.way { asks = true }
        let opening = Opening(asks: asks, done)
        let finish: @MainActor (String?) -> Void = { problem in opening.finish(problem.map(PhoneUseResponder.Outcome.no) ?? .opened) }
        switch target.way {
        case .universal(let url): link(url, only: true, else: missing, finish)
        case .scheme(let url): link(url, else: missingOrRefused, finish)
        case .web(let url): link(url, else: noAddress, finish)
        case .page(let page): settings(page, finish)
        }
    }

    /// `finish` hears nil when it opened, else `problem`.
    @MainActor
    private static func link(_ url: URL?, only: Bool = false, else problem: String, _ finish: @escaping @MainActor (String?) -> Void) {
        guard let url = url else { finish(problem); return }
        UIApplication.shared.open(url, options: only ? [.universalLinksOnly: true] : [:]) { opened in
            onMain { finish(opened ? nil : problem) }
        }
    }

    @MainActor
    private static func settings(_ page: QuickOpen.Page, _ finish: @escaping @MainActor (String?) -> Void) {
        let old = "This iPhone's iOS version does not open that settings page for an app."
        let ended: (Error?) -> Void = { error in
            let problem = error.map { "iOS did not open that settings page: \($0.localizedDescription)" }
            onMain { finish(problem) }
        }
        switch page {
        case .autark: link(URL(string: UIApplication.openSettingsURLString), else: noPage, finish)
        case .notifications:
            UNUserNotificationCenter.current().getNotificationSettings { now in
                let asked = now.authorizationStatus != .notDetermined
                onMain { if asked { link(URL(string: UIApplication.openNotificationSettingsURLString), else: noPage, finish) } else { finish(notAsked) } }
            }
        case .defaultApps:
            if #available(iOS 18.3, *) { link(URL(string: UIApplication.openDefaultApplicationsSettingsURLString), else: noPage, finish) } else { finish(old) }
        case .passwords: ASSettingsHelper.openCredentialProviderAppSettings { ended($0) }
        case .verificationCodes: ASSettingsHelper.openVerificationCodeAppSettings { ended($0) }
        case .personalVoice:
            if #available(iOS 18.0, *) { accessibility(.personalVoiceAllowAppsToRequestToUse, ended) } else { finish(old) }
        case .callAudio:
            if #available(iOS 18.2, *) { accessibility(.allowAppsToAddAudioToCalls, ended) } else { finish(old) }
        case .assistiveTouch:
            if #available(iOS 26.0, *) { accessibility(.assistiveTouch, ended) } else { finish(old) }
        case .assistiveTouchDevices:
            if #available(iOS 26.0, *) { accessibility(.assistiveTouchDevices, ended) } else { finish(old) }
        case .dwellControl:
            if #available(iOS 26.0, *) { accessibility(.dwellControl, ended) } else { finish(old) }
        }
    }

    @available(iOS 18.0, *)
    @MainActor
    private static func accessibility(_ feature: AccessibilitySettings.Feature, _ ended: @escaping (Error?) -> Void) {
        Task { @MainActor in
            do { try await AccessibilitySettings.openSettings(for: feature); ended(nil) } catch { ended(error) }
        }
    }

    #if DEBUG
    private static var demo: PhoneUseResponder?
    /// What an earlier start of the app had left on the Lock Screen when the demo's run began: the state of each activity.
    private static var found = [String]()

    /// A check without a PC (launch argument -AutarkQuickOpen <entry id or web address>): the same step a PC sends, through the same responder; its
    /// answer is written to `path` for the UI test that asked, and beside it (.live), until none runs any more: how many activities ran when it
    /// came, how many run now, the seconds since, the background time iOS had left for the app while one ran, and how many the Lock Screen still
    /// had from before the run, with their states. No `done` follows, as when the PC is gone.
    /// `keeps`: what an earlier start of the app left on the Lock Screen is still there when this run begins.
    @MainActor
    static func runDemo(_ id: String, reply path: String?, keeps: Bool) {
        guard UIApplication.shared.applicationState == .active else {
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.3) { MainActor.assumeIsolated { runDemo(id, reply: path, keeps: keeps) } }
            return
        }
        let responder = PhoneUseResponder()
        demo = responder
        wire(responder)
        responder.onShow = { state in onMain { LiveController.shared.show(state) } }
        responder.onReply = { reply in
            guard let path = path, Json.str(reply, "id") == "demo" else { return }
            onMain {
                try? Json.write(reply).write(toFile: path, atomically: true, encoding: .utf8)
                follow(path + ".live", before: LiveController.shared.running, since: Date())
            }
        }
        let args: JSONObject = id.hasPrefix("http") ? ["url": id] : ["shortcut": ["id": id] as JSONObject]
        Task { @MainActor in
            if !keeps { await LiveController.shared.clear() } // an earlier case's activity outlives that start of the app
            found = LiveController.shared.shown
            responder.handle(PhoneUseResponder.Request(id: "demo", op: "open", args: args, job: "demo-" + UUID().uuidString, by: "Demo"))
        }
    }

    @MainActor
    private static func follow(_ path: String, before: Int, since: Date, last: Double = 9_999) {
        let now = LiveController.shared.running
        // Once none runs, the background time was given back and the number means something else: the one from just before stands.
        let left = now > 0 ? min(UIApplication.shared.backgroundTimeRemaining, 9_999) : last
        let line = String(format: "%d %d %.1f %.1f %d ", before, now, Date().timeIntervalSince(since), left, found.count) + found.joined(separator: ",")
        try? line.write(toFile: path, atomically: true, encoding: .utf8)
        guard now > 0 else { return }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { MainActor.assumeIsolated { follow(path, before: before, since: since, last: left) } }
    }
    #endif

    /// Gives a responder this phone's way to open things.
    static func wire(_ responder: PhoneUseResponder) {
        responder.pages = { pages }
        responder.onOpen = { target, done in onMain { open(target, done: done) } }
    }
}
