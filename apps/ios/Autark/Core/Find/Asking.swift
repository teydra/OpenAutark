// Owns: one request of this phone to be let in, the asking half of the PC's runtime/devices/typed.ts and Android's Pairing.java: which
// root and secret belong to what was typed or scanned, over the public relays and in the home network at once, and the /pair sockets
// it dials. Every method may be called from any thread and returns at once; what FindAsks hears comes on Due's thread.
// Never: a step of the ceremony (Asker), what is stored, a screen, letting others in (this app has no such side yet).
import Foundation

extension Find {
    /// What was typed or scanned.
    struct To {
        /// For a number the root also depends on what is wanted: a company listens under another one than a person.
        fileprivate let began: (_ want: String) throws -> Roots.Meeting
        fileprivate let place: String
        fileprivate let secret: Bytes
        fileprivate let sought: ProofV2.Sought
        /// Strangers can know the root too.
        fileprivate let known: Bool

        /// The other side's nine digits, and the four this phone shows for them to type (newDigits).
        static func number(_ number: String, _ digits: String) throws -> To {
            To(began: { try Roots.number(number, company: $0 == ProofV2.company) }, place: number, secret: try ProofV2.secret(digits), sought: .number(number), known: true)
        }

        static func qr(_ code: Qr) -> To {
            To(began: { _ in try Roots.qr(code.value) }, place: "qr", secret: code.value, sought: .fingerprint(code.fingerprint), known: false)
        }

        /// The last 43 characters of a join code. Throws when they are none.
        static func code(_ last43: String) throws -> To {
            guard let parts = ProofV2.codeParts(last43) else { throw AutarkError("This is no whole join code.") }
            return To(began: { _ in try Roots.code(last43) }, place: "code", secret: parts.secret, sought: .bind(parts.bind), known: false)
        }
    }

    final class Asking {
        static let path = "/pair"
        /// Addresses one request tries, and how often one that leads nowhere is tried again.
        private static let mostAt = 8, dialFor = 5_000, dialEvery = 10_000

        /// Digits nobody can foresee, for one request.
        static func newDigits() -> String {
            let digits = String(Int.random(in: 0..<10_000)) // the system's own generator
            return String(repeating: "0", count: 4 - digits.count) + digits
        }

        /// Which request this is, as the other side sees it.
        let q: String, rk: String
        private let due: Due
        private let home: Home
        private let connector: WebSocketConnector
        private let asker: Asker
        private let carrier = Carrier()
        // On Due's thread:
        /// place -> whether a socket stands there or is being opened.
        private var dialed: [String: Bool] = [:]
        private var wires: [Home.Wire] = []
        private var again: Due.Timer?
        private var over = false

        private final class Carrier: FindCarrier {
            var paths: Paths?
            func send(_ body: Fields) { paths?.send(body) }
            func talk(_ at: Roots.Meeting, _ ear: Rules.Ear) -> FindLine { paths!.talk(at, ear) } // only a `take` that came by it leads here
        }

        /// The home network is tried at `places` (`ip:port`) and at what at() names, for as long as it asks. `about`: what the other
        /// side gets after its proof was right, beside this one's own (name, dev, id, chain). It holds itself until it is over.
        init(_ due: Due, internet: FindGround, connector: WebSocketConnector, want: String, to: To, places: [String], me: Rules.Me, about: Fields, app: FindAsks) throws {
            let began = try to.began(want), carrier = self.carrier, home = Home(due)
            self.due = due
            self.home = home
            self.connector = connector
            var ended: () -> Void = {}
            asker = Asker(due, carrier, want: want, place: to.place, began: began, secret: to.secret, sought: to.sought, me: me, about: about, app: app, ended: { ended() })
            q = asker.q
            rk = asker.rk
            ended = {
                guard let paths = carrier.paths else { return self.stopped() }
                paths.end { self.stopped() }
            }
            due.post {
                carrier.paths = Paths(due, internet: internet, home: home, began, known: to.known, takes: "take") { [asker = self.asker] take, _ in asker.heard(take) }
                self.asker.start()
                for place in places { self.dial(place) }
                self.again = due.after(Asking.dialEvery) { self.once() }
            }
        }

        /// The one sought was found in the home network, at `ip:port`.
        func at(_ place: String) { due.post { self.dial(place) } }

        /// The person gave up.
        func stop() { due.post { self.asker.stop() } }

        private func once() {
            if over { return }
            for place in Array(dialed.keys) { open(place) }
            again = due.after(Asking.dialEvery) { self.once() }
        }

        private func dial(_ place: String) {
            if over || dialed[place] != nil || dialed.count >= Asking.mostAt || !Places.own(place) { return }
            dialed[place] = false
            open(place)
        }

        private func open(_ place: String) {
            if dialed[place] == true { return }
            dialed[place] = true
            let wire = Home.Wire(home)
            spawn("pair-dial") { [connector, due] in
                let link = try? connector.connect(url: "ws://" + place + Asking.path, listener: wire, options: WebSocketOptions(connectTimeoutMs: Asking.dialFor, maxMessage: Home.maxFrame))
                due.post { self.opened(place, wire, link) }
            }
        }

        private func opened(_ place: String, _ wire: Home.Wire, _ link: WebSocketLink?) {
            guard let link = link else { dialed[place] = false; return } // tried again
            wires.append(wire)
            home.join(wire, link) { [weak self] in
                self?.due.post {
                    self?.dialed[place] = false
                    self?.wires.removeAll { $0 === wire }
                }
            }
            if over { wire.end() }
        }

        private func stopped() {
            if over { return }
            over = true
            due.off(again)
            carrier.paths = nil
            for wire in wires { wire.end() }
        }
    }
}
