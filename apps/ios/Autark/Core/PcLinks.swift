// Owns: the phone's channels to the devices of its company – one per pinned PC (or device of the company) that is online, at most
// `cap` – with the pause before a failed one is tried again (PhoneConnection.backoff per device, the one waiting rule Again: the FRONT
// pace only while the app is in front and no channel serves the page, else the LINK pace; also after a channel that ended within
// shortLivedMs of opening – the LINK pace, one more step for each in a row – so a tunnel that keeps dying is not redialled every
// second, each time with the page's whole state asked again; a device coming online again keeps that pause, only check() ends it) and
// which one the page uses (owner 27.11.2026: no picker, every device is the same): the first channel that is up, in the phone's
// order; the page stays on it for as long as it is open, and when it drops the page goes to the next open one at once. A device that
// refused the page (refuse) is passed over for as long as another linked one has not refused – each refuses at most once per
// connection, so the page never circles; with every linked device refused, the page stays where it is. One wish moves it (want): an
// answered ring belongs on the device that rings. Ported from relay/PcLinks.java.
// Never: opens or closes a channel itself (PhoneConnection does), or knows what a channel is beyond "closed".
import Foundation

public final class PcLinks<C: AnyObject> {
    /// Channels kept at once: idle tunnels over the one meeting-server socket, a handful of bytes each per ping.
    public static var cap: Int { 8 }
    /// A channel that ends sooner than this after it opened counts as a failure (the hosted page's connection.ts: 5 s).
    public static var shortLivedMs: Int64 { 5_000 }

    private let closed: (C) -> Bool
    private let lock = NSRecursiveLock()
    private var order = [String]()
    private var channels = [String: C]()
    private var fails = [String: Int]()
    private var retryAt = [String: Int64]()
    /// Channels that ended within shortLivedMs of opening, in a row, per device.
    private var flaps = [String: Int]()
    /// The channel last opened to each device and when.
    private var lives = [String: (channel: C, at: Int64)]()
    private var refused = Set<String>()
    private var used: String?
    private var wanted: String?
    private var wantedUntil: Int64 = 0

    public init(closed: @escaping (C) -> Bool) { self.closed = closed }

    /// `fp` refused the page; true when that is news (nil: no device, nothing changes).
    public func refuse(_ fp: String?) -> Bool {
        guard let fp = fp else { return false }
        lock.lock(); defer { lock.unlock() }
        return refused.insert(fp).inserted
    }

    /// A new channel to `fp`, opened at `now`.
    public func put(_ fp: String, _ channel: C, now: Int64 = Clock.nowMs()) {
        lock.lock(); defer { lock.unlock() }
        if channels[fp] == nil { order.append(fp) }
        channels[fp] = channel
        fails[fp] = nil
        retryAt[fp] = nil
        lives[fp] = (channel, now)
    }

    /// The channel `channel` to `fp` ended at `now` (its listener calls this before the loop prunes it). One that ended within
    /// shortLivedMs of opening is a failure like a refused open: the next one waits the LINK pace (one more step for each in a row).
    /// A channel that held longer, or that a better one replaced, starts the steps over.
    public func ended(_ fp: String, _ channel: C, now: Int64) {
        lock.lock(); defer { lock.unlock() }
        guard let life = lives[fp], life.channel === channel else { return } // replaced (a direct channel took the tunnel's place) or counted
        lives[fp] = nil
        if now - life.at >= PcLinks.shortLivedMs { flaps[fp] = nil; return }
        let count = (flaps[fp] ?? 0) + 1
        flaps[fp] = count
        retryAt[fp] = now + Again.againIn(count, Again.link)
    }

    /// Opening a channel to `fp` failed: it waits its backoff before the next try – short only while the app is in front and no
    /// channel serves the page (the person waits for it); while one does, a device that keeps failing waits the LINK pace.
    public func failed(_ fp: String, now: Int64, front: Bool) {
        lock.lock(); defer { lock.unlock() }
        let count = (fails[fp] ?? 0) + 1
        fails[fp] = count
        retryAt[fp] = now + PhoneConnection.backoff(count - 1, front: front && live() == 0)
    }

    /// Forgets closed channels; returns the open ones of devices that are no longer in the order (the caller closes them).
    public func prune(pinned: [String]) -> [C] {
        lock.lock(); defer { lock.unlock() }
        var gone = [C]()
        for fp in order {
            guard let channel = channels[fp] else { continue }
            if closed(channel) { drop(fp) }
            else if !pinned.contains(fp) { drop(fp); gone.append(channel) }
        }
        return gone
    }

    /// The open channel to `fp`, or nil.
    public func open(_ fp: String) -> C? {
        lock.lock(); defer { lock.unlock() }
        return channels[fp].flatMap { closed($0) ? nil : $0 }
    }

    private func drop(_ fp: String) {
        channels[fp] = nil
        order.removeAll { $0 == fp }
    }

    /// The devices in `order` to open a channel to now: online, without one, due, and within the cap.
    public func toOpen(order wanted: [String], online: (String) -> Bool, now: Int64) -> [String] {
        lock.lock(); defer { lock.unlock() }
        var out = [String]()
        let room = PcLinks.cap - live()
        for fp in wanted {
            if out.count >= room { break }
            if live(fp) || !online(fp) || (retryAt[fp].map { $0 > now } ?? false) { continue }
            out.append(fp)
        }
        return out
    }

    /// Milliseconds until the next failed device is due (Int64.max when none waits).
    public func nextRetry(now: Int64) -> Int64 {
        lock.lock(); defer { lock.unlock() }
        var next = Int64.max
        for at in retryAt.values where at > now { next = min(next, at - now) }
        return next
    }

    /// The app came back or the network changed: every failed device is due again, its backoff and flap pause start over.
    public func retryNow() {
        lock.lock(); defer { lock.unlock() }
        fails.removeAll()
        retryAt.removeAll()
        flaps.removeAll()
    }

    /// A device came online at the meeting server – which every device does again each time this phone's own server link registers
    /// anew. One whose open failed is due at once; one whose channels keep dying within shortLivedMs keeps its flap pause and step.
    public func cameOnline() {
        lock.lock(); defer { lock.unlock() }
        fails.removeAll()
        retryAt = retryAt.filter { flaps[$0.key] != nil }
    }

    /// Until `until` the page belongs on `fp` whenever a channel to it is up; while there is none it stays where it is.
    public func want(_ fp: String, until: Int64) {
        lock.lock(); defer { lock.unlock() }
        wanted = fp
        wantedUntil = until
    }

    /// Settles the page's device (see the header) and returns its channel, or nil when none is up.
    public func pick(order: [String], now: Int64 = Clock.nowMs()) -> C? {
        lock.lock(); defer { lock.unlock() }
        var willing = false // a linked device that has not refused the page
        for fp in order { willing = willing || (live(fp) && !refused.contains(fp)) }
        if now >= wantedUntil { wanted = nil }
        if let fp = wanted, order.contains(fp), usable(fp, willing) { used = fp }
        if let current = used, usable(current, willing) { return channels[current] } // the page stays on an open channel
        used = nil
        for fp in order where usable(fp, willing) { used = fp; break }
        guard let current = used else { return nil }
        return channels[current]
    }

    /// Linked, and not refused while another linked device has not refused.
    private func usable(_ fp: String, _ willing: Bool) -> Bool { live(fp) && !(willing && refused.contains(fp)) }

    /// The page's channel now (open), or nil.
    public func usedChannel() -> C? {
        lock.lock(); defer { lock.unlock() }
        guard let fp = used, live(fp) else { return nil }
        return channels[fp]
    }

    /// The page's device now, or nil.
    public func usedPc() -> String? {
        lock.lock(); defer { lock.unlock() }
        guard let fp = used, live(fp) else { return nil }
        return fp
    }

    /// True when the channel to `fp` is open.
    public func live(_ fp: String) -> Bool {
        lock.lock(); defer { lock.unlock() }
        guard let channel = channels[fp] else { return false }
        return !closed(channel)
    }

    /// Open channels.
    public func live() -> Int {
        lock.lock(); defer { lock.unlock() }
        return channels.values.filter { !closed($0) }.count
    }

    /// The devices a channel is kept to, in the order they came.
    public func kept() -> [String] { lock.lock(); defer { lock.unlock() }; return order }

    /// Every channel kept (stop() closes them).
    public func all() -> [C] {
        lock.lock(); defer { lock.unlock() }
        return order.compactMap { channels[$0] }
    }
}
