// Owns: the one thread of finding, as on Android (Due, Timers, Seen): what a relay, a page or a timer says runs here, one after the
// other. Its timers count the time the iPhone slept too: a suspended app runs nothing, and the first thing after it (a frame, the app in
// front again) finds everything that fell due meanwhile. Times are whole milliseconds.
// Never: the main thread, or work that waits for a network.
import Foundation

extension Find {
    final class Due {
        /// Milliseconds: `elapsed` since some start, going on in sleep; `wall` since 1970.
        struct Time {
            var elapsed: () -> Int
            var wall: () -> Int
            /// Real milliseconds that `ms` take; a test's clock may run faster.
            var real: (Int) -> Int = { $0 }

            static let device = Time(elapsed: {
                #if canImport(Darwin)
                let clock = CLOCK_MONOTONIC // goes on while the device sleeps, unlike CLOCK_UPTIME_RAW
                #else
                let clock = CLOCK_BOOTTIME
                #endif
                var now = timespec()
                clock_gettime(clock, &now)
                return Int(now.tv_sec) * 1000 + Int(now.tv_nsec) / 1_000_000
            }, wall: { Int((Date().timeIntervalSince1970 * 1000).rounded(.down)) })
        }

        /// Something that comes; off() takes it back.
        final class Timer {
            fileprivate let at: Int
            fileprivate var work: (() -> Void)?
            fileprivate init(at: Int, work: @escaping () -> Void) { self.at = at; self.work = work }
        }

        let time: Time
        private let queue = DispatchQueue(label: "autark-find", qos: .userInitiated)
        private let lock = NSLock()
        /// By `at`, and of the same time in the order they came.
        private var timers: [Timer] = []
        /// The earliest wake-up asked of the queue for later. The queue's own clock stands still while the device sleeps, so it may come late:
        /// what is due by `elapsed` never counts on it.
        private var planned: Int?
        /// run() is on its way.
        private var soon = false
        private var stopped = false

        init(_ time: Time = .device) { self.time = time }

        func post(_ work: @escaping () -> Void) { after(0, work) }

        @discardableResult
        func after(_ ms: Int, _ work: @escaping () -> Void) -> Timer {
            let timer = Timer(at: time.elapsed() + max(0, ms), work: work)
            lock.lock()
            defer { lock.unlock() }
            if stopped { return timer }
            var low = 0, high = timers.count
            while low < high {
                let middle = (low + high) / 2
                if timers[middle].at <= timer.at { low = middle + 1 } else { high = middle }
            }
            timers.insert(timer, at: low)
            plan()
            return timer
        }

        /// `timer` may be nil or over.
        func off(_ timer: Timer?) {
            guard let timer = timer else { return }
            lock.lock()
            defer { lock.unlock() }
            timer.work = nil
            timers.removeAll { $0 === timer }
        }

        func stop() {
            lock.lock()
            defer { lock.unlock() }
            stopped = true
            timers.removeAll()
        }

        /// With the lock held: a wake-up for the first timer, unless one comes early enough.
        private func plan() {
            guard !stopped, let first = timers.first else { return }
            let left = first.at - time.elapsed()
            if left <= 0 {
                if soon { return }
                soon = true
                return queue.async { [weak self] in self?.run() }
            }
            if let planned = planned, planned <= first.at { return }
            planned = first.at
            queue.asyncAfter(deadline: .now() + .milliseconds(max(1, time.real(left)))) { [weak self] in self?.run() }
        }

        private func run() {
            lock.guarded { soon = false }
            while true {
                lock.lock()
                guard !stopped, let first = timers.first, first.at <= time.elapsed() else {
                    planned = nil
                    plan()
                    lock.unlock()
                    return
                }
                timers.removeFirst()
                let work = first.work
                first.work = nil
                lock.unlock()
                work?()
            }
        }
    }

    /// What one machine still waits for, so that its end takes back all of it at once. On Due's thread.
    final class Timers {
        private let due: Due
        private var all: [ObjectIdentifier: Due.Timer] = [:]

        init(_ due: Due) { self.due = due }

        @discardableResult
        func after(_ ms: Int, _ work: @escaping () -> Void) -> Due.Timer {
            var id: ObjectIdentifier?
            let timer = due.after(ms) { [weak self] in
                if let id = id { self?.all[id] = nil }
                work()
            }
            id = ObjectIdentifier(timer)
            all[ObjectIdentifier(timer)] = timer
            return timer
        }

        /// `timer` may be nil or over.
        func off(_ timer: Due.Timer?) {
            guard let timer = timer else { return }
            all[ObjectIdentifier(timer)] = nil
            due.off(timer)
        }

        func clear() {
            for timer in all.values { due.off(timer) }
            all.removeAll()
        }
    }

    /// Which messages of one root came before: several relays bring the same one, and one may play it back. Never more than its share of
    /// memory, however many come.
    final class Seen {
        /// Longer than a message's `ts` may be off, so what is forgotten is refused for its age.
        private static let kept = 10 * 60_000
        private static let most = 2_000

        private let due: Due
        private var all: Set<String> = []
        private var order: [(m: String, at: Int)] = []
        private var gone = 0

        init(_ due: Due) { self.due = due }

        func isNew(_ m: String) -> Bool {
            let now = due.time.elapsed()
            if all.contains(m) { return false }
            while gone < order.count, now - order[gone].at >= Seen.kept || all.count >= Seen.most {
                all.remove(order[gone].m)
                gone += 1
            }
            if gone > Seen.most { order.removeFirst(gone); gone = 0 }
            all.insert(m)
            order.append((m, now))
            return true
        }
    }
}
