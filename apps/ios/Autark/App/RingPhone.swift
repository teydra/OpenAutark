// What it is: an agent's call on this phone as iOS sees it. Apple's push (PushKit) wakes the app also when it is closed and the phone locked;
// the call screen is Apple's (CallKit). What a ring does in which state decides RingDesk, who rings finds RingSearch: here their steps are carried out.
// Owns: the provider and the push registry, both there before the launch ends (iOS may start the app for a push without any scene); the report
// of every push to CallKit before anything else (iOS ends an app that owes it, and later sends it no pushes); the time iOS gives behind; the half
// second tick while a ring is looked for; the phone's token for rings on its way to the devices.
// An answered call goes to the page: `.end` closes the CallKit call, `.open` opens the page's call once iOS has the sound back. Sound in the app
// itself would begin in provider(_:didActivate:) instead (RingDesk says what changes).
// Never: decides, reads anything out of a push (it is empty), waits for a device before a report, or touches AppModel before the phone was
// unlocked once: until then the keychain says nothing, and a model made from nothing would think this phone is in no company.
import AutarkCore
import AVFoundation
import CallKit
import PushKit
import UIKit

@MainActor
final class RingPhone: NSObject {
    /// Nil in the unit tests hosted by the app.
    private(set) static var shared: RingPhone?

    /// A call CallKit was told of and has not confirmed yet: what came meanwhile follows the confirmation.
    private struct Posting { var name: String?; var end: CXCallEndedReason? }

    private static let tickSeconds = 0.5
    /// The devices are asked at every fourth tick.
    private static let askEvery = 4

    /// The app's model, once it is there: its notices, and its short looks at the companies behind.
    weak var model: AppModel?

    private let provider: CXProvider
    private let registry = PKPushRegistry(queue: .main)
    private let token: RingToken
    private let search: RingSearch
    /// The network's steps, in order and off the main thread: a send may wait for a dead socket.
    private let queue = DispatchQueue(label: "autark-ring")
    private var desk = RingDesk()
    private var posting = [UUID: Posting]()
    private var companies: Set<String>?
    private var front: String?
    private var active = false
    private var timer: Timer?
    private var ticks = 0
    private var background = UIBackgroundTaskIdentifier.invalid

    /// At the launch (AppDelegate), once.
    static func begin() {
        if shared == nil { shared = RingPhone() }
        #if DEBUG
        shared?.demo(ProcessInfo.processInfo.arguments)
        #endif
    }

    private override init() {
        let settings = CXProviderConfiguration()
        settings.supportsVideo = true
        settings.maximumCallsPerCallGroup = 1
        settings.maximumCallGroups = 2 // a push while a call is shown is a call of its own for a moment
        settings.supportedHandleTypes = [.generic]
        settings.includesCallsInRecents = false // the list goes to iCloud and the person's other devices: an agent's name stays on this phone
        provider = CXProvider(configuration: settings)
        #if DEBUG
        token = RingToken(environment: .sandbox)
        #else
        token = RingToken(environment: .production)
        #endif
        search = RingSearch(connector: URLSessionConnector(), pairings: {
            let store = KeychainStore()
            guard store.readable else { return [] }
            let kept = Companies(store: store)
            let all = kept.ids.compactMap { id in kept.pairing(id).map { (id: id, paired: $0) } }
            onMain { RingPhone.shared?.belongs(Set(all.map { $0.id })) }
            return all
        }, heard: { list in onMain { RingPhone.shared?.heard(list) } })
        super.init()
        provider.setDelegate(self, queue: nil) // nil: the main queue
        registry.delegate = self
        registry.desiredPushTypes = [.voIP]
        let center = NotificationCenter.default
        center.addObserver(self, selector: #selector(cameToFront), name: UIApplication.didBecomeActiveNotification, object: nil)
        center.addObserver(self, selector: #selector(wentBehind), name: UIApplication.didEnterBackgroundNotification, object: nil)
    }

    // MARK: what happens

    /// Apple's push, and the launch argument that stands in for it; `done` once CallKit has the call.
    private func pushed(_ done: @escaping () -> Void) {
        companies = nil
        carryOut(desk.push(Clock.nowMs()), done)
        ask()
    }

    /// The companies this phone is in; the demo's ring comes from none of them.
    private func belongs(_ ids: Set<String>) {
        #if DEBUG
        if ProcessInfo.processInfo.arguments.contains("-AutarkRingDemo") { return }
        #endif
        companies = ids
    }

    private func heard(_ list: RingList) { carryOut(desk.heard(list, Clock.nowMs())) }

    @objc private func cameToFront() { active = true; seen() }
    @objc private func wentBehind() { active = false; seen() }
    private func seen() { carryOut(desk.seen(active: active, front: front, Clock.nowMs())) }

    private func tick() {
        ticks += 1
        carryOut(desk.tick(companies: companies, Clock.nowMs()))
        if timer != nil, ticks % RingPhone.askEvery == 0 { ask() }
    }

    // MARK: for the app's model

    /// A ring is looked for: one connection per company is all there may be.
    var busy: Bool { timer != nil }

    /// The company in front has its connection: its device hears the token there, and a ring is looked for there.
    func opened(_ company: String?, _ link: PhoneConnection) {
        front = company
        queue.async { [search, token] in search.use(company, link); token.tell(link) }
        seen()
    }

    func closed() {
        front = nil
        queue.async { [search] in search.use(nil, nil) }
        seen()
    }

    /// A short connection to a company behind: its device hears the token too.
    func tell(_ link: PhoneConnection) { queue.async { [token] in token.tell(link) } }

    /// A tapped notice's address; false when it is no ring's.
    func tapped(_ url: String) -> Bool {
        guard url.hasPrefix(RingPhone.address) else { return false }
        let parts = url.dropFirst(RingPhone.address.count).split(separator: "|").map(String.init)
        if parts.count == 2 { carryOut(desk.tapped(company: parts[0], callId: parts[1])) }
        return true
    }

    private static let address = "autark-ring:"
    static func noticeUrl(_ ring: LiveRing) -> String { address + ring.company + "|" + ring.callId }

    // MARK: the desk's steps

    private func carryOut(_ steps: [RingDesk.Step], _ done: (() -> Void)? = nil) {
        for step in steps {
            switch step {
            case .report(let id, let name): report(id, name, done)
            case .rename(let id, let name):
                if posting[id] != nil { posting[id]?.name = name } else { provider.reportCall(with: id, updated: RingPhone.look(name)) }
            case .end(let id, let end):
                LinkLog.write("ring: ends (\(end))")
                if posting[id] != nil { posting[id]?.end = RingPhone.reason(end) } else { provider.reportCall(with: id, endedAt: nil, reason: RingPhone.reason(end)) }
            case .decline(let ring):
                queue.async { [search] in
                    search.decline(ring) { taken in onMain { RingPhone.shared?.declineEnded(ring, taken) } }
                }
            case .open(let ring): AppModel.shared.openRing(ring) // the app is in front, so the phone is unlocked
            case .notice(let ring): model?.ringNotice(ring, shown: true)
            case .clearNotice(let ring): model?.ringNotice(ring, shown: false)
            }
        }
        drive()
    }

    private func declineEnded(_ ring: LiveRing, _ taken: Bool) {
        desk.declineEnded(ring, taken: taken)
        drive()
    }

    private func report(_ id: UUID, _ name: String, _ done: (() -> Void)?) {
        LinkLog.write("ring: told iOS")
        posting[id] = Posting()
        provider.reportNewIncomingCall(with: id, update: RingPhone.look(name)) { error in
            done?()
            onMain { RingPhone.shared?.reported(id, error) }
        }
    }

    private func reported(_ id: UUID, _ error: Error?) {
        LinkLog.write("ring: reported" + (error.map { ", not shown (\(($0 as NSError).code))" } ?? ""))
        guard let later = posting.removeValue(forKey: id) else { return }
        if error != nil { return carryOut(desk.notShown(id)) }
        if let name = later.name { provider.reportCall(with: id, updated: RingPhone.look(name)) }
        if let end = later.end { provider.reportCall(with: id, endedAt: nil, reason: end) }
    }

    /// With video: iOS then unlocks the phone and brings the app to the front for an answer, where the page has the microphone.
    private static func look(_ name: String) -> CXCallUpdate {
        let update = CXCallUpdate()
        update.remoteHandle = CXHandle(type: .generic, value: name)
        update.localizedCallerName = name
        update.hasVideo = true
        update.supportsHolding = false
        update.supportsGrouping = false
        update.supportsUngrouping = false
        update.supportsDTMF = false
        return update
    }

    private static func reason(_ end: RingDesk.End) -> CXCallEndedReason {
        switch end {
        case .missed: return .unanswered
        case .answeredElsewhere: return .answeredElsewhere
        case .declinedElsewhere: return .declinedElsewhere
        case .over: return .remoteEnded
        }
    }

    // MARK: while a ring is looked for

    private func ask() { queue.async { [search] in search.ask() } }

    /// The tick, iOS's time and the connections last exactly as long as the desk needs them.
    private func drive() {
        let needed = desk.busy(Clock.nowMs())
        if needed, timer == nil {
            ticks = 0
            model?.stopLooking()
            background = UIApplication.shared.beginBackgroundTask(withName: "autark-ring") {
                MainActor.assumeIsolated { RingPhone.shared?.outOfTime() }
            }
            let timer = Timer(timeInterval: RingPhone.tickSeconds, repeats: true) { _ in MainActor.assumeIsolated { RingPhone.shared?.tick() } }
            RunLoop.main.add(timer, forMode: .common)
            self.timer = timer
        } else if !needed, timer != nil {
            timer?.invalidate()
            timer = nil
            let inFront = active
            queue.async { [search] in search.stop(inFront: inFront) }
            UIApplication.shared.endBackgroundTask(background)
            background = .invalid
        }
    }

    private func outOfTime() {
        LinkLog.write("ring: iOS ended the app's time")
        if active { UIApplication.shared.endBackgroundTask(background); background = .invalid } else { carryOut(desk.outOfTime()) }
    }

    #if DEBUG
    /// -AutarkRingDemo <name>: six seconds after the launch the way of a push begins without Apple, then a device that is not there names the
    /// ring (a look at the call screen without an account, a company or a PC).
    private func demo(_ arguments: [String]) {
        guard let at = arguments.firstIndex(of: "-AutarkRingDemo"), at + 1 < arguments.count else { return }
        let name = arguments[at + 1], stay = UIApplication.shared.beginBackgroundTask(withName: "autark-ring-demo")
        DispatchQueue.main.asyncAfter(deadline: .now() + 6) {
            MainActor.assumeIsolated {
                self.pushed {}
                UIApplication.shared.endBackgroundTask(stay)
            }
        }
        DispatchQueue.main.asyncAfter(deadline: .now() + 8) {
            MainActor.assumeIsolated { self.heard(RingList(company: "demo", pc: "demo", rings: [LiveRing(company: "demo", callId: "demo", chat: "demo", name: name, until: 0)])) }
        }
    }
    #endif
}

extension RingPhone: PKPushRegistryDelegate {
    nonisolated func pushRegistry(_ registry: PKPushRegistry, didUpdate pushCredentials: PKPushCredentials, for type: PKPushType) {
        let bytes = Bytes(pushCredentials.token)
        LinkLog.write("ring: Apple gave a token")
        MainActor.assumeIsolated { queue.async { [token] in token.changed(bytes) } }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didInvalidatePushTokenFor type: PKPushType) {
        MainActor.assumeIsolated { queue.async { [token] in token.changed(nil) } }
    }

    nonisolated func pushRegistry(_ registry: PKPushRegistry, didReceiveIncomingPushWith payload: PKPushPayload, for type: PKPushType, completion: @escaping () -> Void) {
        LinkLog.write("ring: push")
        MainActor.assumeIsolated { pushed(completion) }
    }
}

extension RingPhone: CXProviderDelegate {
    /// iOS dropped every call. The Simulator does so right after each report: it has no call screen.
    nonisolated func providerDidReset(_ provider: CXProvider) {
        LinkLog.write("ring: iOS dropped the calls")
        MainActor.assumeIsolated { posting = [:]; carryOut(desk.outOfTime()) }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXAnswerCallAction) {
        action.fulfill()
        MainActor.assumeIsolated { carryOut(desk.answered(action.callUUID, Clock.nowMs())) }
    }

    nonisolated func provider(_ provider: CXProvider, perform action: CXEndCallAction) {
        action.fulfill()
        MainActor.assumeIsolated { carryOut(desk.declined(action.callUUID, Clock.nowMs())) }
    }

    nonisolated func provider(_ provider: CXProvider, didDeactivate audioSession: AVAudioSession) {
        MainActor.assumeIsolated { carryOut(desk.soundFree(Clock.nowMs())) }
    }
}

extension AppModel {
    /// The person took an agent's call: its company comes to the front and the page answers there. A call sends their voice to an AI
    /// provider, so without their consent the question comes first and Agree opens the call; "Not now" leaves the ring to their other devices.
    func openRing(_ ring: LiveRing) {
        start()
        takenRing = (ring, Clock.nowMs() + 60_000)
        guard aiConsent.agreed else { return askAiConsent() }
        if companies.currentId != ring.company { switchCompany(ring.company) }
        if companies.currentId == ring.company { bridge.open(url: ring.route) }
    }

    /// The consent was answered. A ring that is over by now the page does not open (its own list says so).
    func ringConsented(_ agree: Bool) {
        guard let taken = takenRing, !acceptedCall().isEmpty else { return }
        if agree { openRing(taken.ring) } else { takenRing = nil }
    }

    /// The page asks whether the person really took the call of its address (accepted-call.ts); "": none was taken here lately.
    func acceptedCall() -> String {
        guard let taken = takenRing, Clock.nowMs() < taken.until else { return "" }
        return taken.ring.callId
    }

    /// The page goes to the PC that rings and hears it with `on`; no channel to that PC in time, or a running voice: it stays (Android's movePage).
    func movePage(_ pc: String, until: Int64) {
        let there = !voiceLive && connection?.pageTo(deviceId: pc) == true
        if there || voiceLive || connection == nil || Clock.nowMs() >= until { return bridge.send(["t": "call.pc", "pc": pc, "on": there]) }
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.1) { [weak self] in MainActor.assumeIsolated { self?.movePage(pc, until: until) } }
    }

    /// No short look at a company while its ring is looked for: two connections of one phone push each other off the meeting server.
    func stopLooking() { for id in companies.ids { if let paired = companies.pairing(id) { look.stop(paired) } } }
}
