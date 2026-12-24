// Owns: time for the tests of My ID that must not wait: `at` is the clock, and a timer runs when the test lets the time pass, as the
// desktop's test/unit/person/timers.ts. Never: a test, a real timer.
import Foundation
@testable import AutarkCore

final class TestTime {
    var at: Int64
    private var next = 0
    private var due = [(id: Int, at: Int64, run: () -> Void)]()

    init(_ at: Int64 = 0) { self.at = at }

    var waiting: Int { due.count }

    /// PersonTimers.
    func set(_ milliseconds: Int64, _ work: @escaping () -> Void) -> () -> Void {
        next += 1
        let id = next
        due.append((id: id, at: at + milliseconds, run: work))
        return { [weak self] in self?.due.removeAll { $0.id == id } }
    }

    /// Lets this much time pass and runs what is due, in order. Without a number: until nothing waits any more.
    func run(_ milliseconds: Int64? = nil) {
        let end = milliseconds.map { at + $0 }
        var steps = 0
        while let first = due.min(by: { $0.at != $1.at ? $0.at < $1.at : $0.id < $1.id }), end == nil || first.at <= end! {
            steps += 1
            precondition(steps < 100_000, "it never comes to rest")
            due.removeAll { $0.id == first.id }
            at = max(at, first.at)
            first.run()
        }
        if let end = end { at = max(at, end) }
    }
}
