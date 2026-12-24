// This person's own connection to the meeting server (My ID), as the desktop's runtime/person/meeting.ts, without the socket: what is said on
// it and when. It carries the person's key alone, never a company's certificate, name or address: whoever knows the number would otherwise
// see which company belongs to it. After every hello it says `have` again (PersonNumbering); before that yes nobody finds this device.
// How it is used: hello() with the server's challenge, ready() when the server registered this device, ended() when the connection is over,
// refresh() when the list changed, stop() when this device speaks no more under this key. One connection at a time; a new hello ends the one
// before. Everything runs on the owner's one queue, and so do the timers.
// Owns: these rounds and why there is no number yet. Never: the socket and when it is dialled again, what the devices say to each other
// (PersonLine).
import Foundation

/// What the connection needs of the Speaker.
protocol PersonCaller: PersonNumbered {
    func sign(_ data: Bytes, as role: PersonRecord.Role) throws -> String
}
extension PersonSpeaker: PersonCaller {}

final class PersonMeeting {
    struct Deps {
        let look: () throws -> PersonLook
        let speaker: PersonCaller
        let notes: PersonNotes
        let clock: () -> Int64
        let timers: PersonTimers
        /// Whom this device wants to meet (PersonWhom).
        let pins: () -> [PersonWhom.Pin]
        /// The number belonged to somebody else: there is a new key, so this connection is over and a new one is needed.
        let other: () -> Void
        /// `waits` is another one.
        let changed: () -> Void
    }

    /// How long the server may take for an answer.
    private static let patience: Int64 = 20_000

    private let me: PersonKey
    private let deps: Deps
    private weak var server: PersonServer?
    private var hail: PersonHail?
    private var registered = false
    private var timer: (() -> Void)?
    /// Counts connections: an answer that belongs to an older one is dropped.
    private var round = 0
    private var asking = false
    private var question: (number: Int, stop: () -> Void, answer: (PersonAnswer?) -> Void)?
    private var questions = 0
    private var have = false
    private var stopped = false
    /// Why there is no number yet; nil once the server said yes twice.
    private(set) var waits: PersonNumbering.Why? = .offline

    /// `me`: the key this device is in with. With another key there is another connection.
    init(as me: PersonKey, _ deps: Deps) {
        self.me = me
        self.deps = deps
    }

    // MARK: the connection

    /// The answer to the server's challenge; `box`: what other devices seal to on this connection. nil: close it without a word.
    func hello(_ challenge: JSONObject, box: String, on server: PersonServer) -> JSONObject? {
        if stopped { return nil }
        if self.server != nil || hail != nil { over() }
        have = false // what the server was told before counts no more
        hail = PersonHail(challenge, key: me, box: box, pins: deps.pins()) { try deps.speaker.sign($0, as: .now) }
        if hail != nil { self.server = server }
        return hail?.hello
    }

    /// The server registered this device.
    func ready(on server: PersonServer) {
        guard !stopped, self.server === server, !registered else { return }
        registered = true
        round += 1
        if let update = hail?.ready() { server.tell(update) } // the list changed while the hello was on its way
        ask()
    }

    func ended(on server: PersonServer) {
        if !stopped, self.server === server { over() }
    }

    /// The list changed: the server hears whom this device wants to meet now.
    func refresh() {
        if stopped { return }
        let pins = deps.pins()
        if let update = hail?.set(pins, findable: have) { server?.tell(update) }
    }

    func stop() {
        stopped = true
        forget()
    }

    private func over() {
        forget()
        say(.offline)
    }

    private func forget() {
        server = nil
        hail = nil
        registered = false
        round += 1
        timer?()
        timer = nil
        if let open = question { answered(open.number, nil) }
    }

    private func say(_ why: PersonNumbering.Why?) {
        if why == waits { return }
        waits = why
        deps.changed()
    }

    // MARK: the number

    private func ask() {
        if asking { return } // its answer looks at `round` and asks again
        asking = true
        let round = self.round
        PersonNumbering(look: deps.look, speaker: deps.speaker, notes: deps.notes, clock: deps.clock) { [weak self] command, person, answer in
            self?.ask(command, person, answer)
        }.round { [weak self] took in self?.came(took, round) }
    }

    private func came(_ took: PersonNumbering.Took?, _ round: Int) {
        asking = false
        if stopped { return }
        if took == .other { deps.other(); return }
        if round != self.round {
            if registered { ask() }
            return
        }
        switch took {
        case nil, .other?: break
        case .have?:
            have = true
            refresh()
            say(nil)
        case .wait(let why, let milliseconds)?:
            say(why)
            timer = deps.timers(milliseconds) { [weak self] in
                self?.timer = nil
                self?.ask()
            }
        }
    }

    private func ask(_ command: PersonNumbering.Command, _ person: PersonProof, _ answer: @escaping (PersonAnswer?) -> Void) {
        guard registered, let server = server else { answer(nil); return }
        questions += 1
        let number = questions
        question = (number: number, stop: deps.timers(PersonMeeting.patience) { [weak self] in self?.answered(number, nil) }, answer: answer)
        server.ask(["t": command.rawValue, "person": person.json]) { [weak self] reply in
            if let said = PersonAnswer(reply) { self?.answered(number, said) }
        }
    }

    private func answered(_ number: Int, _ answer: PersonAnswer?) {
        guard let open = question, open.number == number else { return } // too late, or said twice
        question = nil
        open.stop()
        open.answer(answer)
    }
}
