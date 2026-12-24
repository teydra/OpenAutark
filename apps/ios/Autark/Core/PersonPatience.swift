// How much work the person's other devices may make for this one (My ID), as the desktop's runtime/person/patience.ts. A stolen phone stays
// in the list until somebody presses Remove, and until then its key opens a line like any other. What it says there must never hold the
// app still. Two things cost, and each has an account: `calm` at once, then one each `back`, and what is owed counts.
// - Signatures that were checked and did not hold. A device only passes on what it checked itself, so an honest one never sends one. All
//   devices share this account, because a stolen one can let in any number of new keys and each would begin afresh. Only a device that sent
//   a wrong one draws from it; to all others it does not matter how much is owed there.
// - Messages, true ones too: each device has an account of its own. An honest one needs two or three for a change.
// Whoever has nothing left loses the line and waits `first`. After wrong signatures the wait is twice as long each time, up to `longest`,
// until a list without fault comes. Mere messages never make it longer, nor does a list this device could not keep (a full disk): that is
// its own fault, and the other one waits `first` each time. Nothing gets lost by a wait, because a new line begins with the whole list.
// A device that is out here starts afresh in that moment and always waits the short time: it has to hear its removal. No signature it sends
// is ever looked at (PersonList), so the shared account does not concern it.
// It counts by key, never by line, so a new line is no new beginning. A new start of the app is one.
// Owns: these accounts. Never: what a message costs (PersonLine, PersonSpeaker), who is in, the lines themselves.
import Foundation

/// What a message cost.
struct PersonCost: Equatable {
    /// `fine`: a list without fault; `stopped`: one with too many wrong signatures; `failed`: this device could not keep it, which is not the
    /// other one's fault.
    enum How: String { case fine, stopped, failed }
    var messages = 1
    /// Signatures that did not hold.
    var useless = 0
    var how: How?
}

/// What the two sides of one line need of all this.
protocol PersonPurse {
    /// Whether signatures of that device are looked at now.
    func may() -> Bool
    /// False: that was too much, and the line ends.
    func spend(_ cost: PersonCost) -> Bool
}

/// Times are milliseconds with a fraction, reckoned as the desktop does it.
final class PersonAccount {
    private let now: () -> Int64
    private let calm: Double
    private let back: Double
    private var has: Double
    private var at: Int64

    init(_ now: @escaping () -> Int64, calm: Double = PersonPatience.calm, back: Double = PersonPatience.back) {
        self.now = now
        self.calm = calm
        self.back = back
        has = calm
        at = now()
    }

    func spend(_ cost: Int) {
        settle()
        has -= Double(cost)
    }

    /// How long until there is this much.
    func left(_ room: Double = 1) -> Double {
        settle()
        return max(0, (room - has) * back)
    }

    private func settle() {
        let time = now()
        has = min(calm, has + max(0, Double(time - at)) / back) // a clock that was set back gives nothing
        at = time
    }
}

final class PersonPatience {
    static let calm = 40.0, back = 5_000.0
    /// What a new line costs, whoever opened it.
    static let opening = 3
    /// What there must be for a new line, so that it does not end after the first words.
    private static let room = 10.0
    static let first = 60_000.0, longest = 3_600_000.0

    /// `doubled`: the last of the waits that grow. `wait`: how long the present one is, and `until` when it ends.
    private struct Kept {
        let out: Bool
        let own: PersonAccount
        var wrong = false
        var doubled = 0.0, wait = 0.0, until = 0.0
        var draws: Bool { wrong && !out }
    }

    private let now: () -> Int64
    private let shared: PersonAccount
    private var kept = [PersonKey: Kept]()

    init(_ now: @escaping () -> Int64) {
        self.now = now
        shared = PersonAccount(now)
    }

    /// How long until the device may have a line; 0: now.
    func left(_ key: PersonKey, out: Bool) -> Double {
        var one = of(key, out)
        let time = Double(now())
        one.until = min(one.until, time + one.wait) // the clock was set back
        kept[key] = one
        return max(0, one.until - time, one.own.left(PersonPatience.room), one.draws ? shared.left() : 0)
    }

    func may(_ key: PersonKey, out: Bool) -> Bool { !of(key, out).draws || shared.left() == 0 }

    func spend(_ key: PersonKey, out: Bool, _ cost: PersonCost) -> Bool {
        var one = of(key, out)
        defer { kept[key] = one }
        one.own.spend(cost.messages)
        if cost.useless > 0 {
            one.wrong = true
            shared.spend(cost.useless)
        }
        if cost.how == .fine { one.doubled = 0 }
        let grows = cost.how == .stopped || (one.draws && shared.left() > 0)
        if !grows, cost.how != .failed, one.own.left() == 0 { return true }
        if grows, !out { one.doubled = one.doubled == 0 ? PersonPatience.first : min(PersonPatience.longest, one.doubled * 2) }
        one.wait = grows && !out ? one.doubled : PersonPatience.first
        one.until = Double(now()) + one.wait
        return false
    }

    /// One device's purse. `out` is asked anew each time, because a removal can come in the middle of a line.
    func purse(_ key: PersonKey, out: @escaping () -> Bool) -> PersonPurse { Purse(patience: self, key: key, out: out) }

    private struct Purse: PersonPurse {
        let patience: PersonPatience
        let key: PersonKey
        let out: () -> Bool
        func may() -> Bool { patience.may(key, out: out()) }
        func spend(_ cost: PersonCost) -> Bool { patience.spend(key, out: out(), cost) }
    }

    private func of(_ key: PersonKey, _ out: Bool) -> Kept {
        if let one = kept[key], one.out == out { return one }
        let one = Kept(out: out, own: PersonAccount(now))
        kept[key] = one
        return one
    }
}
