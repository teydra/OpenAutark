// The person's own devices on this network, without the internet (My ID), as the desktop's runtime/person/near.ts. A small question goes out, and
// only a device of the same My ID that knows the asking one answers; then this device dials it, and what decides is the same as over the meeting
// server: both prove their device keys, and each must stand in the other's list.
// Nothing here names a person, a device or a company: question and answer hold a random value, a port and a check value over both (HMAC with the
// long form of the My ID as its key), and the device it came from is found by trying the few it may be. That check only keeps the network quiet.
// It is no proof: whoever knows the number can look its root up at the server.
// An iPhone does not listen (`listens` is nil): it asks and dials, and does not answer. The others listen, and the meeting server does the rest.
// Owns: the question, the answer, where a device was heard. Never: whom a line is kept with (PersonLinks), the network of a company, a socket
// (PersonUdp), a word of any of it to a log.
import Foundation

/// A place on this network.
struct PersonAt: Equatable {
    let address: String
    let port: Int

    /// Whether it is on a network of this device's own: private, a direct cable (169.254) or this device itself, and from a port nobody needs
    /// rights for. So nothing is sent across the internet, and no answer goes to another device's service.
    var isHere: Bool {
        guard (1_024...65_535).contains(port) else { return false }
        let parts = address.split(separator: ".", omittingEmptySubsequences: false)
        guard parts.count == 4, parts.allSatisfy({ (1...3).contains($0.utf8.count) && $0.utf8.allSatisfy { (48...57).contains($0) } }) else { return false }
        let n = parts.compactMap { Int($0) }
        guard n.count == 4, n.allSatisfy({ $0 <= 255 }) else { return false }
        return n[0] == 10 || n[0] == 127 || (n[0] == 172 && (16...31).contains(n[1])) || (n[0] == 192 && n[1] == 168) || (n[0] == 169 && n[1] == 254)
    }
}

/// The sockets for questions and answers.
protocol PersonAir: AnyObject {
    /// It may get lost, and nobody hears of that. `fromAll`: by the port every device has; otherwise by a port of its own.
    func say(_ message: Bytes, to: PersonAt, fromAll: Bool)
    func close()
}

final class PersonNear {
    struct Deps {
        let clock: () -> Int64
        let timers: PersonTimers
        /// Opens the sockets; what they hear is said on the queue. nil: there is no network right now.
        let air: (_ heard: @escaping (Bytes, PersonAt) -> Void) -> PersonAir?
        /// Where a question goes.
        let targets: () -> [String]
        /// The value of a question: 16 random bytes.
        var draw: () -> Bytes = { Crypto.random(16) }
        /// Opens a WebSocket beside the queue (`opener`). `gone`: it is over, or never stood.
        let opens: (_ url: String, _ gone: @escaping () -> Void, _ then: @escaping (LinkPipe?) -> Void) -> Void
        /// The port other devices can dial this one at.
        var listens: Int? = nil
    }

    struct Hear {
        /// The long form of the My ID, and this device's fingerprint.
        let long: String
        let me: String
        /// Fingerprints of the devices it keeps in touch with (PersonLinks.known).
        let known: () -> [String]
        /// That device, by its fingerprint, is somewhere it was not before.
        let found: (String) -> Void
    }

    static let port = 47_814
    static let longest = 512
    /// A question can get lost, so it goes out twice.
    static let again: Int64 = 1_000
    /// Messages looked at per second: more than a home has, too few to keep a phone busy.
    static let most = 50
    /// The system's socket keeps the bound it starts with, so it takes a whole list from the start. PeerChannel alone is small until the other
    /// device has proved its key: a longer message before that comes in once and ends the line unread. Only a place heard with the person's own
    /// secret is dialled.
    static let options = WebSocketOptions(connectTimeoutMs: 5_000, maxMessage: DirectPipe.maxMessage)

    /// One time a device was heard. Heard again in the same place, it is another one: what ended before has nothing to do with it.
    private final class Place {
        let at: PersonAt
        init(_ at: PersonAt) { self.at = at }
    }

    private let deps: Deps
    private let hear: Hear
    private var air: PersonAir?
    private var places = [String: Place]()
    private var nonce = ""
    private var second: Int64 = 0
    private var looked = 0
    private var next: (() -> Void)?
    /// It held its question back because there was nobody to ask.
    private var alone = false
    private var stopped = false

    init(_ deps: Deps, _ hear: Hear) {
        self.deps = deps
        self.hear = hear
    }

    func start() { ask() }

    /// The app is back, or its network is another one.
    func refresh() {
        places.removeAll()
        ask()
    }

    /// This device keeps in touch with somebody (PersonLinks): it asks now if there was nobody before.
    func others() { if alone { ask() } }

    func stop() {
        stopped = true
        next?()
        next = nil
        places.removeAll()
        air?.close()
        air = nil
    }

    /// The way to a device that was heard here; it is forgotten when it leads nowhere.
    func way(_ fp: String) -> PersonLinks.Dial? {
        guard !stopped, let place = places[fp] else { return nil }
        let opens = deps.opens
        return { [weak self] then in
            opens("ws://\(place.at.address):\(place.at.port)/", { self?.forget(fp, place) }) { pipe in
                guard let pipe = pipe else { self?.forget(fp, place); then(nil); return }
                if let near = self, !near.stopped { then(pipe) } else { pipe.close(); then(nil) }
            }
        }
    }

    /// Deps.opens with the app's own sockets.
    static func opener(_ sockets: PersonSockets, beside: @escaping (@escaping () -> Void) -> Void, back: @escaping (@escaping () -> Void) -> Void)
        -> (_ url: String, _ gone: @escaping () -> Void, _ then: @escaping (LinkPipe?) -> Void) -> Void {
        { url, gone, then in
            beside {
                let pipe = try? DirectPipe.over { try sockets.connect(url: url, listener: $0, options: PersonNear.options, gone: gone) }
                back { if let pipe = pipe, !pipe.isClosed { then(pipe) } else { then(nil) } }
            }
        }
    }

    // MARK: what it says

    private func ask(_ first: Bool = true) {
        next?()
        next = nil
        if stopped { return }
        alone = hear.known().isEmpty
        if alone { return } // nobody to ask: no question and no socket
        if air == nil { air = deps.air { [weak self] in self?.heard($0, $1) } }
        guard let air = air else { return } // no own network then: the meeting server stays
        if first { nonce = Crypto.b64url(deps.draw()) }
        let question = says("q", nonce)
        for target in deps.targets() { air.say(question, to: PersonAt(address: target, port: PersonNear.port), fromAll: false) }
        if first { next = deps.timers(PersonNear.again) { [weak self] in self?.ask(false) } }
    }

    private func says(_ kind: String, _ value: String) -> Bytes {
        let port = deps.listens ?? PersonNear.port // the number must be one; whoever dials a device that does not listen is refused at once
        return Crypto.utf8(#"{"v":1,"t":"\#(kind)","n":"\#(value)","p":\#(port),"m":"\#(tag(kind, value, port, hear.me))"}"#)
    }

    private func tag(_ kind: String, _ value: String, _ port: Int, _ fp: String) -> String {
        Crypto.b64url(Crypto.hmacSHA256(key: Crypto.utf8(hear.long), data: Crypto.utf8("wf-my-id-near-v1|\(kind)|\(value)|\(port)|\(fp)")))
    }

    // MARK: what it hears

    private struct Told { let kind, value: String; let port: Int; let tag: Bytes }

    private func heard(_ message: Bytes, _ from: PersonAt) {
        guard !stopped, from.isHere, room(), let told = PersonNear.read(message) else { return }
        if told.kind == "a", told.value != nonce { return }
        // One of this person's that this device does not know yet is left out here as well: it hears of it from the others.
        guard let fp = hear.known().first(where: { Crypto.constantEquals(Crypto.utf8(tag(told.kind, told.value, told.port, $0)), told.tag) }) else { return }
        if told.kind == "q", deps.listens != nil { air?.say(says("a", told.value), to: from, fromAll: true) }
        let at = PersonAt(address: from.address, port: told.port), before = places[fp]?.at
        places[fp] = Place(at)
        if before != at { hear.found(fp) }
    }

    private static func read(_ message: Bytes) -> Told? {
        guard message.count <= longest, let line = try? Json.object(Crypto.string(message)), line["v"] as? Double == 1,
              let kind = line["t"] as? String, kind == "q" || kind == "a",
              let value = line["n"] as? String, isBase64url(value, 22), let tag = line["m"] as? String, isBase64url(tag, 43),
              let port = line["p"] as? Double, port == port.rounded(), (1_024...65_535).contains(port) else { return nil }
        return Told(kind: kind, value: value, port: Int(port), tag: Crypto.utf8(tag))
    }

    private static func isBase64url(_ text: String, _ count: Int) -> Bool {
        text.utf8.count == count && text.utf8.allSatisfy { (48...57).contains($0) || (65...90).contains($0) || (97...122).contains($0) || $0 == 45 || $0 == 95 }
    }

    private func room() -> Bool {
        let now = Int64((Double(deps.clock()) / 1_000).rounded(.down))
        if now != second { second = now; looked = 0 }
        looked += 1
        return looked <= PersonNear.most
    }

    private func forget(_ fp: String, _ place: Place) { if places[fp] === place { places[fp] = nil } }
}
