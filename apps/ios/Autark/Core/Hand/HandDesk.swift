// Owns: whether this iPhone has a hand – the control part's port and secret as the PC's setup step (`runner`) gave them, whether it
// answers right now, and the queue on which its steps run one after another. A control part that is not running is started while Autark
// is in front (`launch`); a step is tried only after its greeting, so nothing is ever done twice.
// Never: shows anything, or keeps the secret anywhere but where `keep` puts it (the keychain, this device only).
import Foundation

public final class HandDesk: HandWork {
    /// The PC's setup step: {port, token} sets the control part up, {port: 0} forgets it, {start: true} starts it; the answer is {ready}.
    public static let setupOp = PhoneUseResponder.setupOp
    /// How long a started control part may take until it answers.
    static let startMs = 25_000
    /// A step that touches is not begun later than this after it came.
    static let lateMs: Int64 = 6000
    static let looks: Set<String> = ["alive", "state", "screenshot", "ui_tree"]

    /// `ready` changed – on the hand's queue.
    public var onReady: (Bool) -> Void = { _ in }
    /// A step runs (true) or every company's run is over (false) – on any thread, under the lock: it must not ask the desk anything.
    public var onBusy: (Bool) -> Void = { _ in }

    private let keep: (String?) -> Void
    private let launch: () -> Bool
    private let pause: (Int) -> Void
    private let steps = DispatchQueue(label: "autark-hand")
    private let lock = NSLock()
    private var client: RunnerClient?
    private var answers = false
    /// The steps that wait or run, each with the company it is for; `over` once that company's run ended.
    private final class Step {
        let who: ObjectIdentifier
        var over = false
        init(_ who: ObjectIdentifier) { self.who = who }
    }
    private var asked: [Step] = []
    private var running: Step?
    private var busy = Set<ObjectIdentifier>()
    /// The last screen `moon` answered with: its next touch is decided on it (on the queue).
    private var seen: MoonShot?

    /// `kept`: what `keep` last stored; `launch`: opens the control part's app, false when it cannot now (waits, never the main thread).
    public init(kept: String?, keep: @escaping (String?) -> Void, launch: @escaping () -> Bool,
                pause: @escaping (Int) -> Void = { usleep(UInt32($0) * 1000) }) {
        self.keep = keep
        self.launch = launch
        self.pause = pause
        client = RunnerAccess(kept: kept).map { RunnerClient(access: $0) }
    }

    /// The control part answered when it was last asked.
    public var ready: Bool { lock.lock(); defer { lock.unlock() }; return answers }
    private var current: RunnerClient? { lock.lock(); defer { lock.unlock() }; return client }

    /// Asks again whether it answers (the app came to the front, a link to the PC stands).
    public func check() {
        guard current != nil else { return }
        steps.async { [weak self] in _ = self?.probe() }
    }

    public func takes(_ request: PhoneUseResponder.Request) -> Bool {
        if request.op == HandDesk.setupOp { return true }
        guard current != nil, RunnerHand.steps.contains(request.op) else { return false }
        guard request.op == "open" else { return true }
        // one of phone.shortcuts that is no app (a settings page, a Shortcut): iOS opens it itself
        guard let shortcut = Json.str(request.args["shortcut"] as? JSONObject ?? [:], "id") else { return ready }
        return ready && shortcut.hasPrefix("app:")
    }

    public func work(_ request: PhoneUseResponder.Request, for who: ObjectIdentifier, _ done: @escaping (Result<JSONObject, UseState.Refusal>) -> Void) {
        let setup = request.op == HandDesk.setupOp
        let mine = Step(who)
        if !setup {
            lock.lock()
            asked.append(mine)
            busy.insert(who)
            onBusy(true)
            lock.unlock()
        }
        steps.async { [weak self] in
            guard let self = self else { return }
            do { done(.success(try setup ? self.setUp(request.args) : self.turn(mine) { try self.step(request, mine) })) }
            catch { done(.failure(error as? UseState.Refusal ?? UseState.Refusal(code: "unavailable", message: "\(error)"))) }
        }
    }

    public func rest(_ who: ObjectIdentifier) {
        lock.lock(); defer { lock.unlock() }
        for step in asked where step.who == who { step.over = true }
        if running?.who == who { client?.halt() }
        busy.remove(who)
        if busy.isEmpty { onBusy(false) }
    }

    // MARK: on the queue

    /// A step whose run ended while it waited is not begun; one that runs is halted before its next command (rest). The halt goes with it.
    private func turn(_ mine: Step, _ step: () throws -> JSONObject) throws -> JSONObject {
        lock.lock()
        let over = mine.over
        if !over { running = mine }
        lock.unlock()
        defer {
            lock.lock()
            asked.removeAll { $0 === mine }
            running = nil
            client?.resume()
            lock.unlock()
        }
        if over { throw UseState.Refusal(code: "ended", message: UseState.ended) }
        return try step()
    }

    private func setUp(_ args: JSONObject) throws -> JSONObject {
        if let port = RunnerRequest.whole(args["port"]) {
            if port == 0 {
                current?.end()
                replace(nil)
                keep(nil)
                say(false)
                return ["ready": false]
            }
            guard let access = RunnerAccess(port: String(port), token: Json.str(args, "token")) else {
                throw UseState.Refusal(code: "bad_request", message: "The control part needs a port from 49152 to 65535 and a token of 64 hex characters.")
            }
            if current?.access != access {
                current?.close()
                replace(RunnerClient(access: access))
                keep(access.kept)
            }
        }
        if probe() { return ["ready": true] }
        return ["ready": args["start"] as? Bool == true && current != nil && start()]
    }

    private func step(_ request: PhoneUseResponder.Request, _ mine: Step) throws -> JSONObject {
        guard let client = current else { throw UseState.Refusal(code: "unavailable", message: "The control part is not set up on this iPhone.") }
        let began = Clock.nowMs()
        do { _ = try client.hello() } catch let failure as RunnerClient.Failure {
            guard failure.code == "gone", start({ !self.isOver(mine) }) else {
                if isOver(mine) { throw UseState.Refusal(code: "ended", message: UseState.ended) }
                say(false)
                throw UseState.Refusal(code: "unavailable", message: "\(failure.message) Start it from the PC, or open Autark Control on the iPhone.")
            }
        }
        say(true)
        // the PC may have stopped waiting while the control part started: then nothing may be touched any more
        if Clock.nowMs() - began > HandDesk.lateMs && !HandDesk.looks.contains(request.op) {
            throw UseState.Refusal(code: "unavailable", message: "The control part on this iPhone has only just started. Nothing was touched; the step can be done again now.")
        }
        let hand = RunnerHand(client: client, pause: pause)
        guard request.op == "moon" else { return try hand.run(request.op, request.args) }
        let answer = try MoonOnHand.step(request.args, last: seen, hand: hand)
        seen = answer.shot
        return answer.reply
    }

    private func replace(_ next: RunnerClient?) { lock.lock(); client = next; lock.unlock() }

    private func probe() -> Bool {
        let up = current.map { (try? $0.hello()) != nil } ?? false
        say(up)
        return up
    }

    private func isOver(_ step: Step) -> Bool { lock.lock(); defer { lock.unlock() }; return step.over }

    /// Opens the control part's app and waits until it answers, as long as `wanted`.
    private func start(_ wanted: () -> Bool = { true }) -> Bool {
        guard wanted(), launch() else { return false }
        for _ in 0..<(HandDesk.startMs / 500) {
            guard wanted() else { return false }
            pause(500)
            if probe() { return true }
        }
        return false
    }

    private func say(_ up: Bool) {
        lock.lock()
        let changed = answers != up
        answers = up
        lock.unlock()
        if changed { onReady(up) }
    }
}
