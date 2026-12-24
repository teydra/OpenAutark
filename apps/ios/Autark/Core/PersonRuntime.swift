// My ID as the app holds it, as the desktop's runtime/person/start.ts: one object for the whole process, made once at its start and only while
// PersonSwitch is on. It puts together the key, the record, the own network and the meeting server, and it is the one thing the rest of the app
// speaks to. Every call may come from any thread, none of them waits, and an answer comes on the queue of My ID: whoever gets it goes on
// elsewhere. It knows nothing of a company but how many there are.
// - The iPhone has no listener for other devices and does not hear a question meant for all (PersonNear); it asks and dials.
// - A test profile must never knock at our server: it names another `url`.
// Owns: that wiring. Never: what the service does (PersonService), when the app is in front, how a page call is answered.
import Foundation

public final class PersonRuntime {
    public struct Parts {
        public let files: PersonFiles
        public let vault: PersonVault
        /// The app's own sockets.
        public let connector: WebSocketConnector
        /// How this phone calls itself, and the companies on it; `about` tells what they are later.
        public let name: String
        public let companies: Int
        /// Something of `get` changed: the page asks again. It runs on `tells`, and never twice for one thing the page has not asked about yet.
        public let changed: () -> Void
        public var url = PersonRelay.server
        public var tells = DispatchQueue.main

        var clock: () -> Int64 = Clock.nowMs
        /// Whom it asks in its own networks; nil: it does not ask at all.
        var around: (() -> [String])? = { PersonNetwork.around(PersonNetwork.now()) }

        public init(files: PersonFiles, vault: PersonVault, connector: WebSocketConnector, name: String, companies: Int, changed: @escaping () -> Void) {
            self.files = files
            self.vault = vault
            self.connector = connector
            self.name = name
            self.companies = companies
            self.changed = changed
        }
    }

    /// What is told from outside; read and changed on the queue only.
    private final class About {
        var name: String
        var companies: Int
        var telling = false

        init(_ name: String, _ companies: Int) {
            self.name = name
            self.companies = companies
        }
    }

    private let queue: PersonQueue
    private let about: About
    let service: PersonService

    /// nil while My ID is off: then `parts` is never asked, so no key is looked at and no file is touched.
    public static func opens(_ parts: () throws -> Parts) rethrows -> PersonRuntime? { try opens(on: PersonSwitch.on, parts) }

    static func opens(on: Bool, _ parts: () throws -> Parts) rethrows -> PersonRuntime? {
        try PersonSwitch.opens(on: on) { PersonRuntime(try parts()) }
    }

    private init(_ parts: Parts) {
        let queue = PersonQueue(), about = About(parts.name, parts.companies), notes = PersonNotes(parts.files)
        let sockets = PersonSockets(inner: parts.connector, hears: queue.hears)
        let changed = parts.changed, tells = parts.tells, around = parts.around, clock = parts.clock
        self.queue = queue
        self.about = about
        service = PersonService(PersonService.Deps(
            store: PersonStore(files: parts.files, vault: parts.vault, clock: clock), notes: notes, clock: clock, timers: queue.later,
            card: { PersonNotes.Card(name: PersonNotes.plain(about.name) ?? "Phone", kind: .phone) },
            companies: { about.companies },
            road: PersonRelay.Road(url: parts.url, connector: sockets, beside: PersonQueue.beside, back: queue.go),
            near: { hear in
                guard let around = around else { return nil }
                return PersonNear(PersonNear.Deps(clock: clock, timers: queue.later, air: { PersonUdp(queue, heard: $0) }, targets: around,
                                                  opens: PersonNear.opener(sockets, beside: PersonQueue.beside, back: queue.go)), hear)
            },
            changed: {
                if about.telling { return }
                about.telling = true
                tells.async {
                    queue.go { about.telling = false } // before the page asks, so what changes after its answer is told again
                    changed()
                }
            }))
    }

    // MARK: what the app tells it

    /// The app is in front, or not any more.
    public func front(_ on: Bool) { queue.go { self.service.front(on) } }

    /// The network is another one.
    public func wake() { queue.go { self.service.wake() } }

    /// This phone's name, or how many companies are on it.
    public func about(name: String, companies: Int) {
        queue.go {
            let renamed = name != self.about.name
            self.about.name = name
            self.about.companies = companies
            if renamed { self.service.renamed() }
        }
    }

    public func stop() { queue.go { self.service.stop() } }

    // MARK: what the page asks (shared/model/my-id.ts)

    public typealias Answer = (Result<JSONObject, Error>) -> Void

    public func get(_ then: @escaping Answer) { queue.go { then(.success(self.service.get())) } }

    public func first(instead: Bool, _ then: @escaping Answer) { queue.go { self.service.first(instead: instead, then) } }

    public func falls(key: String, _ then: @escaping Answer) {
        queue.go { then(Result { ["falls": try self.service.falls(try PersonRuntime.key(key))] }) }
    }

    /// `asked`: the keys `falls` named, `mine`: those of them that stay. `agent`: who does it, when it is an agent of this phone.
    public func remove(key: String, asked: [String], mine: [String], agent: String? = nil, _ then: @escaping Answer) {
        queue.go {
            do {
                let key = try PersonRuntime.key(key), asked = try asked.map(PersonRuntime.key), mine = try mine.map(PersonRuntime.key)
                self.service.remove(key, mine: mine, asked: asked, agent: agent) { then($0.map { no in no.map { ["no": $0.rawValue] } ?? ["ok": true] }) }
            } catch { then(.failure(error)) }
        }
    }

    private static func key(_ text: String) throws -> PersonKey {
        guard let key = PersonKey(text) else { throw LinkRefusal("This device is not in your list any more.", code: "not_found") }
        return key
    }
}
