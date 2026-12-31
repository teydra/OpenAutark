// Owns: the introduced data channel of the interop test's phone on Linux, where the core has no WebRTC: the real channel runs in the
// harness (Tools/e2e-pc.mjs, werift), one per connection to its loopback port, as lines of JSON. The introduction, its checked
// descriptions, the frames and the handshake stay the core's own. Not shipped: the app uses Autark/App/RTCLink.swift.
import Foundation
@testable import AutarkCore

final class BridgeLink: LinkPipe {
    private static let unavailable = AutarkError("No direct connection to this device.")
    private let tcp: TcpConnection
    private let described = Future<String>()
    private let opened = Future<Bool>()
    private let proved = Locked(false)
    private let closedFlag = Locked(false)
    private let sender = NSRecursiveLock() // a message in pieces, and each line whole
    private let lock = NSLock()
    private weak var listener: PipeListener?
    private var frames: DirectFrames // the reader's alone
    let direct = true
    var isClosed: Bool { closedFlag.value }

    init(port: Int, pairing: Bool) throws {
        guard let tcp = TcpConnection.connect(port: port) else { throw Self.unavailable }
        self.tcp = tcp
        frames = DirectFrames(pairing: pairing)
    }

    func open(within: TimeInterval, _ exchange: (String) throws -> String) throws {
        spawn("bridge-reader") { [self] in read() }
        tell("start")
        let answer = try exchange(try described.get(timeout: 10))
        tell("answer", ["sdp": answer])
        do { _ = try opened.get(timeout: within) } catch { throw NoDirectPath() }
    }

    func listen(_ target: PipeListener) { lock.guarded { listener = target } }
    func trusted() { proved.value = true }

    func sendText(_ text: String) {
        if text.utf8.count > DirectFrames.piece || !send(Crypto.utf8(text), text: true) { close() }
    }

    func sendBinary(_ data: Bytes) {
        if !sender.guarded({ DirectFrames.send(data, using: { send($0, text: false) }) }) { close() }
    }

    /// The harness lets the last message drain, says `closed`, and the reader ends the line.
    func close() {
        if closedFlag.with({ old in defer { old = true }; return old }) { return }
        described.fail(Self.unavailable)
        opened.fail(Self.unavailable)
        tell("close")
        lock.guarded { listener }?.closed()
    }

    private func send(_ data: Bytes, text: Bool) -> Bool {
        !isClosed && tell("data", ["text": text, "data": Crypto.b64Std(data)])
    }

    @discardableResult
    private func tell(_ op: String, _ fields: JSONObject = [:]) -> Bool {
        var frame = fields
        frame["rtc"] = 1
        frame["op"] = op
        let line = Crypto.utf8(Json.write(frame)) + [10]
        return sender.guarded { tcp.write(line) }
    }

    private func read() {
        var buffer = Bytes()
        var ended = false
        while !ended, let part = tcp.read(max: 64 * 1024) {
            buffer.append(contentsOf: part)
            while !ended, let end = buffer.firstIndex(of: 10) {
                ended = !take(Crypto.string(Bytes(buffer[..<end])))
                buffer.removeFirst(end + 1)
            }
        }
        close()
        tcp.shutdown()
    }

    /// One line of the harness; false once the channel is over.
    private func take(_ line: String) -> Bool {
        guard let frame = try? Json.object(line) else { return false }
        switch Json.str(frame, "op") {
        case "local": described.complete(Json.str(frame, "sdp") ?? "")
        case "open": opened.complete(true)
        case "data":
            if isClosed { break } // on its way as this side closed
            let text = frame["text"] as? Bool == true
            guard text || proved.value, let data = Json.str(frame, "data").flatMap(Crypto.fromB64Std),
                  let target = lock.guarded({ listener }) else { return false }
            do {
                if let message = try frames.receive(data, text: text) { target.message(message, text: text) }
            } catch { return false }
        default: return false
        }
        return true
    }
}
