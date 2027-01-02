// Owns: one device key of this iPhone and the devices it follows over the public relays, as on Android (Found): the links that came about
// there until somebody takes them, the addresses they told, and when a device counts as not to be found there, so that the way over our
// meeting server gets its turn. That way stays for PCs with an older app.
// This iPhone makes every offer itself: between a phone and a PC the phone does. So an offer that comes is left alone.
// Never: the handshake on a link (PhoneConnection) or the meaning of a word (FoundSide).
import Foundation

/// Who uses a Found. Called on any thread; must not wait.
protocol FoundSide: AnyObject {
    /// A link or a new address of this device is there to take.
    func ready(_ fp: String)
    /// A word of this device. Once it is kept or done with, `stored` tells the sender; until then it says it again.
    func word(_ fp: String, _ word: Find.Fields, _ stored: @escaping () -> Void)
}

final class Found: FindApp {
    /// After this long without a link the meeting server is asked too: with the relays reached, and with none reached.
    static let serverMs = 20_000, noLineMs = 5_000
    /// A link nobody takes within this is closed; addresses older than this are not tried.
    static let pipeMs = 8_000, newsMs = 60_000

    struct Peer {
        /// Its device key, base64url.
        let key: String
        /// nil: its kind is not known.
        let phone: Bool?
        /// What shows it that this iPhone belongs to it.
        let rows: [Find.Fields]?
    }

    private final class One {
        let key: String, fp: String, pair: String
        /// Heard over the relays, ever; heard in this run; has a direct link now.
        var known: Bool, heard = false, linked = false
        /// Without a link since then (elapsed ms).
        var since: Int
        var pipe: LinkPipe?
        var addresses: [String] = [], addressesAt = 0

        init(_ key: String, _ fp: String, _ pair: String, known: Bool, since: Int) {
            self.key = key
            self.fp = fp
            self.pair = pair
            self.known = known
            self.since = since
        }
    }

    /// This iPhone's device key, base64url.
    let key: String
    private let finding: Finding
    private weak var side: FoundSide?
    private let state = NSLock()
    private var ones: [String: One] = [:]
    private var closed = false
    private var finder: Find.Finder!

    init(_ finding: Finding, seed: Bytes, side: FoundSide) {
        self.finding = finding
        self.side = side
        let own = Crypto.ed25519Public(seed: seed)
        key = Crypto.b64url(own)
        finder = finding.finder(self, own) { try? Find.Roots.pair(seed, $0) }
        finding.joined(self)
    }

    private func now() -> Int { finding.due.time.elapsed() }

    // MARK: what the connection asks (any thread)

    /// The devices to be found from now on. Who stays keeps what it has.
    func follow(_ peers: [Peer]) {
        let left = state.guarded { () -> [LinkPipe] in
            if closed { return [] }
            var next: [String: One] = [:], others: [Find.Finder.Other] = []
            for peer in peers where peer.key != key {
                guard let one = ones.values.first(where: { $0.key == peer.key }) ?? make(peer.key) else { continue }
                next[one.fp] = one
                others.append(.listed(peer.key, phone: peer.phone, known: one.known, row: peer.rows))
            }
            let left = ones.values.filter { next[$0.fp] == nil }.compactMap { $0.pipe }
            ones = next
            finder.others(others)
            return left
        }
        left.forEach { $0.close() }
    }

    private func make(_ other: String) -> One? {
        guard let bytes = Crypto.fromB64url(other), bytes.count == 32 else { return nil }
        let pair = String(Crypto.fingerprint(Crypto.utf8(key + "|" + other)).prefix(32))
        return One(other, Crypto.fingerprint(bytes), pair, known: finding.memory.has(pair), since: now())
    }

    func looking(_ front: Bool) { finder.looking(front) }

    /// Knocks now, where no link stands.
    func need(_ fp: String) { if let key = state.guarded({ ones[fp].flatMap { $0.linked ? nil : $0.key } }) { finder.need(key) } }

    /// The link that came about, once.
    func take(_ fp: String) -> LinkPipe? {
        state.guarded {
            let pipe = ones[fp]?.pipe
            ones[fp]?.pipe = nil
            return pipe
        }
    }

    /// Where it told to be reached ("http://ip:port"), once and only while that is news.
    func addresses(_ fp: String) -> [String] {
        state.guarded {
            guard let one = ones[fp] else { return [] }
            let told = now() - one.addressesAt <= Found.newsMs ? one.addresses : []
            one.addresses = []
            return told
        }
    }

    /// Whether a direct link to it stands.
    func linked(_ fp: String, _ stands: Bool) {
        let key = state.guarded { () -> String? in
            guard let one = ones[fp], one.linked != stands else { return nil }
            one.linked = stands
            one.since = now()
            return one.key
        }
        if let key = key { finder.linked(key, stands) }
    }

    /// The network changed: everybody gets the time for a new link once more.
    func moved() {
        state.guarded { for one in ones.values { one.since = now() } }
        finder.moved()
    }

    /// The elapsed ms until the meeting server may be asked for it; 0 or less: now.
    private func serverIn(_ one: One?) -> Int {
        guard let one = one, one.known, !one.linked else { return 0 }
        return one.since + (finder.standing ? Found.serverMs : Found.noLineMs) - now()
    }

    /// Whether the way over the meeting server may be used for it: at once for a device never heard over the relays (its app may be older).
    func server(_ fp: String) -> Bool { state.guarded { serverIn(ones[fp]) <= 0 } }

    /// The time until `server` may change for one of them.
    func serverWaitMs() -> Int64 {
        let waits = state.guarded { ones.values.map { serverIn($0) }.filter { $0 > 0 } }
        guard let least = waits.min() else { return Int64.max }
        return Int64(finder.standing ? least : min(least, 1_000))
    }

    /// Why a device heard before had no link over the relays, for the log; nil: never heard there.
    func without(_ fp: String) -> String? {
        guard let heard = state.guarded({ ones[fp].flatMap { $0.known ? $0.heard : nil } }) else { return nil }
        return !finder.standing ? "no relay answers" : heard ? "found, but no direct connection" : "nothing heard on the relays"
    }

    /// Wakes the PC behind this helper key. `answer`: "got", "closed" or nil. `body` gets the topic it goes to.
    func wake(_ helper: Bytes, _ body: @escaping (String) -> Find.Fields, _ answer: @escaping (String?) -> Void) { finder.wake(helper, body, answer) }

    /// Milliseconds since 1970 by the relays' time.
    func wall() -> Int64 { finding.wall() }

    var isClosed: Bool { state.guarded { closed } }

    func close() {
        let left = state.guarded { () -> [LinkPipe]? in
            if closed { return nil }
            closed = true
            let left = ones.values.compactMap { $0.pipe }
            ones = [:]
            return left
        }
        guard let pipes = left else { return }
        pipes.forEach { $0.close() }
        finding.gone(self)
        finder.close()
    }

    // MARK: FindApp (the thread of the relays)

    func offer(_ key: String, _ pass: Find.Pass?, _ exchange: @escaping (String, @escaping (String?) -> Void) -> Void) {
        finding.meets.offer(turn: pass.map { FindTurn(urls: $0.urls, user: $0.user, word: $0.word) }, exchange: exchange) { [weak self] pipe in
            guard let pipe = pipe else { return }
            if let self = self { self.came(key, pipe) } else { pipe.close() }
        }
    }

    func answer(_ key: String, _ offer: String, _ pass: Find.Pass?, _ send: @escaping (String) -> Void) {}

    private func came(_ key: String, _ pipe: LinkPipe) {
        let (fp, old) = state.guarded { () -> (String?, LinkPipe?) in
            guard !closed, let one = ones.values.first(where: { $0.key == key }) else { return (nil, pipe) }
            let old = one.pipe
            one.pipe = pipe
            return (one.fp, old)
        }
        old?.close()
        guard let fp = fp else { return }
        later(milliseconds: Found.pipeMs) { [weak self] in
            guard let self = self else { return pipe.close() }
            let stale = self.state.guarded { () -> Bool in
                guard let one = self.ones[fp], one.pipe === pipe else { return false }
                one.pipe = nil
                return true
            }
            if stale { pipe.close() }
        }
        side?.ready(fp)
    }

    func addresses(_ key: String, _ at: [String]) {
        let fp = state.guarded { () -> String? in
            guard let one = ones.values.first(where: { $0.key == key }) else { return nil }
            one.addresses = at.map { "http://" + $0 }
            one.addressesAt = now()
            return one.linked ? nil : one.fp
        }
        if let fp = fp { side?.ready(fp) }
    }

    func heard(_ key: String) {
        let pair = state.guarded { () -> String? in
            guard let one = ones.values.first(where: { $0.key == key }) else { return nil }
            one.heard = true
            if one.known { return nil }
            one.known = true
            one.since = now()
            return one.pair
        }
        if let pair = pair { finding.memory.add(pair) }
    }

    func old(_ key: String, thisOne: Bool) {}

    func word(_ key: String, _ word: Find.Fields, _ stored: @escaping () -> Void) {
        if let fp = state.guarded({ ones.values.first { $0.key == key }?.fp }) { side?.word(fp, word, stored) }
    }

    func knows(_ key: String) -> Bool { state.guarded { ones.values.contains { $0.key == key } } }

    /// Nobody asks at the door of a company's phone (Finder's `open` is false).
    func row(_ key: String, _ rows: [Find.Value], _ stored: @escaping () -> Void) {}
}
