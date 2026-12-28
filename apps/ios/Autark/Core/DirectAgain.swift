// Owns: when a page that was left on the tunnel tries the direct way again. After a network change the address often answers only a
// moment later, so one try is not enough, and a page nobody touches stayed on the meeting server's slow way. The first try comes one
// step after the tunnel took the page, the next ones after 1, 2 and 5 minutes, then every 5; the app coming forward or another network
// starts over at once. An iPhone stops the connection's loop while the app is away: a step that fell due there is taken when it runs
// again. Where a direct way is likely (Known.likely: the PC is in the phone's own network, or was direct until a moment ago) the waits
// after 5, 10 and 20 seconds come before the steps. The caller names the time, always of a clock that is never set back (Door.now).
// Known counts the tries of each PC the server does not list the same way. Ported from relay/DirectAgain.java.
// Never: dials anything (PhoneConnection.tryDirect does), or closes the tunnel.
import Foundation

final class DirectAgain {
    static let steps: [Int64] = [30_000, 60_000, 120_000, 300_000]
    /// Before the steps, where a direct way is likely.
    static let soon: [Int64] = [5_000, 10_000, 20_000]

    private let steps: [Int64]
    private let lock = NSLock()
    private var failures = 0
    private var quick = 0
    /// When the next try is due; nil while none is planned.
    private var dueAt: Int64?
    /// Is a direct way likely now? Asked only when a wait is planned, and never under the lock.
    var likely: () -> Bool = { false }

    /// `steps`: the waits between two tries in milliseconds, the last one repeats (tests shorten them).
    init(steps: [Int64] = DirectAgain.steps) { self.steps = steps }

    private var step: Int64 { steps[min(failures, steps.count - 1)] }

    /// The next of the quick waits, never longer than the step; nil: they are used up.
    private func soonStep() -> Int64? {
        guard quick < DirectAgain.soon.count else { return nil }
        quick += 1
        return min(DirectAgain.soon[quick - 1], step)
    }

    /// The page is on the tunnel: the first try waits one step, unless one is planned already.
    func onTunnel(_ now: Int64) {
        guard lock.guarded({ dueAt == nil }) else { return }
        let sure = likely()
        lock.guarded { if dueAt == nil { dueAt = now + ((sure ? soonStep() : nil) ?? step) } }
    }

    /// No tunnel to improve: nothing is planned, and the next one starts at the first step. The quick waits are not given anew: a Wi-Fi
    /// that drops each link must not move the page back and forth.
    func reset() { lock.guarded { failures = 0; dueAt = nil } }

    /// The app came forward or the network changed: the next try is due now and everything starts over.
    func now() { lock.guarded { failures = 0; quick = 0; dueAt = 0 } }

    /// The next try is due now and the steps start over, the quick waits do not.
    func startOver() { lock.guarded { failures = 0; dueAt = 0 } }

    /// The steps start over after a try that just missed: the next one waits the first step at most.
    func fromTheTop(_ now: Int64) { lock.guarded { failures = 0; dueAt = min(dueAt ?? Int64.max, now + step) } }

    /// The direct way had stood for a while: the quick waits count from the first again.
    func stood() { lock.guarded { quick = 0 } }

    func due(_ now: Int64) -> Bool { lock.guarded { dueAt.map { now >= $0 } ?? false } }

    /// Takes the due try (false: none is due). now() during the dial plans the next one and is not lost.
    func begin(_ now: Int64) -> Bool {
        lock.guarded {
            guard let at = dueAt, now >= at else { return false }
            dueAt = nil
            return true
        }
    }

    /// The try found nothing: the next one comes soon where the direct way is likely, else it waits one step longer.
    func failed(_ now: Int64) {
        let sure = likely()
        lock.guarded {
            if dueAt == 0 { return }
            if sure, let wait = soonStep() { dueAt = now + wait; return }
            failures += 1
            dueAt = now + step
        }
    }

    /// Milliseconds until the next try (Int64.max: none is planned).
    func waitMs(_ now: Int64) -> Int64 { lock.guarded { dueAt.map { max(0, $0 - now) } ?? Int64.max } }
}
