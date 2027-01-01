// Owns: the app's own calls on the phone's one link (identity-sync P8: no second socket – the app's frames share the page's channel
// through PageLink, with negative ids), as Android's phoneuse/UseLink: at every link to a device (another one, or back after none) it
// subscribes the 'system' topic and calls phoneUse.attach {model, screen, ready} (ready: the control part on this
// iPhone answers, HandDesk) – the answer lists the company's PCs, which the connection then pins (onPcs); it serves the device's call
// phoneUse.request (`say`, `done`, `shortcuts` and `open` are answered by PhoneUseResponder; its reply goes back on the call that asked, a request the
// device asks again with the same id gets every waiting call answered); live frames go to onEvent. The same link carries the app's own
// calls (call / request: phone.liveToken, phoneUse.control, chats.list, files.upload, tasks.addLine, messages.send …) – a link that
// ends fails every call still waiting on it –, "Forget this phone" (phone.forget: the device ends this phone's own row) and "Delete …
// on all my devices" (phone.leave: the device takes the person out of the company everywhere).
// Never: keeps a step beyond its answer, or sends anything outside the one link.
import Foundation

/// One request to a device of the company with this phone's rights, waited for on the caller's (non-main) thread.
public protocol RpcCaller: AnyObject {
    /// Opaque tag of this phone's pairing, fixed for the lifetime of the link. Never sent to a PC.
    var chatCompany: String? { get }
    func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any?
    /// The same calls, all to the one device the link is on now: what one answer said holds for the next call, and once that device is
    /// out of reach every further call fails instead of going to another one.
    func pinned() -> RpcCaller
}

public extension RpcCaller {
    var chatCompany: String? { nil }
    func pinned() -> RpcCaller { self }
}

public final class UseLink: RpcCaller {
    /// What a call hears when the phone has no link to a device right now, or the link ended before the answer.
    public static let unlinked = PageLink.unlinked
    /// The device's method by which a paired phone removes itself (apps/desktop runtime/rpc/handlers/phone-use.ts).
    public static let forgetMethod = "phone.forget"

    /// A step for this phone (phoneUse.request's params) – on the link's thread; its answer goes back with reply().
    public var onRequest: (PhoneUseResponder.Request) -> Void = { _ in }
    /// The link is usable (the device answered attach: true) or ended (false) – on a background thread.
    public var onLinked: (Bool) -> Void = { _ in }
    /// Every live frame (name, data), e.g. `notify` – on the link's thread.
    public var onEvent: (String, JSONObject) -> Void = { _, _ in }
    /// The company's PCs as attach's answer lists them (the caller pins and stores them).
    public var onPcs: ([Pc]) -> Void = { _ in }

    /// Whether this phone's screen can be seen and touched right now (the control part answers); attach tells the PC.
    public var ready: () -> Bool = { false }

    public let chatCompany: String?
    private let link: PageLink
    private let model: String
    private let screen: (width: Int, height: Int)
    private let steps = DispatchQueue(label: "autark-use-link")
    private let condition = NSCondition()
    private var stopped = false
    private var answered = false
    /// attach's questions are counted; the newest one whose answer was taken. An older one's answer that comes after it names the PCs of
    /// before. Look and onPcs are one step under this lock; nothing else waits for it.
    private let listing = NSLock()
    private var asked = 0
    private var taken = 0
    /// The device's waiting calls of each phoneUse.request id.
    private var waiting = [String: [PageLink.Reply]]()

    public init(link: PageLink, model: String, screen: (width: Int, height: Int), chatCompany: String? = nil) {
        self.chatCompany = chatCompany
        self.link = link
        self.model = String(model.prefix(60))
        self.screen = screen
    }

    public func start() {
        link.serve("phoneUse.request") { [weak self] params, reply in self?.received(params, reply) }
        link.onLive { [weak self] event, data in self?.onEvent(event, data) }
        link.onLinked { [weak self] in self?.attachSoon() } // every link to a device: attach there
        link.onUnlinked { [weak self] in self?.unlinked() }
        if link.linked { attachSoon() }
    }

    /// attach() on this link's own queue (the caller may be the connection's loop or the main thread).
    private func attachSoon() { steps.async { [weak self] in self?.attach() } }

    /// `ready` has another answer now: the PC hears it.
    public func readyChanged() { if isLinked { attachSoon() } }

    public func stop() {
        condition.lock(); stopped = true; answered = false; waiting = [:]; condition.broadcast(); condition.unlock()
    }

    /// The link stands and the device answered attach.
    public var isLinked: Bool { condition.lock(); defer { condition.unlock() }; return answered && !stopped && link.linked }

    /// Waits (not on the main thread) until isLinked, at most `timeoutMs`.
    public func waitLinked(timeoutMs: Int) -> Bool {
        let deadline = Date().addingTimeInterval(Double(timeoutMs) / 1000)
        condition.lock(); defer { condition.unlock() }
        while !(answered && link.linked) {
            if stopped || !condition.wait(until: deadline) { return answered && link.linked }
        }
        return true
    }

    /// One request; `done` hears its result or error once (on the link's thread, or the caller's when nothing went out).
    public func call(_ method: String, _ params: JSONObject, _ done: @escaping (Result<Any?, AutarkError>) -> Void) { call(method, params, on: nil, done) }

    private func call(_ method: String, _ params: JSONObject, on channel: PeerChannel?, _ done: @escaping (Result<Any?, AutarkError>) -> Void) {
        if condition.guarded({ stopped }) { done(.failure(AutarkError(UseLink.unlinked))); return }
        link.appCall(method, params, on: channel) { result in
            switch result {
            case .success(let value): done(.success(value))
            case .failure(let refusal): done(.failure(AutarkError(refusal.message, code: refusal.code)))
            }
        }
    }

    /// call(), waited for at most `timeoutMs` on this (non-main) thread: the result, or AutarkError (the device's message, or "timeout").
    public func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? { try request(method, params, on: nil, timeoutMs: timeoutMs) }

    private func request(_ method: String, _ params: JSONObject, on channel: PeerChannel?, timeoutMs: Int) throws -> Any? {
        let answer = Future<Any?>()
        call(method, params, on: channel) { result in
            switch result {
            case .success(let value): answer.complete(value)
            case .failure(let error): answer.fail(error)
            }
        }
        return try answer.get(timeout: Double(timeoutMs) / 1000)
    }

    public func pinned() -> RpcCaller { OneDevice(self, link.current) }

    /// This link's calls on one channel only (pinned); without one, or once it closed, each fails and nothing goes out.
    private final class OneDevice: RpcCaller {
        private let link: UseLink
        var chatCompany: String? { link.chatCompany }
        private let channel: PeerChannel?
        init(_ link: UseLink, _ channel: PeerChannel?) { self.link = link; self.channel = channel }
        func request(_ method: String, _ params: JSONObject, timeoutMs: Int) throws -> Any? {
            guard let channel = channel else { throw AutarkError(UseLink.unlinked, code: "unavailable") }
            return try link.request(method, params, on: channel, timeoutMs: timeoutMs)
        }
    }

    /// A call whose answer nobody waits for (phoneUse.control); false without a link.
    @discardableResult
    public func send(_ method: String, _ params: JSONObject) -> Bool {
        if condition.guarded({ stopped }) || !link.linked { return false }
        link.appCall(method, params, nil)
        return true
    }

    /// "Forget this phone": the device the link is on ends this phone's own row (phone.forget, no params: a device names nobody else;
    /// it answers before that ends the link). True only when it answered {ok: true} within `timeoutMs`. Never on the main thread.
    public func forgetHere(timeoutMs: Int) -> Bool {
        ((try? request(UseLink.forgetMethod, [:], timeoutMs: timeoutMs)) as? JSONObject)?["ok"] as? Bool == true
    }

    /// "Delete … on all my devices": the device the link is on takes this phone's person out of the company on all their devices. True
    /// only when it answered {ok: true} within `timeoutMs`; otherwise the app keeps the wish (Leaving). Never on the main thread.
    public func leaveHere(timeoutMs: Int) -> Bool {
        ((try? request(LeaveTeller.method, [:], timeoutMs: timeoutMs)) as? JSONObject)?["ok"] as? Bool == true
    }

    /// The responder's answer {id, result} or {id, error: {code, message}} to the device's phoneUse.request `id` (every call that asked it).
    public func reply(_ value: JSONObject) {
        guard let id = Json.str(value, "id") else { return }
        condition.lock(); let calls = waiting.removeValue(forKey: id) ?? []; condition.unlock()
        for call in calls {
            if let error = value["error"] as? JSONObject { call.error(code: Json.str(error, "code") ?? "conflict", message: Json.str(error, "message") ?? "") }
            else { call.result(value["result"]) }
        }
    }

    // MARK: the link

    /// phoneUse.attach (on this link's queue), with the 'system' topic for the device's notices.
    private func attach() {
        if condition.guarded({ stopped }) || !link.linked { return }
        link.appCall("events.subscribe", ["topics": ["system"] as [Any]], nil)
        let params: JSONObject = ["model": model, "ready": ready(), "screen": ["width": screen.width, "height": screen.height] as JSONObject]
        let number = listing.guarded { () -> Int in asked += 1; return asked }
        link.appCall("phoneUse.attach", params) { [weak self] result in
            guard let self = self, case .success(let value) = result else { return } // the next link attaches again
            if self.condition.guarded({ self.stopped }) { return }
            // the company's PCs first: whoever waits for the link (waitLinked) finds them pinned already
            let pcs = Paired.pcsOf((value as? JSONObject)?["pcs"])
            let newest = self.listing.guarded { () -> Bool in
                if number < self.taken { return false }
                self.taken = number
                if !pcs.isEmpty { self.onPcs(pcs) }
                return true
            }
            if !newest { return } // the newer answer said the rest too
            self.condition.lock()
            let live = !self.stopped
            if live { self.answered = true; self.condition.broadcast() }
            self.condition.unlock()
            if live { self.onLinked(true) }
        }
    }

    /// The device's phoneUse.request: to the responder; a request the device asks again with the same id waits with the first.
    private func received(_ params: JSONObject, _ reply: PageLink.Reply) {
        guard let request = PhoneUseResponder.Request(params) else { reply.error(code: "bad_request", message: "No step."); return }
        condition.lock()
        if stopped { condition.unlock(); reply.error(code: "cancelled", message: "Phone use stopped on the phone."); return }
        waiting[request.id, default: []].append(reply)
        condition.unlock()
        onRequest(request)
    }

    /// The link to every device ended: waiting calls cannot be answered any more (the device ended them), the app hears it.
    private func unlinked() {
        condition.lock(); let was = answered; answered = false; waiting = [:]; condition.unlock()
        if was { onLinked(false) }
    }
}

