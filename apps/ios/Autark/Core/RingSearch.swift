// What it is: the direct way to an agent's ring. Apple's push names no company, so every company of this phone is asked at once, each on its own
// devices, over the encrypted phone connection: calls.live says what rings, calls.decline says no.
// RingToken beside it: every device this phone is connected to hears where Apple reaches it for a ring (phone.ringToken), at each connect and
// whenever the token changes.
// Owns: one quiet connection (no entrance, no page) per company while a ring is looked for, except the company in front: the app's own one is
// used, for two connections of one phone would push each other off the meeting server.
// Never: decides what a list means (RingDesk), keeps a connection after stop(), or minds an answer to phone.ringToken: a device that is too old
// answers with an error.
import Foundation

public final class RingSearch {
    private let connector: WebSocketConnector
    private let pairings: () -> [(id: String, paired: Paired)]
    private let heard: (RingList) -> Void
    private let lock = NSLock()
    private var quiet = [String: PhoneConnection]()
    private var front: (id: String, link: PhoneConnection)?
    private var running = false
    /// Channels that owe an answer to calls.live: a slow device is not asked again before it answered.
    private var asked = Set<ObjectIdentifier>()

    /// `pairings`: the companies of this phone now (read again at each ask: right after a restart they come only with the first unlock);
    /// `heard`: one device's list, on any thread.
    public init(connector: WebSocketConnector, pairings: @escaping () -> [(id: String, paired: Paired)], heard: @escaping (RingList) -> Void) {
        self.connector = connector
        self.pairings = pairings
        self.heard = heard
    }

    /// How many quiet connections run (tests).
    var connections: Int { lock.guarded { quiet.count } }

    /// The app's own connection to the company in front, or nil when it has none (any more).
    public func use(_ id: String?, _ link: PhoneConnection?) {
        let own = id.flatMap { id in link.map { (id: id, link: $0) } }
        let gone: PhoneConnection? = lock.guarded { front = own; return id.flatMap { quiet.removeValue(forKey: $0) } }
        if let gone = gone { spawn("autark-ring-stop") { gone.stop() } }
        if let own = own { own.link.onChannel { [weak self] pc, channel in self?.ask(own.id, own.link, pc, channel) } }
    }

    /// Connects to every company that has no connection yet and asks every device that is there; one that links later is asked as it does.
    public func ask() {
        let all = pairings()
        let begins: Bool = lock.guarded { defer { running = true }; return !running }
        if begins, let own = lock.guarded({ front }) { // iOS may have ended its sockets behind the app: it proves itself now, its tries stay close
            own.link.front(true)
            own.link.check()
        }
        for (id, paired) in all {
            let made: PhoneConnection? = lock.guarded {
                if front?.id == id || quiet[id] != nil { return nil }
                let link = PhoneConnection(paired: paired, connector: connector, status: { _, _ in })
                quiet[id] = link
                return link
            }
            guard let link = made else { continue }
            link.onChannel { [weak self, weak link] pc, channel in if let link = link { self?.ask(id, link, pc, channel) } }
            link.startQuiet()
        }
        for (id, link) in links() { for (pc, channel) in link.openChannels { ask(id, link, pc, channel) } }
    }

    /// Says no to a ring on the first device of its company that is there. `done(false)`: none took it.
    public func decline(_ ring: LiveRing, _ done: @escaping (Bool) -> Void) {
        guard let link = links()[ring.company], let channel = link.openChannels.first?.channel else { return done(false) }
        link.pageLink.appCall("calls.decline", ["callId": ring.callId], on: channel) { answer in
            if case .failure(let refusal) = answer, refusal.code == "unavailable" { done(false) } else { done(true) } // any other answer is the device's: the ring is over there
        }
    }

    /// The ring is over; `inFront`: the app is, so its own connection keeps its short tries.
    public func stop(inFront: Bool) {
        let gone: [PhoneConnection] = lock.guarded {
            running = false
            asked = []
            defer { quiet = [:] }
            return Array(quiet.values)
        }
        if !inFront { lock.guarded { front }?.link.front(false) }
        for link in gone { spawn("autark-ring-stop") { link.stop() } } // never on the connection's own threads
    }

    private func links() -> [String: PhoneConnection] {
        lock.guarded {
            var all = quiet
            if let own = front { all[own.id] = own.link }
            return all
        }
    }

    private func ask(_ id: String, _ link: PhoneConnection, _ pc: String, _ channel: PeerChannel) {
        let key = ObjectIdentifier(channel)
        guard lock.guarded({ running && asked.insert(key).inserted }) else { return }
        let device = link.paired.deviceId
        link.pageLink.appCall("calls.live", [:], on: channel) { [weak self] answer in
            guard let self = self, self.lock.guarded({ self.asked.remove(key); return self.running }) else { return }
            if case .success(let result) = answer { self.heard(RingList(company: id, pc: pc, result: result, device: device)) }
        }
    }
}

public final class RingToken {
    private final class Linked { weak var link: PhoneConnection?; init(_ link: PhoneConnection) { self.link = link } }

    private let environment: PushEnvironment
    private let lock = NSLock()
    private var params: JSONObject?
    private var linked = [Linked]()

    public init(environment: PushEnvironment) { self.environment = environment }

    /// Apple gave this phone's token for rings, or took it back (nil: no rings any more).
    public func changed(_ token: Bytes?) {
        let next: JSONObject = token.flatMap { $0.isEmpty ? nil : ["token": PushToken.hex($0), "env": environment.rawValue] } ?? ["token": NSNull()]
        let links: [PhoneConnection] = lock.guarded { params = next; linked.removeAll { $0.link == nil }; return linked.compactMap { $0.link } }
        for link in links { for (_, channel) in link.openChannels { RingToken.send(next, link, channel) } }
    }

    /// Every device `link` is or gets connected to hears the token; nothing goes out before Apple has said one.
    public func tell(_ link: PhoneConnection) {
        lock.guarded { linked.removeAll { $0.link == nil }; linked.append(Linked(link)) }
        link.onChannel { [weak self, weak link] _, channel in
            guard let link = link, let params = self?.now else { return }
            RingToken.send(params, link, channel)
        }
        if let params = now { for (_, channel) in link.openChannels { RingToken.send(params, link, channel) } }
    }

    private var now: JSONObject? { lock.guarded { params } }

    private static func send(_ params: JSONObject, _ link: PhoneConnection, _ channel: PeerChannel) { link.pageLink.appCall("phone.ringToken", params, on: channel, nil) }
}
