// Owns: the hand of this iPhone in the app – one HandDesk for every company on it (there is one control part), its port and secret in
// the keychain, its start by the link autark-control://start while Autark is in front, and that the PCs hear when it is ready.
// Never: decides about a step (HandDesk, RunnerHand, MoonOnHand), or opens the control part while the person has another app in front.
// Not in the App Store build, which has no control part.
#if !APP_STORE
import UIKit
import AutarkCore

@MainActor
final class HandCenter {
    static let shared = HandCenter()
    static let key = "phone-hand"
    static let start = URL(string: "autark-control://start")!

    private let desk: HandDesk
    private let links = Links()

    private init() {
        let store = KeychainStore()
        desk = HandDesk(kept: store.get(HandCenter.key), keep: { store.put(HandCenter.key, $0) }, launch: HandCenter.launch)
        let links = links
        desk.onReady = { _ in links.tell() }
        desk.onBusy = { busy in onMain { busy ? HandStay.shared.begin() : HandStay.shared.end() } }
        NotificationCenter.default.addObserver(forName: UIApplication.didBecomeActiveNotification, object: nil, queue: .main) { [desk] _ in desk.check() }
    }

    /// One company's phone use: its steps go to the hand, and its PCs hear whether there is one.
    func wire(_ answering: PhoneUseResponder, _ use: UseLink) {
        answering.hand = desk
        let desk = desk
        use.ready = { desk.ready }
        links.add(use)
        desk.check()
    }

    #if AUTARK_SIM_E2E && targetEnvironment(simulator)
    /// The simulator run's steps (HandProof), without a PC.
    func wire(_ answering: PhoneUseResponder) { answering.hand = desk }
    #endif

    /// The companies' links, asked from any thread.
    private final class Links: @unchecked Sendable {
        private struct Weak { weak var link: UseLink? }
        private let lock = NSLock()
        private var all = [Weak]()

        func add(_ link: UseLink) {
            lock.lock(); defer { lock.unlock() }
            all.removeAll { $0.link == nil || $0.link === link }
            all.append(Weak(link: link))
        }

        func tell() {
            lock.lock()
            let now = all.compactMap(\.link)
            lock.unlock()
            now.forEach { $0.readyChanged() }
        }
    }

    /// Opens the control part's app; false when it is not installed or Autark is not in front. Waits, so never on the main thread.
    nonisolated private static func launch() -> Bool {
        let done = DispatchSemaphore(value: 0)
        let answer = Answer()
        onMain {
            guard UIApplication.shared.applicationState == .active else { done.signal(); return }
            UIApplication.shared.open(start, options: [:]) { opened in
                answer.opened = opened
                done.signal()
            }
        }
        return done.wait(timeout: .now() + 10) == .success && answer.opened
    }

    private final class Answer: @unchecked Sendable { var opened = false }
}
#endif
