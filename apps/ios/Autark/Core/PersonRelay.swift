// The connection to our meeting server that belongs to the person and to no company (My ID), as the desktop's runtime/person/meeting.ts with its
// rendezvous/relay-client.ts: a RelayLink of its own with the person's key alone. What is said on it for the number is PersonMeeting's. It goes to
// our own server whatever the companies use, because numbers come from there only; a server that gives out no numbers hears not even a hello.
// - When it broke it is dialled again after 1, 2, 4 … 30 seconds. After a change of the network, or when the app comes back to the front, a
//   connection that stands is tried with a ping, and one that is missing is dialled at once.
// - The devices of the person that are online there can be reached with a tunnel (`way`), and open one to this device (`incoming`).
// Everything runs on the owner's one queue; only connecting runs beside it.
// Owns: this one connection and when it is dialled. Never: the number (PersonMeeting), what the devices say to each other (PersonLine), a word
// of any of it to a log.
import Foundation

final class PersonRelay {
    /// How this app gets to the server.
    struct Road {
        let url: String
        /// Its words arrive on the queue (PersonSockets).
        let connector: WebSocketConnector
        /// Runs what waits for somebody beside the queue (PersonQueue.beside).
        let beside: (@escaping () -> Void) -> Void
        /// Comes back onto the queue (PersonQueue.go).
        let back: (@escaping () -> Void) -> Void
        var random: () -> Double = { Double.random(in: 0...1) }
    }

    struct Deps {
        /// What the rounds for the number need; `pins` and `other` are told here.
        let look: () throws -> PersonLook
        let speaker: PersonCaller
        let notes: PersonNotes
        let clock: () -> Int64
        let timers: PersonTimers
        let road: Road
        /// Whom this device wants to meet (PersonLinks.pins).
        let pins: () throws -> [PersonWhom.Pin]
        /// A device of the person can be reached now.
        let presence: () -> Void
        let incoming: (LinkPipe) -> Void
        /// The number belonged to somebody else: there is a new key, so this connection is over and a new one is needed.
        let other: () -> Void
        /// `waits` is another one.
        let changed: () -> Void
    }

    static let server = "wss://telecoding-relay.onrender.com/autark"
    /// From the first try to connect until the server registered this device.
    static let registers: Int64 = 30_000
    static let opens: Int64 = 10_000
    private static let looksAfter: Int64 = 30_000

    /// One connection, from the try to connect to its end.
    private final class Session: RelayPerson, PersonServer {
        private weak var owner: PersonRelay?
        private(set) var link: RelayLink!
        init(_ owner: PersonRelay) {
            self.owner = owner
            link = RelayLink(person: self, publicKey: owner.me.bytes, connector: owner.deps.road.connector)
        }
        func challenge(_ frame: JSONObject, on link: RelayLink) { owner?.challenged(frame, self) }
        func ready(on link: RelayLink) { owner?.registered(self) }
        func incoming(_ tunnel: Tunnel, on link: RelayLink) { owner?.deps.incoming(tunnel) }
        func presence(online: Bool) { if online { owner?.appeared(self) } }
        func down(reason: String) { owner?.ended(self, tookOver: reason.contains("(4009)")) }
        func tell(_ frame: JSONObject) { link.sendJson(frame) }
        /// No answer comes when the connection ends: PersonMeeting knows that itself.
        func ask(_ frame: JSONObject, _ answer: @escaping (JSONObject) -> Void) { link.question(frame) { reply in if let reply = reply { answer(reply) } } }
    }

    private let me: PersonKey
    private let deps: Deps
    private var meeting: PersonMeeting!
    private var session: Session?
    private var up = false
    private var stopped = false
    /// Tries in a row that came to nothing.
    private var tries = 0
    private var again: (() -> Void)?
    private var limit: (() -> Void)?
    private var tick: (() -> Void)?
    private var last = [PersonWhom.Pin]()

    /// `me`: the key this device is in with. With another key there is another connection.
    init(as me: PersonKey, _ deps: Deps) {
        self.me = me
        self.deps = deps
        meeting = PersonMeeting(as: me, PersonMeeting.Deps(
            look: deps.look, speaker: deps.speaker, notes: deps.notes, clock: deps.clock, timers: deps.timers,
            pins: { [weak self] in self?.pins() ?? [] }, other: deps.other, changed: deps.changed))
    }

    func start() { if !stopped, session == nil { dial() } }

    /// Why there is no number yet; nil once the server said yes twice.
    var waits: PersonNumbering.Why? { meeting.waits }

    /// The list changed: the server hears whom this device wants to meet now, and tunnels to anybody else end.
    func refresh() { if !stopped { meeting.refresh() } }

    /// The network changed, or the app is back.
    func nudge() {
        if stopped { return }
        if let session = session { if up { session.link.probe() } } else { dial() }
    }

    func stop() {
        if stopped { return }
        stopped = true
        meeting.stop()
        let open = session
        cleared()
        again?()
        again = nil
        open?.link.close()
    }

    /// A tunnel to one of the person's devices; nil: it is not online there.
    func way(_ fp: String) -> PersonLinks.Dial? {
        guard up, !stopped, let link = session?.link, link.online(fp) else { return nil }
        let deps = self.deps
        return { then in
            var over = false
            let stop = deps.timers(PersonRelay.opens) {
                if over { return }
                over = true
                then(nil)
            }
            link.open(fp, sign: { try deps.speaker.sign(Crypto.utf8($0), as: .now) }) { tunnel in
                if over { tunnel?.close(); return } // nobody waits for it any more, and the server closes its end
                over = true
                stop()
                then(tunnel)
            }
        }
    }

    // MARK: the connection

    private func dial() {
        again?()
        again = nil
        let session = Session(self), link = session.link!, url = deps.road.url, back = deps.road.back
        let fails = { [weak self] in _ = self?.ended(session) }
        self.session = session
        limit = deps.timers(PersonRelay.registers) { [weak self] in
            self?.limit = nil
            session.link.close()
        }
        deps.road.beside {
            do { try link.begin(url: url) } catch { back(fails) }
        }
    }

    private func challenged(_ frame: JSONObject, _ from: Session) {
        guard session === from, !stopped, let hello = meeting.hello(frame, box: from.link.boxPub, on: from) else { from.link.close(); return }
        from.link.sendJson(hello)
    }

    private func registered(_ from: Session) {
        guard session === from, !stopped, !up else { return }
        limit?()
        limit = nil
        up = true
        tries = 0
        meeting.ready(on: from)
        ticks()
        deps.presence()
    }

    private func appeared(_ from: Session) { if up, session === from { deps.presence() } }

    private func ticks() {
        tick = deps.timers(PersonRelay.looksAfter) { [weak self] in
            guard let self = self, self.up else { return }
            self.session?.link.checkAlive()
            self.ticks()
        }
    }

    private func cleared() {
        session = nil
        up = false
        for stop in [limit, tick] { stop?() }
        limit = nil
        tick = nil
    }

    /// The connection is over, or never stood. `tookOver`: another one with this key took its place, so there is no hurry.
    private func ended(_ of: Session, tookOver: Bool = false) {
        guard session === of, !stopped else { return }
        cleared()
        meeting.ended(on: of)
        if stopped || session != nil { return }
        if tookOver { tries = max(tries, 4) }
        tries += 1
        let wait = Double(Again.againIn(tries, Again.link)) * (0.8 + 0.4 * min(max(deps.road.random(), 0), 1))
        again = deps.timers(Int64(wait.rounded())) { [weak self] in
            guard let self = self else { return }
            self.again = nil
            if self.session == nil { self.dial() }
        }
    }

    // MARK: whom to meet

    /// When the record cannot be read this moment, those it knew last: a line looks for itself who may have one.
    private func pins() -> [PersonWhom.Pin] {
        if let now = try? deps.pins() { last = now }
        session?.link.keep(last.map { ($0.fp, $0.pub.bytes) })
        return last
    }
}
