// Owns: the one waiting rule on the iPhone (Einfach-Runde 2 point 27, 30.11.2026) – the paces and the formula of
// apps/desktop/src/shared/flow/again.ts and the Android app's phoneuse/Again.java, so every device waits the same: every try
// again – a socket, a link to a PC, something a person made waiting for its receiver – waits first × 2^(tries−1), at most max,
// with one of five paces named for what it protects; a hint the other side gave (a retry-after) wins when it is longer.
// Never: holds a timer or state (the caller counts its tries and sets its timer).
import Foundation

public enum Again {
    /// The wait before the first try again, and the longest wait (reached by doubling), in milliseconds.
    public struct Pace: Equatable {
        public let first: Int64
        public let max: Int64
    }

    /// The phone's links while the app is in front (a person waits for it): fast first, never more than 2 s.
    public static let front = Pace(first: 500, max: 2_000)
    /// A page a person looks at, reconnecting: fast, never long.
    public static let page = Pace(first: 500, max: 10_000)
    /// A link between devices or to the meeting server.
    public static let link = Pace(first: 1_000, max: 30_000)
    /// Something a person made (a chat line, a task, a recording) waiting for its receiver.
    public static let send = Pace(first: 5_000, max: 60_000)
    /// Work waiting for an account or model to be usable again.
    public static let work = Pace(first: 60_000, max: 30 * 60_000)

    /// The wait before try again number `tries` (1 = the first try again), in ms; `hintMs` (0 or less: none) wins when longer.
    public static func againIn(_ tries: Int, _ pace: Pace, hintMs: Int64 = 0) -> Int64 {
        let step = Swift.max(1, tries)
        let wait = Swift.min(pace.first << Int64(Swift.min(step - 1, 30)), pace.max)
        return hintMs > wait ? hintMs : wait
    }
}
