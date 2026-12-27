// Owns: how long "<agent> is using this phone" may say that the AI works while Autark is behind something else. iOS suspends an app that
// is behind after a short while, and nobody could take the line off the Lock Screen then: the PC's `done` no longer arrives. So as long as
// both hold – the activity says working, Autark is behind – this holds iOS's background time (hold), and once that runs out without a
// `done`, the activity goes (close). A pause and a question are not working: they stay for the person to answer.
// Never: touches UIKit or ActivityKit itself (App/Quick/LiveController gives it the time and the two ends), or runs on more than one thread.
import Foundation

public final class BehindWatch {
    /// How often the time that is left is looked at.
    public static let checkMs = 2_000
    /// With less than this many seconds left the activity goes: ending it takes a moment too.
    public static let closeSeconds = 8.0

    private let after: (Int, @escaping () -> Void) -> Void
    private let remaining: () -> Double
    private let hold: () -> Bool
    private let release: () -> Void
    private let close: () -> Void
    private var working = false
    private var behind: Bool
    private var watching = false
    /// Which watch a timer belongs to: one from an earlier watch does nothing.
    private var serial = 0

    /// `remaining`: seconds until iOS suspends the app; `hold` asks iOS for background time (false: there is none), `release` gives it back;
    /// `close` ends the activity and gives the time back itself, once it is through.
    public init(behind: Bool, after: @escaping (Int, @escaping () -> Void) -> Void, remaining: @escaping () -> Double,
                hold: @escaping () -> Bool, release: @escaping () -> Void, close: @escaping () -> Void) {
        self.behind = behind
        self.after = after
        self.remaining = remaining
        self.hold = hold
        self.release = release
        self.close = close
    }

    /// The activity says that the AI works (false: none runs, or it is paused or asks).
    public func set(working: Bool) {
        self.working = working
        changed()
    }

    public func set(behind: Bool) {
        self.behind = behind
        changed()
    }

    /// The time is over, also when iOS says so itself (the background task's expiration).
    public func limit() {
        guard watching else { return }
        watching = false
        working = false
        serial += 1
        close()
    }

    private func changed() {
        let wanted = working && behind
        guard wanted != watching else { return }
        watching = wanted
        serial += 1
        guard wanted else { release(); return }
        if hold() { check(serial) } else { limit() }
    }

    private func check(_ mine: Int) {
        guard watching, mine == serial else { return }
        if remaining() < BehindWatch.closeSeconds { limit(); return }
        after(BehindWatch.checkMs) { [weak self] in self?.check(mine) }
    }
}
