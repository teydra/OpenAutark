// Owns: the time finding goes by, as on Android (Clock). Topics change every hour and a message two minutes off is dropped, so an
// iPhone with a wrong clock would find nobody. Three relays are asked for the Date of an HTTPS answer; where two agree and the iPhone is
// more than 30 s off, their time counts here, going on by the time since the start, so that a clock set right later does no harm. Once
// a look has found a time, moving it takes the majority of five, and a time that is not the iPhone's own is looked at again every hour:
// a few relays that lie can neither move it at will nor for long.
// Never: changes the iPhone's clock.
import Foundation

extension Find {
    final class Clock {
        private static let agree = 60_000, off = 30_000, again = 10 * 60_000, retry = 60_000, hour = 60 * 60_000
        /// A look is over after this long, whoever has not answered.
        private static let look = 15_000
        private static let first = 3, later = 5
        private static let never = Int.min / 2

        /// The Date of an HTTPS answer of this host in milliseconds since 1970, or nil; answers once, on any thread.
        typealias Ask = (_ host: String, _ answer: @escaping (Int?) -> Void) -> Void

        private let due: Due
        private let hosts: [String]
        private let date: Ask
        private let lock = NSLock()
        /// wall - elapsed as of the last look, and what counts instead of the wall clock: true time - elapsed, or nil.
        private var wallAhead: Int
        private var ahead: Int?
        private var checkedAt = Clock.never
        /// The look that runs, or nil, and whether an earlier one found a time.
        private var look: Look?
        private var known = false
        private var again: Due.Timer?
        /// Until the first time is found: after 1, 2, 4, 8 and then every 10 minutes.
        private var retry = Clock.retry
        /// Told when the time counts differently from now on (Due's thread).
        var moved: () -> Void = {}

        private final class Look {
            var said: [Int] = []
            let need: Int
            var left: Int
            init(asked: Int, need: Int) { left = asked; self.need = need }

            /// The latest of `need` that agree: all of them are late by their way here, never early.
            func agreed() -> Int? {
                for from in said {
                    let alike = said.filter { $0 >= from && $0 - from <= Clock.agree }
                    if alike.count >= need { return alike.max() }
                }
                return nil
            }
        }

        init(_ due: Due, _ hosts: [String], _ date: @escaping Ask) {
            self.due = due
            self.hosts = hosts
            self.date = date
            wallAhead = due.time.wall() - due.time.elapsed()
        }

        /// Seconds since 1970. From any thread.
        func seconds() -> Int {
            let wall = due.time.wall(), elapsed = due.time.elapsed()
            lock.lock()
            defer { lock.unlock() }
            if abs(wall - elapsed - wallAhead) > Clock.off { // somebody set the iPhone's clock
                wallAhead = wall - elapsed
                checkedAt = Clock.never
                due.post { [weak self] in self?.check() }
                if ahead == nil { due.post { [weak self] in self?.moved() } } // it counted, so the time here jumped with it
            }
            let now = ahead.map { elapsed + $0 } ?? wall
            return Int((Double(now) / 1000).rounded(.down))
        }

        /// At the start, and when a date was refused; more often than every ten minutes it asks nobody. On Due's thread.
        func check() {
            let now = due.time.elapsed()
            lock.lock()
            let may = look == nil && !hosts.isEmpty && now - checkedAt >= Clock.again
            if may { checkedAt = now }
            lock.unlock()
            guard may else { return }
            let some = Array(hosts.shuffled().prefix(known ? Clock.later : Clock.first))
            let mine = Look(asked: some.count, need: known ? max(2, some.count / 2 + 1) : 2)
            look = mine
            due.after(Clock.look) { [weak self] in self?.over(mine) }
            for host in some {
                date(host) { [weak self] at in
                    guard let self = self else { return }
                    let found = at.map { $0 - self.due.time.elapsed() }
                    self.due.post { self.heard(mine, found) }
                }
            }
        }

        private func heard(_ mine: Look, _ at: Int?) {
            mine.left -= 1
            if let at = at { mine.said.append(at) }
            guard look === mine else { return }
            if let real = mine.agreed() { found(real) } else if mine.left == 0 { over(mine) }
        }

        /// Too few answers, or no two alike: no network yet, most likely.
        private func over(_ mine: Look) {
            guard look === mine else { return }
            look = nil
            lock.lock()
            checkedAt = due.time.elapsed() - Clock.again + Clock.retry
            let own = ahead == nil
            lock.unlock()
            if known && own { return }
            due.off(again)
            again = due.after(known ? Clock.again : retry) { [weak self] in self?.check() }
            retry = min(2 * retry, Clock.again)
        }

        private func found(_ real: Int) {
            look = nil
            known = true
            lock.lock()
            let before = ahead ?? wallAhead
            ahead = abs(real - (due.time.wall() - due.time.elapsed())) > Clock.off ? real : nil
            let now = ahead ?? wallAhead, own = ahead == nil
            lock.unlock()
            due.off(again)
            again = own ? nil : due.after(Clock.hour) { [weak self] in self?.check() }
            if abs(now - before) > Clock.off { moved() }
        }
    }
}
