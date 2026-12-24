// One thing after the other (My ID), as the desktop's runtime/person/turns.ts. What the person's devices say is worked off one message at a
// time, with a pause after each that is at least as long as the work was, so half of the time belongs to the rest however much comes in.
// The devices take turns: one that sends a hundred messages waits behind its own, and the others behind one of them.
// The first thing is done at once, before `add` returns. Nothing is dropped here: how much may wait is for the line, which ends when
// too much of it does (PersonLine), and for the accounts, which count a message when it comes in (PersonPatience).
// Owns: the order and the pause. Never: what is done, a thread (everything of My ID runs on its owner's one queue, the timers too).
import Foundation

/// Does `work` after that many milliseconds, on the owner's queue; what it returns calls it off.
typealias PersonTimers = (_ milliseconds: Int64, _ work: @escaping () -> Void) -> () -> Void

final class PersonTurns {
    static let pause: Int64 = 20
    /// A clock that jumped says nothing about how long the work was.
    private static let longest: Int64 = 1_000

    private let timers: PersonTimers
    private let now: () -> Int64
    /// The first one is next.
    private var waiting = [(key: PersonKey?, work: [() -> Void])]()
    private var resting: (() -> Void)?
    private var atWork = false
    private var stopped = false

    init(_ timers: @escaping PersonTimers, now: @escaping () -> Int64) {
        self.timers = timers
        self.now = now
    }

    /// `key`: whose turn it is; nil: this device itself, beside the others.
    func add(_ key: PersonKey?, _ work: @escaping () -> Void) {
        if stopped { return }
        if let at = waiting.firstIndex(where: { $0.key == key }) { waiting[at].work.append(work) } else { waiting.append((key: key, work: [work])) }
        if !atWork, resting == nil { next() }
    }

    func stop() {
        stopped = true
        waiting = []
        resting?()
        resting = nil
    }

    private func next() {
        if waiting.isEmpty { return }
        var one = waiting.removeFirst()
        let work = one.work.removeFirst()
        if !one.work.isEmpty { waiting.append(one) } // behind all others
        let began = now()
        atWork = true
        work()
        atWork = false
        if stopped { return }
        let rest = min(PersonTurns.longest, max(PersonTurns.pause, now() - began))
        resting = timers(rest) { [weak self] in
            self?.resting = nil
            self?.next()
        }
    }
}
