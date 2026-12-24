// Owns: when a page that was left on the tunnel tries the direct way again. After a network change the address often answers only a
// moment later, so one try is not enough, and a page nobody touches stayed on the meeting server's slow way. The first try comes one
// step after the tunnel took the page, the next ones after 1, 2 and 5 minutes, then every 5; the app coming forward or another network
// starts over at once. An iPhone stops the connection's loop while the app is away: a step that fell due there is taken when it runs
// again. The caller names the time, always of a clock that is never set back (Door.now). Ported from relay/DirectAgain.java.
// Never: dials anything (PhoneConnection.tryDirect does), or closes the tunnel.
import Foundation

final class DirectAgain {
    static let steps: [Int64] = [30_000, 60_000, 120_000, 300_000]

    private let steps: [Int64]
    private let lock = NSLock()
    private var failures = 0
    /// When the next try is due; nil while none is planned.
    private var dueAt: Int64?

    /// `steps`: the waits between two tries in milliseconds, the last one repeats (tests shorten them).
    init(steps: [Int64] = DirectAgain.steps) { self.steps = steps }

    private var step: Int64 { steps[min(failures, steps.count - 1)] }

    /// The page is on the tunnel: the first try waits one step, unless one is planned already.
    func onTunnel(_ now: Int64) { lock.guarded { if dueAt == nil { dueAt = now + step } } }

    /// No tunnel to improve: nothing is planned, and the next one starts at the first step.
    func reset() { lock.guarded { failures = 0; dueAt = nil } }

    /// The app came forward or the network changed: the next try is due now and the steps start over.
    func now() { lock.guarded { failures = 0; dueAt = 0 } }

    func due(_ now: Int64) -> Bool { lock.guarded { dueAt.map { now >= $0 } ?? false } }

    /// Takes the due try (false: none is due). now() during the dial plans the next one and is not lost.
    func begin(_ now: Int64) -> Bool {
        lock.guarded {
            guard let at = dueAt, now >= at else { return false }
            dueAt = nil
            return true
        }
    }

    /// The try found nothing: the next one waits one step longer.
    func failed(_ now: Int64) { lock.guarded { if dueAt != 0 { failures += 1; dueAt = now + step } } }

    /// Milliseconds until the next try (Int64.max: none is planned).
    func waitMs(_ now: Int64) -> Int64 { lock.guarded { dueAt.map { max(0, $0 - now) } ?? Int64.max } }
}
