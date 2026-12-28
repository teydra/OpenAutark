// Owns: the one frame set on this phone's link (identity-sync P8; the desktop's shared/link/frames.ts) between the page, the app and
// the company's device the page is on. The page talks to the app over its port (PageBridge: {t:'link', f}), the app to the device over
// the encrypted channel – no HTTP, no stream, no second socket. The page's calls keep their ids (positive), the app's own calls
// (phoneUse.attach, the quick ways in, phone.liveToken, phone.forget) take negative ones; an answer goes back by its id. Live frames go
// to the page and to the app's listeners (notices), beats to the page. A call from the device is served by the app when it
// registered the method (phoneUse.request), else by the page (the sync's window, ui/pwa/units.ts) – its answer goes back on the
// channel the call came on; with no page it is answered 'unavailable'. The device keeps one subscription set per phone, so the topics
// are the union of the page's and the app's: an unsubscribe of one never drops a topic the other holds. linked() says which channel
// the page's frames take now; a move to another device of the company, or a new channel after the shown one ended, tells the page its
// link went down and up again (it reconnects and reloads), a better way to the same device only moves the frames. Every write leaves on
// one serial queue of its own, never on the main thread. A channel whose place a better way took is let go once no call runs on it any
// more, either way (whenQuiet, Replaced). Ported from relay/PageLink.java. A call the person's AI data consent does not
// cover (`allows`, AiConsent) is refused here, the page's and the app's alike, before anything leaves the phone.
// Never: reads, keeps or logs a frame's content, or answers a call for the device.
import Foundation
#if AUTARK_SIM_E2E && targetEnvironment(simulator)
import os
#endif

/// The page's end (PageBridge): frames to it, and whether its link is up (which device).
public protocol PageSink: AnyObject {
    func frame(_ frame: JSONObject)
    func state(up: Bool, pc: String?)
}

/// A refusal of one of the app's calls: the device's message and code (nil: none given).
public struct LinkRefusal: Error, Equatable {
    public let message: String
    public let code: String?
    public init(_ message: String, code: String? = nil) { self.message = message; self.code = code }
}

public final class PageLink {
    /// How the app answers a call of the device (once, any thread).
    public final class Reply {
        private let lock = NSLock()
        private var done = false
        private let send: (JSONObject) -> Void
        private let id: Int64
        init(id: Int64, send: @escaping (JSONObject) -> Void) { self.id = id; self.send = send }

        private func take() -> Bool { lock.lock(); defer { lock.unlock() }; if done { return false }; done = true; return true }

        public func result(_ value: Any?) { if take() { send(["id": id, "result": value ?? NSNull()]) } }

        public func error(code: String, message: String) { if take() { send(["id": id, "error": ["code": code, "message": message] as JSONObject]) } }
    }

    /// What a call hears when no device of the company is reachable right now.
    public static let unlinked = "Autark is not reachable right now."

    /// Whether a call of this method may leave the phone now (the app sets it before the page is attached).
    public var allows: (String) -> Bool = { _ in true }
    /// Hears the method of a refused call of the page (any thread).
    public var onBlocked: ((String) -> Void)?

    private let channels: () -> PeerChannel?
    private let out = DispatchQueue(label: "autark-page-link")
    private let lock = NSLock()
    private weak var page: PageSink?
    private var appCalls = [Int64: (Result<Any?, LinkRefusal>) -> Void]()
    private var callChannel = [Int64: PeerChannel]()
    private struct PageCall {
        let wireId: Int64
        let channel: PeerChannel
        let listsTrace: String?
    }
    // A replacement PC link can reuse a wire ID. Only the page-facing ID is unique here.
    private var nextPageCall: Int64 = 0
    private var pcCalls = [Int64: PageCall]()
    /// The device's calls the app serves, and those the page answered, until the answer is written: it goes back on the channel the call
    /// came on. Its keys are nextPageCall's too.
    private var serving = [Int64: PeerChannel]()
    /// Channels a better way took the place of, and what to do once no call runs on one any more (whenQuiet).
    private var leaving = [ObjectIdentifier: (channel: PeerChannel, then: () -> Void)]()
    #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
    private var listsTraceChannels = [ObjectIdentifier: String]()
    #endif
    private var served = [String: (JSONObject, Reply) -> Void]()
    private var lives = [(String, JSONObject) -> Void]()
    private var tolds = [(JSONObject) -> Void]()
    private var linkedListeners = [() -> Void]()
    private var unlinkedListeners = [() -> Void]()
    private var pageTopics = Set<String>()
    private var appTopics = Set<String>()
    private var nextApp: Int64 = 0
    private var shown: PeerChannel?
    private var shownPc: String?

    /// `channels`: the channel the page's frames take now (PhoneConnection: its PC's), or nil.
    public init(channels: @escaping () -> PeerChannel?) { self.channels = channels }

    // MARK: the page

    /// A page got its port: it hears the link's state at once.
    public func attach(_ next: PageSink) {
        lock.lock()
        if page !== next { pcCalls.removeAll() }
        page = next
        let now = shown; let pc = shownPc
        lock.unlock()
        out.async { [self] in quiet() } // the calls of the page before are over
        next.state(up: now.map { !$0.isClosed } ?? false, pc: pc)
    }

    /// The page went (a reload, another document): the topics only it held go at the device too.
    public func detach(_ gone: PageSink) {
        lock.lock()
        guard page === gone else { lock.unlock(); return }
        page = nil
        pcCalls.removeAll()
        let only = pageTopics.subtracting(appTopics)
        pageTopics.removeAll()
        lock.unlock()
        out.async { [self] in quiet() }
        if !only.isEmpty { appCall("events.unsubscribe", ["topics": Array(only).sorted() as [Any]], nil) }
    }

    /// One frame of the page: a call goes to the device (topics as the union), an answer to the device's call back.
    public func fromPage(_ frame: JSONObject) {
        guard let n = PageLink.id(frame["id"]) else { return }
        guard let method = Json.str(frame, "method") else { // the page's answer to a call of the device
            lock.lock()
            let call = pcCalls.removeValue(forKey: n)
            if let call { serving[n] = call.channel }
            lock.unlock()
            guard let call else { return }
            var answer = frame
            answer["id"] = call.wireId
            #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
            ListsTrace.event(call.listsTrace, .appPageReply)
            #endif
            send(call.channel, answer, listsTrace: call.listsTrace)
            written(n)
            return
        }
        guard allows(method) else {
            // 'conflict': the page gives the text back into its field and shows this message as the reason
            deliver(["id": n, "error": ["code": "conflict", "message": AiConsent.refused] as JSONObject])
            onBlocked?(method)
            return
        }
        guard let outgoing = topics(frame, method: method, mine: \.pageTopics, others: \.appTopics) else {
            deliver(["id": n, "result": ["ok": true] as JSONObject]) // every topic stays for the app
            return
        }
        guard let channel = channels(), !channel.isClosed else {
            deliver(["id": n, "error": ["code": "unavailable", "message": PageLink.unlinked] as JSONObject])
            return
        }
        send(channel, outgoing)
    }

    // MARK: the app

    /// One call of the app over the page's channel, or over `given` (Door); `answer` (nil: none awaited) hears its result or refusal once.
    public func appCall(_ method: String, _ params: JSONObject, on given: PeerChannel? = nil, _ answer: ((Result<Any?, LinkRefusal>) -> Void)?) {
        guard allows(method) else { answer?(.failure(LinkRefusal(AiConsent.refused, code: "conflict"))); return }
        lock.lock(); nextApp -= 1; let id = nextApp; lock.unlock()
        guard let call = topics(["id": id, "method": method, "params": params], method: method, mine: \.appTopics, others: \.pageTopics) else {
            answer?(.success(["ok": true] as JSONObject))
            return
        }
        guard let channel = given ?? channels(), !channel.isClosed else { answer?(.failure(LinkRefusal(PageLink.unlinked, code: "unavailable"))); return }
        if let answer = answer { lock.lock(); appCalls[id] = answer; callChannel[id] = channel; lock.unlock() }
        send(channel, call)
    }

    /// The app serves calls of `method` from the device (phoneUse.request).
    public func serve(_ method: String, _ server: @escaping (JSONObject, Reply) -> Void) { lock.lock(); served[method] = server; lock.unlock() }

    /// `live` hears every live frame from now on (event, data).
    public func onLive(_ live: @escaping (String, JSONObject) -> Void) { lock.lock(); lives.append(live); lock.unlock() }

    /// `told` hears the device's {t} frames that are the app's own (CompanyOffers); the page never sees them.
    public func onTold(_ told: @escaping (JSONObject) -> Void) { lock.lock(); tolds.append(told); lock.unlock() }

    /// `listener` runs whenever the page's frames move to another device or come back after none (the app attaches again).
    public func onLinked(_ listener: @escaping () -> Void) { lock.lock(); linkedListeners.append(listener); lock.unlock() }

    /// `listener` runs when the page's frames have no channel any more.
    public func onUnlinked(_ listener: @escaping () -> Void) { lock.lock(); unlinkedListeners.append(listener); lock.unlock() }

    /// True while the page's frames have a channel.
    public var linked: Bool { current != nil }

    /// The channel the page's frames are on right now; nil: none.
    public var current: PeerChannel? { channels().flatMap { $0.isClosed ? nil : $0 } }

    // MARK: the device

    /// One frame from the device on `from`.
    public func fromPc(_ from: PeerChannel, _ message: JSONObject) {
        let id = PageLink.id(message["id"])
        let method = message["method"] as? String
        if let n = id, message["method"] == nil { // an answer or an error
            if n < 0 { // it comes on the device's newest channel, whichever the call went on
                lock.lock(); callChannel[n] = nil; let answer = appCalls.removeValue(forKey: n); let left = !leaving.isEmpty; lock.unlock()
                if left { out.async { [self] in quiet() } }
                if let answer = answer { PageLink.answered(answer, message) }
                return
            }
            deliver(message)
            return
        }
        if message["id"] == nil, let event = message["event"] as? String {
            lock.lock(); let ears = lives; lock.unlock()
            let data = message["data"] as? JSONObject ?? [:]
            for live in ears { live(event, data) }
            deliver(message)
            return
        }
        if message["t"] as? String == "beat" { deliver(message); return }
        if id == nil, method == nil, message["t"] is String { // the device's word on the companies this phone's person has elsewhere
            lock.lock(); let ears = tolds; lock.unlock()
            for told in ears { told(message) }
            return
        }
        if let n = id, let method = method {
            var tag: String?
            #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
            if method == "sync.lists", let candidate = Json.str(message, "e2eListsTrace"), ListsTrace.valid(candidate) {
                tag = candidate
                lock.lock()
                listsTraceChannels[ObjectIdentifier(from)] = candidate
                lock.unlock()
                ListsTrace.event(candidate, .appReceive)
            }
            #endif
            serveCall(from, n, method, message["params"] as? JSONObject ?? [:], listsTrace: tag)
        }
    }

    /// A channel ended: the app's calls that went on it end (their answers cannot come).
    public func channelClosed(_ channel: PeerChannel) {
        lock.lock()
        var ended = [(Result<Any?, LinkRefusal>) -> Void]()
        for (id, each) in callChannel where each === channel {
            callChannel[id] = nil
            if let answer = appCalls.removeValue(forKey: id) { ended.append(answer) }
        }
        pcCalls = pcCalls.filter { $0.value.channel !== channel }
        serving = serving.filter { $0.value !== channel }
        leaving[ObjectIdentifier(channel)] = nil
        #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
        let tag = listsTraceChannels.removeValue(forKey: ObjectIdentifier(channel))
        #endif
        lock.unlock()
        #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
        ListsTrace.event(tag, .appChannelEnd)
        #endif
        for answer in ended { answer(.failure(LinkRefusal(PageLink.unlinked, code: "unavailable"))) }
    }

    /// `then` runs on `out` once no call runs on `channel` either way – the app's without an answer yet, the device's with its answer not
    /// written – and everything given to it before is sent; at once when none runs. Not when the channel ends first.
    func whenQuiet(_ channel: PeerChannel, _ then: @escaping () -> Void) {
        lock.guarded { leaving[ObjectIdentifier(channel)] = (channel, then) }
        out.async { [self] in quiet() }
    }

    /// `then` runs on `out`, behind every frame given to a channel before.
    func afterWrites(_ then: @escaping () -> Void) { out.async(execute: then) }

    /// The page's frames take `channel` to the device named `pc` now; `otherPc`: it moved to another device. A new session
    /// there (another device, or the shown channel ended) tells the page down and up: it reconnects and reloads.
    public func linked(_ channel: PeerChannel, pc: String, otherPc: Bool) {
        lock.lock()
        let before = shown
        let back = before.map { $0.isClosed } ?? true
        shown = channel
        shownPc = pc
        let now = page
        let mine = Array(appTopics).sorted()
        let listeners = linkedListeners
        if otherPc || back { nextApp -= 1 }
        let subscribeId = nextApp
        lock.unlock()
        if !otherPc && !back { return }
        if before != nil { now?.state(up: false, pc: nil) } // it still counts the old session as up (unlinked() leaves `shown` nil)
        now?.state(up: true, pc: pc)
        if !mine.isEmpty { send(channel, ["id": subscribeId, "method": "events.subscribe", "params": ["topics": mine as [Any]] as JSONObject]) }
        for listener in listeners { listener() }
    }

    /// No channel for the page now.
    public func unlinked() {
        lock.lock()
        if shown == nil { lock.unlock(); return }
        shown = nil
        let now = page
        let listeners = unlinkedListeners
        lock.unlock()
        now?.state(up: false, pc: nil)
        for listener in listeners { listener() }
    }

    // MARK: internals

    private func serveCall(_ from: PeerChannel, _ id: Int64, _ method: String, _ params: JSONObject, listsTrace: String?) {
        lock.lock()
        if let server = served[method] {
            nextPageCall += 1
            let key = nextPageCall
            if !from.isClosed { serving[key] = from }
            lock.unlock()
            server(params, Reply(id: id, send: { [weak self] frame in self?.send(from, frame); self?.written(key) }))
            return
        }
        guard let target = page else {
            lock.unlock()
            #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
            ListsTrace.event(listsTrace, .appNoPage)
            #endif
            send(from, ["id": id, "error": ["code": "unavailable", "message": "The page on this phone is not open."] as JSONObject], listsTrace: listsTrace)
            return
        }
        // Register with the same lock as channelClosed; never add a binding after close.
        guard !from.isClosed else { lock.unlock(); return }
        nextPageCall += 1
        let pageId = nextPageCall
        pcCalls[pageId] = PageCall(wireId: id, channel: from, listsTrace: listsTrace)
        lock.unlock()
        #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
        ListsTrace.event(listsTrace, .appPageQueue)
        #endif
        target.frame(["id": pageId, "method": method, "params": params])
    }

    /// `call` with its topics as the union needs (nil: nothing for the device – every topic stays for the other side).
    private func topics(_ call: JSONObject, method: String, mine: ReferenceWritableKeyPath<PageLink, Set<String>>, others: KeyPath<PageLink, Set<String>>) -> JSONObject? {
        let subscribe = method == "events.subscribe"
        guard subscribe || method == "events.unsubscribe", let params = call["params"] as? JSONObject, let list = params["topics"] as? [Any] else { return call }
        var keep = [Any]()
        lock.lock()
        for case let topic as String in list {
            if subscribe { self[keyPath: mine].insert(topic); keep.append(topic) }
            else { self[keyPath: mine].remove(topic); if !self[keyPath: others].contains(topic) { keep.append(topic) } }
        }
        lock.unlock()
        if !subscribe && keep.isEmpty && !list.isEmpty { return nil }
        var copy = call
        copy["params"] = ["topics": keep] as JSONObject
        return copy
    }

    private static func answered(_ answer: (Result<Any?, LinkRefusal>) -> Void, _ message: JSONObject) {
        guard let error = message["error"] else { answer(.success(message["result"])); return }
        let failure = error as? JSONObject ?? [:]
        let text = Json.str(failure, "message") ?? ""
        answer(.failure(LinkRefusal(text.isEmpty ? "Autark refused it." : text, code: Json.str(failure, "code"))))
    }

    private func deliver(_ frame: JSONObject) {
        lock.lock(); let now = page; lock.unlock()
        now?.frame(frame)
    }

    /// One frame to the page's device that wants no answer (this phone's device mark).
    public func tell(_ frame: JSONObject) { send(channels(), frame) }

    private func send(_ channel: PeerChannel?, _ frame: JSONObject, listsTrace: String? = nil) {
        guard let channel = channel else {
            #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
            ListsTrace.event(listsTrace, .appReplyDrop)
            #endif
            return
        }
        out.async {
            if !channel.isClosed {
                #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
                ListsTrace.event(listsTrace, .appReplyHandoff)
                #endif
                channel.send(frame)
            } else {
                #if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
                ListsTrace.event(listsTrace, .appReplyDrop)
                #endif
            }
        }
    }

    /// The answer to the device's call `key` was given to send(): the call leaves its channel's list only once the answer is out.
    private func written(_ key: Int64) { out.async { [self] in lock.guarded { serving[key] = nil }; quiet() } }

    /// On `out`: every channel that was left and carries no call any more is done.
    private func quiet() {
        let done: [() -> Void] = lock.guarded {
            if leaving.isEmpty { return [] }
            var busy = Set(callChannel.values.map { ObjectIdentifier($0) })
            busy.formUnion(serving.values.map { ObjectIdentifier($0) })
            busy.formUnion(pcCalls.values.map { ObjectIdentifier($0.channel) })
            let over = leaving.filter { !busy.contains($0.key) }
            for id in over.keys { leaving[id] = nil }
            return over.values.map { $0.then }
        }
        for then in done { then() } // outside the lock: it closes the channel, and that calls channelClosed()
    }

    /// A frame's numeric id (JSON numbers parse as Double), or nil.
    static func id(_ value: Any?) -> Int64? {
        if let int = value as? Int { return Int64(int) }
        if let int = value as? Int64 { return int }
        guard let number = value as? Double, number == number.rounded(), abs(number) < 9e15 else { return nil }
        return Int64(number)
    }
}

#if AUTARK_SIM_E2E && (targetEnvironment(simulator) || os(Linux))
/// Diagnostic only: a generated L<n> counter and a fixed step, never a real ID or frame content.
private enum ListsTrace {
    enum Stage: String {
        case appReceive = "app-receive", appNoPage = "app-no-page", appPageQueue = "app-page-queue"
        case appPageReply = "app-page-reply", appReplyHandoff = "app-reply-handoff", appReplyDrop = "app-reply-drop"
        case appChannelEnd = "app-channel-end"
    }

    static func valid(_ tag: String) -> Bool {
        let bytes = tag.utf8
        return (2...6).contains(bytes.count) && bytes.first == 76 && bytes.dropFirst().allSatisfy { (48...57).contains($0) }
    }

    #if targetEnvironment(simulator)
    private static let log = Logger(subsystem: "com.teydralab.autark", category: "lists-trace")
    #endif

    static func event(_ tag: String?, _ stage: Stage) {
        guard let tag = tag else { return }
        #if targetEnvironment(simulator)
        log.notice("e2e sync lists \(tag, privacy: .public) \(stage.rawValue, privacy: .public)")
        #else
        let formatter = ISO8601DateFormatter()
        formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
        print("\(formatter.string(from: Date())) e2e sync lists \(tag) \(stage.rawValue)")
        #endif
    }
}
#endif
