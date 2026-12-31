// Owns: the Autark app's end of the runner protocol (apps/ios/Runner/COMMANDS.md) on this iPhone's own loopback: connect, check that
// the other side holds the same token before anything is asked of it, one command at a time, a fresh connection when the last one is
// old (the runner closes after 60 s of silence) or broken. A command that acts is never sent twice: when the line breaks after it went
// out, the caller hears "unsure" and looks at the screen.
// Never: runs on the main thread (every call waits), sends the token, or logs what the screen holds.
import Foundation

/// Where the runner listens and the secret both sides agreed on at setup.
public struct RunnerAccess: Equatable {
    public let port: Int
    public let token: Bytes

    public init(port: Int, token: Bytes) {
        self.port = port
        self.token = token
    }

    /// From what the PC sends and the keychain keeps ("49500:<64 hex>").
    public init?(port: String?, token: String?) {
        guard let port = RunnerWire.port(port), let token = RunnerWire.token(token) else { return nil }
        self.init(port: Int(port), token: token)
    }

    public init?(kept: String?) {
        let parts = (kept ?? "").split(separator: ":").map(String.init)
        guard parts.count == 2 else { return nil }
        self.init(port: parts[0], token: parts[1])
    }

    public var kept: String { "\(port):\(Crypto.hex(token))" }
}

public final class RunnerClient {
    /// What went wrong: the runner's own code (RunnerCode), or `gone` (nobody listens), `stranger` (another program holds the port or
    /// the tokens differ), `unsure` (the line broke while a command ran).
    public struct Failure: Error, Equatable {
        public let code: String
        public let message: String

        public init(_ code: String, _ message: String) {
            self.code = code
            self.message = message
        }
    }

    /// The commands that change what is on the screen.
    static let touches: Set<String> = ["tap", "swipe", "text", "button", "open"]
    /// A connection silent for longer is replaced before use.
    static let freshMs: Int64 = 45_000

    public let access: RunnerAccess
    private let now: () -> Int64
    private let lock = NSLock()
    private let flag = NSLock()
    private var halted = false
    private var touchBy: Int64?
    private var line: TcpConnection?
    private var reader = RunnerFrameReader(jsonMax: RunnerWire.answerJsonMax, binMax: RunnerWire.answerBinMax)
    private var usedAt: Int64 = 0
    private var lastId = 0
    /// The runner's welcome: {runner, device, screen, caps, limits}.
    private var greeting: JSONObject = [:]

    public init(access: RunnerAccess, now: @escaping () -> Int64 = Clock.nowMs) {
        self.access = access
        self.now = now
    }

    deinit { line?.shutdown() }

    /// The runner's welcome after a (new or standing) connection.
    public func hello() throws -> JSONObject {
        lock.lock(); defer { lock.unlock() }
        try connectIfNeeded()
        return greeting
    }

    /// The person said Stop: no further command goes out until resume().
    public func halt() { flag.lock(); halted = true; flag.unlock() }
    public func resume() { flag.lock(); halted = false; flag.unlock() }
    private var stopped: Bool { flag.lock(); defer { flag.unlock() }; return halted }

    /// A step begins: its first touch goes out by `touchBy` or not at all, since the PC may have given up by then and ask for it again.
    /// What follows that touch belongs to the same step and runs on.
    public func begin(touchBy: Int64) { flag.lock(); self.touchBy = touchBy; flag.unlock() }
    private func mayTouch() -> Bool {
        flag.lock(); defer { flag.unlock() }
        if let until = touchBy, now() > until { return false }
        touchBy = nil
        return true
    }

    /// One command and its answer. `waitMs`: the runner's own limit for it; the line gets a little more.
    public func call(_ op: String, _ args: JSONObject = [:], waitMs: Int) throws -> (json: JSONObject, binary: Bytes) {
        lock.lock(); defer { lock.unlock() }
        if !stopped { try connectIfNeeded() }
        if stopped { throw Failure("ended", UseState.ended) } // also a Stop that came while it connected
        if RunnerClient.touches.contains(op) && !mayTouch() {
            throw Failure("late", "The iPhone took too long to get to this step. Nothing was touched; the step can be done again now.")
        }
        do {
            return try ask(op, args, waitMs: waitMs + 2000)
        } catch let failure as Failure {
            if failure.code == "unsure" || failure.code == RunnerCode.timeout.rawValue { drop() }
            throw failure
        }
    }

    /// Tells the runner to end itself (setup changed or the person switched it off).
    public func end() {
        lock.lock(); defer { lock.unlock() }
        if (try? connectIfNeeded()) != nil { _ = try? ask("end", [:], waitMs: 2000) }
        drop()
    }

    public func close() {
        lock.lock(); defer { lock.unlock() }
        drop()
    }

    // MARK: the line (lock held)

    private func drop() {
        line?.shutdown()
        line = nil
    }

    private func connectIfNeeded() throws {
        if line != nil && now() - usedAt < RunnerClient.freshMs { return }
        drop()
        guard let fresh = TcpConnection.connect(port: access.port) else {
            throw Failure("gone", "The control part on this iPhone is not running.")
        }
        line = fresh
        reader = RunnerFrameReader(jsonMax: RunnerWire.answerJsonMax, binMax: RunnerWire.answerBinMax)
        do {
            try greet(fresh)
        } catch {
            drop()
            if let failure = error as? Failure, failure.code == "unsure" { throw Failure("gone", "The control part on this iPhone is there but does not answer.") }
            throw Failure("stranger", "What answers on this iPhone's port \(access.port) is not the control part set up with this app.")
        }
    }

    private func greet(_ fresh: TcpConnection) throws {
        let until = now() + 5000
        _ = fresh.write(RunnerWire.preamble)
        while true {
            if let echo = reader.take(RunnerWire.preamble.count) {
                guard echo == RunnerWire.preamble else { throw Failure("stranger", "") }
                break
            }
            try more(until)
        }
        let nonce = Crypto.random(16)
        let hello = try ask("hello", ["v": RunnerWire.version, "nonce": Crypto.hex(nonce)], waitMs: 5000).json
        guard let theirs = RunnerWire.hexBytes(Json.str(hello, "nonce"), count: 16), let proof = RunnerWire.hexBytes(Json.str(hello, "proof"), count: 32),
              Crypto.constantEquals(proof, Crypto.hmacSHA256(key: access.token, data: Bytes(RunnerWire.runnerLabel.utf8) + nonce + theirs))
        else { throw Failure("stranger", "") }
        let mine = RunnerWire.proof(token: access.token, label: RunnerWire.pcLabel, pcNonce: nonce, runnerNonce: theirs)
        greeting = try ask("auth", ["proof": mine], waitMs: 5000).json
    }

    private func ask(_ op: String, _ args: JSONObject, waitMs: Int) throws -> (json: JSONObject, binary: Bytes) {
        guard let line = line else { throw Failure("gone", "The control part on this iPhone is not running.") }
        lastId += 1
        let id = lastId
        var request = args
        request["id"] = id
        request["op"] = op
        guard line.write(RunnerWire.frame(request)) else { throw broken }
        let until = now() + Int64(waitMs)
        while true {
            guard let answer = try next() else { try more(until); continue }
            guard Json.num(answer.json, "id", -1) == id else { continue } // a late answer to an earlier command
            usedAt = now()
            if answer.json["ok"] as? Bool == true { return answer }
            let error = answer.json["error"] as? JSONObject ?? [:]
            throw Failure(Json.str(error, "code") ?? "internal", Json.str(error, "message") ?? "The control part gave no reason.")
        }
    }

    private func next() throws -> (json: JSONObject, binary: Bytes)? {
        do { return try reader.next() } catch { throw broken }
    }

    /// Waits for more bytes, at most until `until`.
    private func more(_ until: Int64) throws {
        let left = until - now()
        guard left > 0, let bytes = line?.read(max: 262_144, timeoutSeconds: Int((left + 999) / 1000)) else { throw broken }
        reader.push(bytes)
    }

    private var broken: Failure {
        Failure("unsure", "The control part did not answer; whether this step happened is not known. Look at the screen first.")
    }
}
