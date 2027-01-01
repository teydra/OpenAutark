// Owns: the iPhone's side of phone use as a state machine – a phoneUse.request in (the device's call, UseLink), its answer out
// (UseLink.reply: back on the call that asked), and the Live Activity's content (LiveState) after every change. The iPhone answers four steps (contract,
// IPHONE-WELLE2.md): `say` (the AI's line, or its question with ✓ / ✕ / its own labels, answered "yes" / "no" / the label, "none"
// after 60 s without a tap – Android's UseService.say), `done` (the PC's run is over: state ended, the activity closes), `shortcuts`
// (what this iPhone opens in one step, QuickOpen) and `open` (one of those, or a web address; the app opens it through onOpen). The
// steps that see and touch go to `hand` where the control part is set up (Core/Hand); without it they are refused with bad_request
// "Unknown step <op>." like an older Android app. The person's buttons on the activity: Pause / Continue / Stop go to the PC as phoneUse.control
// {job, action: pause | continue | stop}; Stop answers a waiting question and every queued step with the error `ended`, a step of
// an ended job is refused (UseState). Steps run one at a time in arrival order: a question holds the steps after it until it is
// answered (Android's step thread waits the same way), and so do an `open` until iOS has answered and a step of the hand. Time comes from
// `now` and `after` (tests drive both).
// The PC sends a question again with the same id when this phone attaches anew (part D2: the app was suspended, the socket came back):
// a request that already waits here is not queued twice, and one answered lately gets the same answer again (the PC may have missed it).
// Never: blocks the caller's thread, acts on the screen, or answers one request two different ways.
import Foundation

/// Who takes the steps of phone use that see and touch the screen (PhoneUseResponder.hand).
public protocol HandWork: AnyObject {
    func takes(_ request: PhoneUseResponder.Request) -> Bool
    /// Not waited for; `done` is called once, on another thread and never before this returns (the responder's lock is held here and in
    /// rest). `who`: the responder that asks, since one hand serves every company.
    func work(_ request: PhoneUseResponder.Request, for who: ObjectIdentifier, _ done: @escaping (Result<JSONObject, UseState.Refusal>) -> Void)
    /// The run of `who` is over, or the person said Stop: nothing more is touched for it.
    func rest(_ who: ObjectIdentifier)
}

public final class PhoneUseResponder {
    /// How long a question waits for a tap before it answers "none".
    public static let askMs = 60_000
    /// How long iOS may take to open something; the PC waits 20 s for a step.
    public static let openMs = 10_000
    /// How long a step of the hand may take before the next one runs.
    public static let handMs = 60_000
    /// A step makes its first touch, or opens something, at most this long after it reached this phone: a tap takes up to 7 s and the PC
    /// waits 20 s. The time on the way here is not in it, so after a stalled link a step can still run although the PC gave up.
    static let touchMs: Int64 = 12_000
    static let late = "The iPhone took too long to get to this step. Nothing was touched; the step can be done again now."
    static let openWaits = "iOS has not said that it opened. It may be asking the person whether Autark may open that app: they tap Open."

    /// One step of the PC (phoneUse.request's data).
    public struct Request {
        public let id: String
        public let op: String
        public let args: JSONObject
        public let job: String?
        public let by: String?
        /// When it reached this phone: a step that waits too long is not begun any more (touchMs).
        public let came: Int64

        public init(id: String, op: String, args: JSONObject = [:], job: String? = nil, by: String? = nil, came: Int64 = Clock.nowMs()) {
            self.id = id; self.op = op; self.args = args; self.job = job; self.by = by; self.came = came
        }

        /// The request in an event's data (nil without id or op).
        public init?(_ data: JSONObject) {
            guard let id = Json.str(data, "id"), !id.isEmpty, let op = Json.str(data, "op"), !op.isEmpty else { return nil }
            self.init(id: id, op: op, args: data["args"] as? JSONObject ?? [:], job: Json.str(data, "job"), by: Json.str(data, "by"))
        }
    }

    /// What came of an opening.
    public enum Outcome: Equatable {
        case opened
        /// Autark went behind, but iOS has not said that something opened: the person may have left while iOS asked them.
        case left
        /// Nothing opened, and what was in the way.
        case no(String)
    }

    /// The answer to the request id: {id, result} or {id, error: {code, message}} (UseLink.reply).
    public var onReply: (JSONObject) -> Void = { _ in }
    /// phoneUse.control's params {job, action}.
    public var onControl: (JSONObject) -> Void = { _ in }
    /// The activity's content after a change; nil before the first step.
    public var onShow: (LiveState) -> Void = { _ in }

    /// Opens something on this phone; its closure hears what came of it.
    public var onOpen: ((QuickOpen.Target, @escaping (Outcome) -> Void) -> Void)?
    /// What sees and touches this iPhone's screen (nil: nothing does).
    public weak var hand: HandWork?
    /// The settings pages this iOS version opens for an app.
    public var pages: () -> Set<QuickOpen.Page> = { [] }

    /// How many answered requests are remembered for the PC's resend.
    public static let answeredKept = 32

    private let now: () -> Int64
    private let after: (Int, @escaping () -> Void) -> Void
    private let rules = UseState()
    private let lock = NSLock()
    /// Held while onShow runs (tell); taken before `lock`, never under it.
    private let telling = NSRecursiveLock()
    private var queue = [Request]()
    private var question: (request: Request, labels: [String], serial: Int)?
    /// The `open` iOS has not answered yet.
    private var opening: (request: Request, title: String, serial: Int)?
    /// The step the hand is doing.
    private var working: (request: Request, serial: Int)?
    private var serial = 0
    private var draining = false
    /// The app let go of this company (leave).
    private var left = false
    /// A tap that came before its question (job, label, when).
    private var early: (job: String, label: String, at: Int64)?
    private var shown: LiveState?
    private var who = ""
    /// The step being run now (between the queue and its reply).
    private var running: String?
    /// The latest replies by request id, oldest first.
    private var answered = [(id: String, reply: JSONObject)]()

    /// `now`: milliseconds since 1970; `after`: runs the closure once after that many milliseconds (any thread).
    public init(now: @escaping () -> Int64 = Clock.nowMs, after: @escaping (Int, @escaping () -> Void) -> Void = { ms, work in later(milliseconds: ms, work) }) {
        self.now = now
        self.after = after
    }

    /// What the activity shows now (nil before the first step).
    public var current: LiveState? { lock.lock(); defer { lock.unlock() }; return shown }

    public var mode: UseState.Mode { rules.mode }

    // MARK: in

    /// A step for this phone (the device's call on this phone's link); its answer goes to onReply now or once its question is answered.
    public func handle(_ request: Request) {
        lock.lock()
        if left { lock.unlock(); return }
        if question?.request.id == request.id || opening?.request.id == request.id || working?.request.id == request.id || running == request.id || queue.contains(where: { $0.id == request.id }) {
            lock.unlock() // the PC sent it again (this phone attached anew): it already waits here
            return
        }
        if let done = answered.first(where: { $0.id == request.id }) {
            lock.unlock()
            onReply(done.reply) // answered while the PC did not hear it: the same answer again
            return
        }
        queue.append(request)
        lock.unlock()
        drain()
    }

    /// The person tapped a label of the question (✓, ✕ or one of the AI's); `job` is the activity's (a tap on an old activity
    /// does nothing). True when it answered the waiting question.
    @discardableResult
    public func answer(job: String?, label: String) -> Bool {
        lock.lock()
        guard let open = question, PhoneUseResponder.same(open.request.job, job) else {
            // No question waits here (the app was launched for this tap of a question that came as a push): the PC sends that question
            // again with the same id once this phone attaches (part D2), and this tap answers it then (within askMs).
            if question == nil { early = (job ?? "", label, now()) }
            lock.unlock()
            return false
        }
        if label != SayChoices.no && label != SayChoices.yes && !open.labels.contains(label) { lock.unlock(); return false }
        question = nil
        let answer = SayChoices.answer(label)
        if answer == "yes" { rules.agreed(open.request.job) }
        lock.unlock()
        reply(["id": open.request.id, "result": ["answer": answer] as JSONObject])
        show(open.request, line: nil, ask: false, labels: [])
        drain()
        return true
    }

    /// The person's Pause (the activity's button): the PC hears pause, the activity shows paused.
    @discardableResult
    public func pause(job: String?) -> Bool {
        guard isLive(job), rules.pause() else { return false }
        control("pause", job)
        restate()
        return true
    }

    /// The person's Continue.
    @discardableResult
    public func resume(job: String?) -> Bool {
        guard isLive(job), rules.resume() else { return false }
        control("continue", job)
        restate()
        return true
    }

    /// The person's Stop: the PC's run ends for good; a waiting question and its queued steps hear `ended`, another job's go on.
    @discardableResult
    public func stop(job: String?) -> Bool {
        lock.lock()
        // in one go with the hand's rest: a step is either handed over before it (and rests) or refused after it (work)
        guard let live = shown, live.state != .ended, PhoneUseResponder.same(live.job, job), rules.end(live.job) else { lock.unlock(); return false }
        _ = over()
        let open = question?.request ?? opening?.request ?? working?.request
        early = nil // a ✓ from before does not undo it
        question = nil
        opening = nil
        working = nil
        let waiting = queue.filter { PhoneUseResponder.same($0.job, live.job) }
        queue.removeAll { PhoneUseResponder.same($0.job, live.job) }
        lock.unlock()
        control("stop", live.job)
        if let open = open { reply(PhoneUseResponder.refusal(open.id, UseState.Refusal(code: "ended", message: UseState.ended))) }
        for request in waiting { reply(PhoneUseResponder.refusal(request.id, UseState.Refusal(code: "ended", message: UseState.ended))) }
        tell()
        drain()
        return true
    }

    /// The app lets go of this company (another one opens, or it is forgotten): nothing more is done for it, and nobody hears an answer.
    public func leave() {
        lock.lock()
        left = true
        let changed = over()
        queue = []
        question = nil
        opening = nil
        working = nil
        lock.unlock()
        if changed { tell() }
    }

    // MARK: steps

    /// Runs queued steps until one asks or opens something (its answer releases the rest) or none is left.
    private func drain() {
        lock.lock()
        if draining { lock.unlock(); return } // the running drainer picks up what came meanwhile: one step at a time
        draining = true
        lock.unlock()
        while true {
            lock.lock()
            if question != nil || opening != nil || working != nil || queue.isEmpty { draining = false; lock.unlock(); return }
            let request = queue.removeFirst()
            running = request.id
            lock.unlock()
            run(request)
            lock.lock()
            running = nil
            lock.unlock()
        }
    }

    private func run(_ request: Request) {
        lock.lock()
        let gone = left
        lock.unlock()
        if gone { return }
        if let hand = hand, hand.takes(request) { work(request, hand); return }
        switch request.op {
        case "done":
            reply(["id": request.id, "result": [:] as JSONObject])
            if isCurrent(request.job) { end() }
        case "say":
            say(request)
        case "shortcuts":
            if let refused = rules.step(request.job) { reply(PhoneUseResponder.refusal(request.id, refused)); return }
            reply(["id": request.id, "result": QuickOpen.list(pages())])
        case "open":
            open(request)
        default:
            reply(PhoneUseResponder.refusal(request.id, UseState.Refusal(code: "bad_request", message: "Unknown step \(request.op).")))
        }
    }

    /// Sets the hand up (HandDesk); every other op of the hand is a step.
    static let setupOp = "runner"

    /// A step of the hand: answered when it is done (or after handMs). Setting the hand up belongs to no job.
    private func work(_ request: Request, _ hand: HandWork) {
        let step = request.op != PhoneUseResponder.setupOp
        lock.lock()
        if left { lock.unlock(); return }
        if step, let refused = rules.step(request.job) { lock.unlock(); reply(PhoneUseResponder.refusal(request.id, refused)); return }
        serial += 1
        let mine = serial
        working = (request, mine)
        if step { put(request, line: nil, ask: false, labels: []) }
        // still under the lock: a Stop from here on finds the step with the hand
        hand.work(request, for: ObjectIdentifier(self)) { [weak self] result in self?.worked(mine, result) }
        lock.unlock()
        if step { tell() }
        after(PhoneUseResponder.handMs) { [weak self] in
            self?.worked(mine, .failure(UseState.Refusal(code: "unavailable", message: "This step took too long; whether it happened is not known. Look at the screen first.")))
        }
    }

    private func worked(_ mine: Int, _ result: Result<JSONObject, UseState.Refusal>) {
        lock.lock()
        guard let step = working, step.serial == mine else { lock.unlock(); return }
        working = nil
        lock.unlock()
        switch result {
        case .success(let value): reply(["id": step.request.id, "result": value])
        case .failure(let refused): reply(PhoneUseResponder.refusal(step.request.id, refused))
        }
        drain()
    }

    /// phone.open: answered once iOS says whether it opened (or after openMs).
    private func open(_ request: Request) {
        let found = QuickOpen.find(request.args, pages: pages())
        lock.lock()
        if left { lock.unlock(); return }
        if let refused = rules.step(request.job) { lock.unlock(); reply(PhoneUseResponder.refusal(request.id, refused)); return }
        if now() - request.came > PhoneUseResponder.touchMs {
            lock.unlock()
            reply(PhoneUseResponder.refusal(request.id, UseState.Refusal(code: "unavailable", message: PhoneUseResponder.late)))
            return
        }
        switch found {
        case .no(let code, let message):
            lock.unlock()
            reply(PhoneUseResponder.refusal(request.id, UseState.Refusal(code: code, message: message)))
        case .open(let target):
            guard let opener = onOpen else {
                lock.unlock()
                reply(PhoneUseResponder.refusal(request.id, UseState.Refusal(code: "unavailable", message: "This app cannot open anything right now.")))
                return
            }
            serial += 1
            let mine = serial
            opening = (request, target.title, mine)
            put(request, line: nil, ask: false, labels: [])
            lock.unlock()
            // before it opens: the activity can start only while Autark is in front, and it is the person's way back
            tell()
            after(PhoneUseResponder.openMs) { [weak self] in self?.opened(mine, .no(PhoneUseResponder.openWaits)) }
            lock.lock()
            let wanted = opening?.serial == mine // no Stop came meanwhile
            lock.unlock()
            if wanted { opener(target) { [weak self] outcome in self?.opened(mine, outcome) } }
        }
    }

    /// iOS answered, or took too long: the first of the two is the reply. `away`: Autark is behind what opened; `unsure`: iOS has not said
    /// that it opened.
    private func opened(_ mine: Int, _ outcome: Outcome) {
        lock.lock()
        guard let open = opening, open.serial == mine else { lock.unlock(); return }
        opening = nil
        lock.unlock()
        switch outcome {
        case .opened: reply(["id": open.request.id, "result": ["opened": open.title, "away": true] as JSONObject])
        case .left: reply(["id": open.request.id, "result": ["opened": open.title, "away": true, "unsure": true] as JSONObject])
        case .no(let problem): reply(PhoneUseResponder.refusal(open.request.id, UseState.Refusal(code: "unavailable", message: problem)))
        }
        drain()
    }

    /// phone.say: a line answers {ok: true} at once; a question waits for a tap (or "none" after askMs).
    private func say(_ request: Request) {
        let text = LiveState.oneLine(Json.str(request.args, "text") ?? "")
        if text.isEmpty {
            reply(PhoneUseResponder.refusal(request.id, UseState.Refusal(code: "bad_request", message: "phone.say needs a text.")))
            return
        }
        let wantsAnswer = request.args["ask"] as? Bool == true
        let asks = SayChoices.asks(request.args["buttons"], ask: wantsAnswer)
        let refused = rules.step(request.job)
        if !asks, let refused = refused, refused.code == "ended" {
            reply(PhoneUseResponder.refusal(request.id, refused))
            return
        }
        if !asks {
            show(request, line: text, ask: false, labels: [])
            reply(["id": request.id, "result": ["ok": true] as JSONObject])
            return
        }
        let labels = SayChoices.of(request.args["buttons"], ask: wantsAnswer)
        lock.lock()
        if let tap = early, tap.job == (request.job ?? ""), now() - tap.at <= Int64(PhoneUseResponder.askMs),
           tap.label == SayChoices.yes || tap.label == SayChoices.no || labels.contains(tap.label) {
            early = nil
            let answer = SayChoices.answer(tap.label)
            if answer == "yes" { rules.agreed(request.job) }
            lock.unlock()
            reply(["id": request.id, "result": ["answer": answer] as JSONObject])
            show(request, line: text, ask: false, labels: [])
            return
        }
        early = nil
        serial += 1
        let mine = serial
        question = (request, labels, mine)
        lock.unlock()
        show(request, line: text, ask: true, labels: labels)
        after(PhoneUseResponder.askMs) { [weak self] in self?.timeout(mine) }
    }

    /// No tap within askMs: the question answers "none" and the steps after it run.
    private func timeout(_ mine: Int) {
        lock.lock()
        guard let open = question, open.serial == mine else { lock.unlock(); return }
        question = nil
        lock.unlock()
        reply(["id": open.request.id, "result": ["answer": "none"] as JSONObject])
        show(open.request, line: nil, ask: false, labels: [])
        drain()
    }

    // MARK: the activity

    /// The activity after a step of `request`: its job and agent, the new line (nil keeps the last one), asking or not.
    private func show(_ request: Request, line: String?, ask: Bool, labels: [String]) {
        lock.lock()
        let changed = put(request, line: line, ask: ask, labels: labels)
        lock.unlock()
        if changed { tell() }
    }

    /// The newest content goes out, one at a time: a step's "working" never overtakes the Stop that came after it.
    private func tell() {
        telling.lock(); defer { telling.unlock() }
        if let latest = current { onShow(latest) }
    }

    /// Lock held. After leave() nothing changes any more; a job the person ended shows only its question.
    @discardableResult
    private func put(_ request: Request, line: String?, ask: Bool, labels: [String]) -> Bool {
        let job = request.job ?? ""
        if left { return false }
        if !ask && rules.isEnded(job) { return shown?.job == job && over() }
        if let by = request.by, !by.isEmpty { who = by }
        let previous = shown
        let keep = previous.flatMap { $0.job == job ? $0.line : nil } ?? ""
        let phase: LiveState.Phase = ask ? .asking : (rules.mode == .paused ? .paused : .working)
        shown = LiveState(job: job, by: who, line: line ?? keep, ask: ask, buttons: labels, state: phase, at: now())
        return true
    }

    /// The same content with the mode the person's button set (paused / working).
    private func restate() {
        lock.lock()
        guard var next = shown, next.state != .ended else { lock.unlock(); return }
        if next.state != .asking { next.state = rules.mode == .paused ? .paused : .working }
        next.at = now()
        shown = next
        lock.unlock()
        tell()
    }

    /// The run is over (done or Stop): state ended, no question, no buttons – the app closes the activity a few seconds later.
    private func end() {
        lock.lock()
        let changed = over()
        lock.unlock()
        if changed { tell() }
    }

    /// Lock held: a step of the next job can't slip in between and be ended with this one.
    private func over() -> Bool {
        hand?.rest(ObjectIdentifier(self))
        guard var next = shown, next.state != .ended else { return false }
        next.state = .ended
        next.ask = false
        next.buttons = []
        next.at = now()
        shown = next
        return true
    }

    /// A reply to the PC, remembered by its request id for the PC's resend.
    private func reply(_ value: JSONObject) {
        lock.lock()
        if left { lock.unlock(); return }
        if let id = Json.str(value, "id") {
            answered.removeAll { $0.id == id }
            answered.append((id, value))
            if answered.count > PhoneUseResponder.answeredKept { answered.removeFirst() }
        }
        lock.unlock()
        onReply(value)
    }

    /// `job`: the one the person acted on; another job's step may be shown by now.
    private func control(_ action: String, _ job: String?) {
        lock.lock()
        let job = job ?? rules.currentJob ?? ""
        lock.unlock()
        onControl(["job": job, "action": action])
    }

    /// True when `job` is the activity's (an older activity's button acts on nothing).
    private func isCurrent(_ job: String?) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let shown = shown else { return false }
        return PhoneUseResponder.same(shown.job, job)
    }

    /// True when `job` is the activity's and it has not ended (Pause / Continue / Stop act on nothing else).
    private func isLive(_ job: String?) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let shown = shown, shown.state != .ended else { return false }
        return PhoneUseResponder.same(shown.job, job)
    }

    private static func same(_ a: String?, _ b: String?) -> Bool { (a ?? "") == (b ?? "") }

    static func refusal(_ id: String, _ refusal: UseState.Refusal) -> JSONObject {
        ["id": id, "error": ["code": refusal.code, "message": refusal.message] as JSONObject]
    }
}
