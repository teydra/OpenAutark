// My ID while the app runs, as the desktop's runtime/person/service.ts: keeps the connection to the meeting server and the lines to the person's
// other devices, and does what the person presses, one change after the other.
// - No key: no connection. This phone never begins by itself (PersonActs.start).
// - `sealed`: its key or its record cannot be opened right now. Tried again after 5 and then every 30 seconds, and when the page asks. A new key
//   instead of a silent one is only the person's press, and even then the old one is tried once more first.
// - `copied`: its key is not here. Only a second look 5 seconds later says so (`missing`); until then it is `sealed`.
// - A phone that left comes to rest: it speaks only while somebody in that My ID does not know it yet, and for 30 days at most. Then nothing of
//   it stays open, and a later start opens nothing.
// - Only in front. iOS ends the sockets of an app that is not, so the lines are given up then and begin again when it is back. That is no error.
//   What was pressed shortly before is told when the lines stand again; only a leaving and a last word go on for the few seconds they need.
// Everything runs on the owner's one queue (PersonRuntime).
// Owns: when this phone speaks, and the order of leaving and beginning. Never: who may press (the page of this app alone), the words of the menu
// (PersonView), how a device joins, any connection of a company.
import Foundation

final class PersonService {
    struct Deps {
        let store: PersonStore
        let notes: PersonNotes
        let clock: () -> Int64
        let timers: PersonTimers
        /// This phone's own name.
        let card: () -> PersonNotes.Card
        /// Companies on this phone.
        let companies: () -> Int
        let road: PersonRelay.Road
        /// The own network.
        let near: (PersonNear.Hear) -> PersonNear?
        /// Something of `get` changed.
        let changed: () -> Void
    }

    static let sealedFirst: Int64 = 5_000
    static let sealedThen: Int64 = 30_000
    /// So long a phone that begins anew waits for the others to hear that it left: this many looks, this far apart.
    static let looks = 50
    static let between: Int64 = 100
    private static let unread: Int64 = 2_000
    private static let tellsEach: Int64 = 3_600_000

    private final class Speaking {
        let speaker: PersonSpeaker
        let links: PersonLinks
        let relay: PersonRelay
        var near: PersonNear?
        /// The phone is out, and its last word is on the way.
        var ends = false
        /// When a phone that left looks again whether it still has somebody to tell (`told`).
        var later: (() -> Void)?

        init(_ speaker: PersonSpeaker, _ links: PersonLinks, _ relay: PersonRelay) {
            self.speaker = speaker
            self.links = links
            self.relay = relay
        }
    }

    private let deps: Deps
    private var speaking: Speaking?
    private var front = false
    private var stopped = false
    private var leaving = false
    private var silent: PersonView.Silent?
    private var silentAt: Int64 = 0
    /// How often in a row the key stayed shut.
    private var shut = 0
    /// Whether the key opens was looked at once since the start.
    private var opened = false
    private var again: (() -> Void)?
    /// The keychain said that there is no such key (`missing`); `sure`: 5 seconds went by since then.
    private var missed = false
    private var sure = false
    private var second: (() -> Void)?
    /// What the person pressed waits for what they pressed before.
    private var turn: [(@escaping () -> Void) -> Void] = []
    private var busy = false

    init(_ deps: Deps) { self.deps = deps }

    // MARK: when it speaks

    /// The app came to the front, or went behind others.
    func front(_ on: Bool) {
        if stopped { return }
        if on == front { if on { wake() }; return }
        front = on
        if on { if speaking == nil { begins() } else { wake() }; return }
        again?()
        again = nil
        if !sure { found() } // looked at from the beginning when it is back
        if leaving || speaking?.ends == true { return }
        quiet()
    }

    /// The network is another one, or something else that may have opened a way.
    func wake() {
        guard front, !stopped else { return }
        guard let now = speaking else { begins(); return }
        if now.ends { return }
        now.relay.nudge()
        now.near?.refresh()
        now.links.wake()
    }

    /// This phone has another name now: its others hear it.
    func renamed() { speaking?.links.tell() }

    /// For good.
    func stop() {
        stopped = true
        again?()
        again = nil
        found()
        quiet()
    }

    private func begins() {
        again?()
        again = nil
        guard front, !stopped, speaking == nil else { return }
        do {
            let look = try deps.store.look()
            PersonActs.mend(look, deps.notes)
            guard let start = PersonActs.start(look, deps.notes.read(), now: deps.clock()) else { rests(); return }
            let joins = start == .joins // another device may list the key it waits with already, so that one is waited for just the same
            let spoken = try deps.store.speak(joins: joins)
            if case .copied = spoken {} else { found() }
            switch spoken {
            case .speaker(let speaker): if joins { rests() } else { speak(speaker) }
            case .sealed: stays(.sealed)
            case .copied:
                if !missing() { stays(.sealed) } else if joins { rests() } else { stays(.copied) } // trying again would change nothing: the person decides
            }
        } catch { // the record cannot be read at the moment, which never means that there is none
            found()
            stays(.sealed)
        }
    }

    /// It has nothing to tell anybody, or nothing to tell it with.
    private func rests() {
        let was = silent
        silent = nil
        shut = 0
        if was != nil { deps.changed() }
    }

    /// Whether it counts that the keychain has no such key. It can say so for a moment about a key that is there, so the first look that says it
    /// is taken for a shut key; what counts is a look at least 5 seconds later, with none between them that said anything else.
    private func missing() -> Bool {
        if missed { return sure }
        missed = true
        second = deps.timers(PersonService.sealedFirst) { [weak self] in
            self?.sure = true
            self?.begins()
        }
        return false
    }

    /// The key is there, or nobody can tell.
    private func found() {
        second?()
        second = nil
        missed = false
        sure = false
    }

    private func stays(_ why: PersonView.Silent) {
        let news = !opened || silent != why
        opened = true
        silent = why
        silentAt = deps.clock()
        if why == .sealed {
            again = deps.timers(shut == 0 ? PersonService.sealedFirst : PersonService.sealedThen) { [weak self] in self?.begins() }
            shut += 1
        }
        if news { deps.changed() }
    }

    private func speak(_ speaker: PersonSpeaker) {
        found()
        silent = nil
        shut = 0
        opened = true
        guard front, !stopped else { return } // it is told when the app is back
        let look: PersonLook
        do { look = try deps.store.look() } catch { stays(.sealed); return }
        guard PersonActs.start(look, deps.notes.read(), now: deps.clock()) == .speaks, let me = look.me, let root = look.root else { return }

        let store = deps.store, notes = deps.notes, changed = deps.changed
        let links = PersonLinks(PersonLinks.Deps(
            line: PersonLine.Deps(look: { try store.look() }, speaker: speaker, notes: notes, clock: deps.clock, card: deps.card,
                                  changed: { [weak self] in self?.listed() }, noted: { [weak self] in self?.noted() }),
            ways: [{ [weak self] fp in self?.speaking?.near?.way(fp) }, { [weak self] fp in self?.speaking?.relay.way(fp) }],
            timers: deps.timers,
            sign: { bytes in
                guard let signature = PersonSignature(try speaker.sign(bytes)) else { throw AutarkError("No signature") }
                return signature.bytes
            },
            others: { [weak self] in self?.speaking?.relay.refresh() },
            knows: { [weak self] in self?.speaking?.near?.others() }))
        let relay = PersonRelay(as: me, PersonRelay.Deps(
            look: { try store.look() }, speaker: speaker, notes: notes, clock: deps.clock, timers: deps.timers, road: deps.road,
            pins: { try links.pins() }, presence: { links.wake() }, incoming: { links.answer($0, from: .meeting) },
            other: { [weak self] in
                self?.quiet()
                self?.speak(speaker)
            },
            changed: changed))
        let now = Speaking(speaker, links, relay)
        speaking = now
        now.near = deps.near(PersonNear.Hear(long: PersonNumber.long(root), me: Crypto.fingerprint(me.bytes), known: { links.known() }, found: { links.found($0) }))
        relay.start()
        now.near?.start()
        links.reach()
        told()
        changed()
    }

    private func quiet() {
        guard let now = speaking else { return }
        speaking = nil
        now.later?()
        now.near?.stop()
        now.links.stop()
        now.relay.stop()
    }

    // MARK: what the others did

    /// The list is another one now.
    private func listed() {
        if let now = speaking, !gone(now) {
            now.links.tell()
            now.relay.refresh()
            told()
        }
        deps.changed()
    }

    /// Only names, times or who has heard what.
    private func noted() {
        told()
        deps.changed()
    }

    /// A phone that left comes to rest as soon as nobody is left who has to hear it. It also looks each hour, for its time may be over
    /// (PersonActs.tells) while nobody can be reached.
    private func told() {
        guard let now = speaking, !now.ends, let all = toldAll else { return }
        now.later?()
        now.later = deps.timers(all ? 0 : PersonService.tellsEach) { [weak self, weak now] in // whoever says so goes on first
            guard let self = self, let now = now, self.speaking === now, !now.ends else { return }
            if self.toldAll != true { self.told(); return }
            self.quiet()
            self.deps.changed()
        }
    }

    /// Whether this phone, which left, has nobody left to tell; nil: it did not leave. A record that cannot be read now says nothing yet.
    private var toldAll: Bool? {
        guard let look = try? deps.store.look() else { return false }
        guard look.is == .left else { return nil }
        return PersonActs.start(look, deps.notes.read(), now: deps.clock()) == nil
    }

    /// Another device removed this one: it has nothing left to tell. True: so it is. The connection goes as soon as its last word is with the
    /// other side (PersonLinks.end); whatever the person does here meanwhile ends that at once.
    private func gone(_ now: Speaking) -> Bool {
        guard let look = try? deps.store.look() else {
            soon(now, PersonService.unread) { [weak self] in self?.listed() }
            return false
        }
        guard look.is == .out || look.is == .finished else { return false }
        if now.ends { return true }
        now.ends = true
        now.links.end { [weak self] in self?.soon(now, 0) { self?.quiet() } } // whoever says so goes on first
        return true
    }

    private func soon(_ now: Speaking, _ milliseconds: Int64, _ work: @escaping () -> Void) {
        _ = deps.timers(milliseconds) { [weak self] in if self?.speaking === now { work() } }
    }

    // MARK: what the page asks

    /// The answer to myId.get.
    func get() -> JSONObject {
        if silent == .sealed, abs(deps.clock() - silentAt) > PersonService.sealedFirst { // the menu opened: try again, but not in the middle of an answer
            silentAt = deps.clock()
            _ = deps.timers(0) { [weak self] in self?.begins() }
        }
        guard let look = try? deps.store.look() else {
            return ["is": PersonView.Silent.sealed.rawValue, "companies": deps.companies(), "devices": [JSONObject](), "news": [JSONObject]()]
        }
        return view(look).myId
    }

    /// The rows of the answer to myId.falls.
    func falls(_ key: PersonKey) throws -> [JSONObject] { view(try look()).falls(key) }

    private func view(_ look: PersonLook) -> PersonView {
        let now = speaking
        return PersonView(look: look, kept: deps.notes.read(), card: deps.card(), companies: deps.companies(), silent: silent, opened: opened,
                          waits: now?.relay.waits, online: { now?.links.online($0) ?? false })
    }

    // MARK: what the person presses

    /// "Yes, this is my first device", or a new My ID in the place of the present one (`instead`).
    func first(instead: Bool = false, _ then: @escaping (Result<JSONObject, Error>) -> Void) {
        next { [weak self] done in
            let ends = { (result: Result<JSONObject, Error>) in
                then(result)
                done()
            }
            guard let self = self else { return }
            do {
                try self.running() // before it leaves anything
                if self.silent != nil { self.begins() } // a key that opens after all is not given up for a press made while it did not
                guard try PersonActs.leavesFirst(try self.look(), silent: self.silent, instead: instead, joining: false) else {
                    ends(Result { try self.anew() })
                    return
                }
                try self.leaves { ends(Result { try self.anew() }) }
            } catch { ends(.failure(error)) }
        }
    }

    private func anew() throws -> JSONObject {
        try running()
        quiet()
        do {
            let look = try self.look()
            guard case .speaker(let speaker) = try deps.store.speak(anew: true) else { throw PersonActs.shut }
            try PersonActs.begins(speaker, look)
            speak(speaker)
            return get()
        } catch {
            begins() // what this phone was before still holds, and its others may have to hear of it
            throw error
        }
    }

    /// Takes a device out, with those that only it let in. `mine`: the ones of them that stay; `asked`: the ones the page named (`falls`).
    /// nil: it is done.
    func remove(_ key: PersonKey, mine: [PersonKey] = [], asked: [PersonKey] = [], agent: String? = nil, _ then: @escaping (Result<PersonActs.NotRemoved?, Error>) -> Void) {
        next { [weak self] done in
            guard let self = self else { return }
            then(Result {
                try self.running()
                let speaker = try self.speaker()
                if let no = try PersonActs(speaker: speaker, notes: self.deps.notes).remove(key, mine: mine, asked: asked, agent: agent) { return no }
                self.speaking?.links.tell()
                self.speaking?.relay.refresh() // still whom it was: those that are out have to hear it
                self.deps.changed()
                return nil
            })
            done()
        }
    }

    /// It says so to every device it has a line with, because the old key is gone after the new beginning. What comes then does not wait for ever.
    private func leaves(_ then: @escaping () -> Void) throws {
        let speaker = try self.speaker(), acts = PersonActs(speaker: speaker, notes: deps.notes), now = speaking
        let there = try now?.links.pins().map(\.pub).filter { now?.links.online($0) == true } ?? []
        let entry = try acts.leave()
        now?.links.tell()
        leaving = true
        var left = PersonService.looks
        func waits() {
            if left == 0 || stopped || acts.known(entry, there: there, online: { now?.links.online($0) ?? false }) {
                leaving = false
                then()
                return
            }
            left -= 1
            _ = deps.timers(PersonService.between, waits)
        }
        waits()
    }

    /// Whoever speaks for this phone's key; its connections begin with that where they are missing.
    private func speaker() throws -> PersonSpeaker {
        if let now = speaking { return now.speaker }
        guard let spoken = try? deps.store.speak(), case .speaker(let speaker) = spoken else { throw PersonActs.shut }
        speak(speaker)
        return speaker
    }

    private func look() throws -> PersonLook {
        guard let look = try? deps.store.look() else { throw PersonActs.shut }
        return look
    }

    private func running() throws { if stopped { throw LinkRefusal("Autark is closing.", code: "unavailable") } }

    // MARK: one after the other

    private func next(_ work: @escaping (_ done: @escaping () -> Void) -> Void) {
        turn.append(work)
        goesOn()
    }

    private func goesOn() {
        if busy || turn.isEmpty { return }
        busy = true
        turn.removeFirst()({ [weak self] in
            self?.busy = false
            self?.goesOn()
        })
    }
}
