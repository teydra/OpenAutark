// Owns: which of the company's PCs are dialed on their kept addresses without the meeting server's word, and when (same Wi-Fi first: the
// phone lay beside its PC and still waited for the meeting server – until it answered, until it listed the PC, until its try had failed).
// While no server link is up: a PC with an address in one of this phone's own networks at once, every other known one as soon as the
// server is late (it failed last time, or its try runs for serverMs) – so on mobile data nothing goes before the server. While the link is
// up and does not list a PC: on DirectAgain's steps, one count per PC. check() (the app came to the front, another network), a channel
// that ended and a new server link start the steps over. And whether a direct way to a PC is likely now, so that a missed try is soon
// followed by the next (DirectAgain.soon). No timer of its own: the loop asks. Times are of the Door's clock, never set back.
// Ported from relay/Known.java; an iPhone runs no company itself, so there is nothing on this phone to leave out.
// Never: dials (PhoneConnection.openDirect does), or decides who answered (the pinned handshake, PeerChannel).
import Foundation

final class Known {
    /// A try to reach the meeting server that runs for this long is late: a known PC in another network is dialed meanwhile too.
    static let serverMs: Int64 = 3_000
    /// A dial that gave no channel speaks for this long: the tunnel then opens without the same dial once more.
    static let missedMs: Int64 = 5_000
    /// After the end of a direct channel its way stays likely for this long.
    static let latelyMs: Int64 = 600_000

    private let nets: () -> [Net]
    private let now: () -> Int64
    /// A direct channel that lived for this long had a good way; one that ends sooner says nothing (tests shorten it).
    private let stoodMs: Int64
    /// The kept addresses of a PC (set once, by the connection that keeps them).
    var addresses: (String) -> [String] = { _ in [] }
    private let lock = NSLock()
    private var paces = [String: DirectAgain]()
    /// When a PC was last dialed without a channel, and when a direct channel to it that had stood ended.
    private var missedAt = [String: Int64]()
    private var stoodAt = [String: Int64]()

    init(door: Door, stoodMs: Int64 = 60_000) { nets = door.nets; now = door.now; self.stoodMs = stoodMs }

    /// True when one of `addresses` is in a network this phone is in itself.
    func near(_ addresses: [String]) -> Bool {
        let own = nets()
        return !own.isEmpty && addresses.contains { address in
            guard address.hasPrefix("http://"), let ip = Net.ipv4(address.dropFirst(7).prefix { $0 != ":" && $0 != "/" }) else { return false }
            return own.contains { $0.contains(ip) }
        }
    }

    /// Is a direct way to `fp` likely now: it has an address in a network this phone is in, or was reached directly until a moment ago.
    func likely(_ fp: String?) -> Bool {
        guard let fp else { return false }
        let kept = addresses(fp)
        if kept.isEmpty { return false }
        if let at = lock.guarded({ stoodAt[fp] }), now() - at < Known.latelyMs { return true }
        return near(kept)
    }

    /// Is `fp` dialed now? `up`: the server link stands, `listed`: and shows the PC (then it is opened the usual way); `late`: the server
    /// keeps the phone waiting.
    func due(_ fp: String, _ addresses: [String], up: Bool, listed: Bool, late: Bool) -> Bool {
        if addresses.isEmpty { return false }
        return up ? !listed && pace(fp).due(now()) : late || near(addresses)
    }

    /// The dial goes out: a check() from now on asks for one more.
    func begin(_ fp: String) { _ = pace(fp).begin(now()) }

    /// It gave no channel.
    func failed(_ fp: String) {
        lock.guarded { missedAt[fp] = now() }
        pace(fp).failed(now())
    }

    /// Dialed a moment ago without a channel.
    func missed(_ fp: String) -> Bool { lock.guarded { missedAt[fp].map { now() - $0 < Known.missedMs } ?? false } }

    /// The app came to the front or its network changed: every PC is due, and what a dial said before no longer counts.
    func startOver() {
        let all = lock.guarded { () -> [DirectAgain] in missedAt = [:]; return Array(paces.values) }
        for pace in all { pace.now() }
    }

    /// The channel to `fp` ended after `ms`: the PC is due. True when it was a direct one that had stood.
    func ended(_ fp: String, direct: Bool, ms: Int64) -> Bool {
        let pace = pace(fp)
        pace.startOver()
        if !direct || ms < stoodMs { return false }
        lock.guarded { stoodAt[fp] = now() }
        pace.stood()
        return true
    }

    /// A new server link stands: a PC it does not list is due, and one that was dialed a moment ago as soon as that dial said.
    func linked() {
        for (fp, pace) in lock.guarded({ paces }) {
            if missed(fp) { pace.fromTheTop(now()) } else { pace.startOver() }
        }
    }

    /// How long until one of `fps` is due.
    func waitMs(_ fps: [String]) -> Int64 { fps.map { pace($0).waitMs(now()) }.min() ?? Int64.max }

    /// One that was never dialed is due at once.
    private func pace(_ fp: String) -> DirectAgain {
        lock.guarded {
            if let kept = paces[fp] { return kept }
            let fresh = DirectAgain()
            fresh.likely = { [weak self] in self?.likely(fp) ?? false }
            fresh.now()
            paces[fp] = fresh
            return fresh
        }
    }
}
