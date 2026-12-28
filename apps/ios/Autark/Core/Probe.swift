// Owns: the question whether a socket still lives, asked when the app comes to the front or the network changed (RelayLink and DirectPipe,
// one each): a ping goes out, and whatever arrives from then on is the answer. A socket without an answer once ended after 2 s, and a
// busy PC, a radio waking up or a weak Wi-Fi takes longer than that: a healthy link was ended and built anew. Now it is late after
// `lateMs` – what may take its place is opened beside it (PhoneConnection) and nothing ends yet – and ends after `deadMs`. Five seconds,
// because the page gives a silent line up after about seven, and the way that may have to take over needs one or two of them.
// iOS stops the app while it is away: a question whose time ran out there was never given its time, so it is asked again.
// Ported from relay/Probe.java.
// Never: opens what takes its place, or ends a socket something arrived from.
import Foundation

final class Probe {
    static let lateMs: Int64 = 2_000
    static let deadMs: Int64 = 5_000
    /// An answer looked for this much later than planned: the app was stopped in between.
    private static let stoppedMs: Int64 = 1_000

    private let socket: WebSocketLink
    private let now: () -> Int64
    private let lock = NSLock()
    /// The oldest question still open: when it was asked, and how many frames had come until then.
    private var asked: (at: Int64, frames: Int)?

    init(_ socket: WebSocketLink, now: @escaping () -> Int64 = Door.upMs) { self.socket = socket; self.now = now }

    /// Pings now and ends the socket when nothing arrives within deadMs; while a question is open, its time goes on.
    func ask() {
        let at = now(), frames = socket.frames
        let open = lock.guarded { () -> Bool in
            if let asked, asked.frames == frames, at - asked.at < Probe.deadMs { return true }
            asked = (at, frames)
            return false
        }
        if open { return }
        later(milliseconds: Int(Probe.deadMs)) { [self] in look(at, frames) }
        do { try socket.ping() } catch { socket.kill() }
    }

    /// The answer is owed for lateMs, and the socket has not ended.
    var late: Bool { lock.guarded { asked.map { $0.frames == socket.frames && now() - $0.at >= Probe.lateMs } ?? false } && !socket.isClosed }

    private func look(_ at: Int64, _ frames: Int) {
        // a newer question has its own look
        guard socket.frames == frames, !socket.isClosed, lock.guarded({ asked?.at == at }) else { return }
        if now() - at > Probe.deadMs + Probe.stoppedMs { ask() } else { socket.kill() }
    }

    /// Asked before anything takes the place of a socket that is late: one that was busy answers in the same moment as it takes a new
    /// socket, so there is a blink to hear it. False: it answered, or ended.
    static func stillLate(_ late: () -> Bool) -> Bool {
        for _ in 0..<10 where late() { Thread.sleep(forTimeInterval: 0.01) }
        return late()
    }
}
