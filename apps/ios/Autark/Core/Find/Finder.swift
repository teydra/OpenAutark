// Owns: one device key of this iPhone on the public relays, as on Android (Finder): its inbox (every device it knows, its door, and for
// two minutes who asks at that door), which message belongs to whom, and waking a PC that rests. Whoever is in the list is knocked at.
// What the app calls here may come from any thread; FindApp is asked on Due's thread and must not wait there.
// Never: the lists themselves, a link, or a word's meaning: FindApp has them.
import Foundation

/// The app behind a finder. A wrong device can cause each of these but never get through the handshake that follows.
protocol FindApp: AnyObject {
    /// Makes an offer and gives its SDP to `exchange`, whose `answer` hears the other's once, or nil when none comes. `pass`: also through
    /// that company PC; nil: straight only.
    func offer(_ key: String, _ pass: Find.Pass?, _ exchange: @escaping (_ sdp: String, _ answer: @escaping (String?) -> Void) -> Void)
    /// Answers an offer; the SDP goes to `send`.
    func answer(_ key: String, _ offer: String, _ pass: Find.Pass?, _ send: @escaping (String) -> Void)
    /// Asks this phone's company for a PC that passes on; nil when there is none.
    func passage(_ then: @escaping (Find.Finder.Passage?) -> Void)
    /// Where the other device (a PC) can be reached from outside now: ip:port.
    func addresses(_ key: String, _ at: [String])
    /// The first word of it in this run.
    func heard(_ key: String)
    /// One of the two has an older app: this one, or the other.
    func old(_ key: String, thisOne: Bool)
    func word(_ key: String, _ word: Find.Fields, _ stored: @escaping () -> Void)
    /// A device taken out has heard it.
    func told(_ key: String)
    /// In a list, or known as removed.
    func knows(_ key: String) -> Bool
    /// Someone at the door shows its rows. If they hold, the app stores the device and then runs `stored`.
    func row(_ key: String, _ rows: [Find.Value], _ stored: @escaping () -> Void)
}

extension FindApp {
    func passage(_ then: @escaping (Find.Finder.Passage?) -> Void) { then(nil) }
    func told(_ key: String) {}
}

extension Find {
    final class Finder: FindInbox {
        /// Another device as the app's list has it.
        struct Other {
            /// Its Ed25519 device key, base64url.
            let key: String
            /// `unsure`: its kind is not known, so it is taken for a phone until one of its offers is missed (Pair).
            let phone: Bool, unsure: Bool, known: Bool, removed: Bool
            /// Never gets a link: it is a friend's, so only texts and their confirmations go between the two (Pair).
            let texts: Bool
            let row: [Fields]?
            let gone: Fields?

            /// `phone`: nil when nobody here knows it. `known`: heard over the relays in an earlier run. `row`: what shows it that this
            /// device belongs to it, or nil.
            static func listed(_ key: String, phone: Bool?, known: Bool, row: [Fields]?) -> Other {
                Other(key: key, phone: phone ?? true, unsure: phone == nil, known: known, removed: false, texts: false, row: row, gone: nil)
            }
            /// Taken out: it hears `gone` (a word) when it knocks, and nothing else.
            static func removed(_ key: String, gone: Fields?) -> Other {
                Other(key: key, phone: true, unsure: false, known: true, removed: true, texts: false, row: nil, gone: gone)
            }
            /// To write with, and nothing else.
            static func texts(_ key: String) -> Other {
                Other(key: key, phone: true, unsure: true, known: true, removed: false, texts: true, row: nil, gone: nil)
            }
        }

        /// A room at a company PC for this phone and one other, kept until `end` (which must not wait).
        struct Passage {
            /// This phone's login, and the one for the other.
            let mine: Pass, theirs: Pass
            let end: () -> Void
        }

        /// At the door: listened to for `row` only.
        private final class Stranger {
            let key: String
            let way: Lines.Way
            private(set) var words: Words!

            init(_ finder: Finder, _ key: String, _ bytes: Bytes, _ root: Bytes) {
                self.key = key
                let way = Lines.Way(root, open: false), place = Roots.place(bytes)
                self.way = way
                words = Words(finder.due, send: { [weak finder] body in
                    guard let finder = finder else { return }
                    let message = finder.message(body)
                    finder.lines.send(place, way, ttl: Finder.brief, { _ in message })
                }, reader: { [weak finder] word, stored in
                    if word["w"] == "row" { finder?.app?.row(key, word["rows"]?.list ?? [], stored) }
                })
            }
        }

        private final class Waking {
            private unowned let finder: Finder
            let way: Lines.Way
            private let place: Bytes
            let doc = Words.doc()
            private let body: (String) -> Fields
            private let answer: (String?) -> Void
            private(set) var words: Words!
            private var step = 0

            init(_ finder: Finder, _ key: Bytes, _ root: Bytes, _ body: @escaping (String) -> Fields, _ answer: @escaping (String?) -> Void) {
                self.finder = finder
                let way = Lines.Way(root, open: false), place = Roots.place(key)
                self.way = way
                self.place = place
                self.body = body
                self.answer = answer
                words = Words(finder.due, send: { [weak finder] got in
                    guard let finder = finder else { return }
                    let message = finder.message(got)
                    finder.lines.send(place, way, ttl: Finder.brief, { _ in message })
                }, reader: { [weak self] word, stored in
                    stored()
                    if word["w"] == "closed" { self?.over("closed") }
                })
            }

            func send() {
                guard finder.wakings.contains(where: { $0 === self }) else { return }
                let envelope = finder.message(Fields()), doc = self.doc, body = self.body
                finder.lines.send(place, way, ttl: Finder.brief, { topic in
                    // What cannot be written leaves the envelope alone, which goes nowhere.
                    let word = try? Messages.cut(Messages.writeWord(Fields(("w", "wake"), ("body", .object(body(topic))))), doc)
                    return envelope.with(word?.first ?? Fields())
                })
                if step < Words.again.count {
                    let wait = Words.again[step]
                    step += 1
                    finder.due.after(wait) { [weak self] in self?.send() }
                } else { finder.due.after(10_000) { [weak self] in self?.over(nil) } }
            }

            func over(_ said: String?) {
                guard let at = finder.wakings.firstIndex(where: { $0 === self }) else { return }
                finder.wakings.remove(at: at)
                finder.seen[way] = nil
                // Its `closed` may come again until our `got` reached it, but nobody here needs that: the way closes with the answer.
                finder.lines.stand(finder)
                answer(said)
            }
        }

        /// The messages of one way that came before, the oldest first.
        private struct Came {
            var at: [String: Int] = [:]
            var order: [String] = []
            var gone = 0
        }

        private static let mostStrangers = 8
        private static let strangerFor = 2 * 60_000, seenFor = 10 * 60_000, brief = 20_000
        /// Messages remembered for one way; a door can be fed by anyone.
        private static let mostSeen = 2_000

        let due: Due
        let lines: Lines
        private(set) weak var app: FindApp?
        /// This device's own public key, and the number of this run.
        let key: String, run: String
        private let clock: Clock
        let place: Bytes
        private let root: (Bytes) -> Bytes?
        private let door: Lines.Way?
        /// The numbers of this device's runs a moment ago: a relay may play their messages back, and they are nobody else's.
        private var before: Set<String> = []
        private var pairs: [Pair] = []
        private var strangers: [Stranger] = []
        private var wakings: [Waking] = []
        private var seen: [Lines.Way: Came] = [:]
        private(set) var looking = false
        private var closed = false
        private let lock = NSLock()
        private var isStanding = false

        /// `devicePub`: this device's Ed25519 key; `root`: the pair root with another's (Roots.pair), nil for a key that is none, so the
        /// seed stays where it is. `open`: it listens at its own door too, where a device it does not know may show its rows.
        init(_ due: Due, _ clock: Clock, _ lines: Lines, devicePub: Bytes, root: @escaping (Bytes) -> Bytes?, app: FindApp, open: Bool = true, run: String = Words.doc()) {
            self.due = due
            self.run = run
            self.clock = clock
            self.lines = lines
            self.app = app
            self.root = root
            key = Crypto.b64url(devicePub)
            place = Roots.place(devicePub)
            door = open ? Lines.Way(Roots.door(devicePub), open: true) : nil
            due.post {
                if self.closed { return }
                clock.check()
                lines.stand(self)
            }
        }

        // MARK: what the app says

        /// `memory` keeps this run's number and gives those of the last minutes. Before anything else is said here.
        func ran(_ memory: @escaping (String) -> [String]) { due.post { self.before.formUnion(memory(self.run)) } }

        /// The whole list as it is now; who is new in it is knocked at.
        func others(_ others: [Other]) {
            due.post {
                if self.closed { return }
                var now: [Other] = []
                for other in others where other.key != self.key {
                    if let at = now.firstIndex(where: { $0.key == other.key }) { now[at] = other } else { now.append(other) }
                }
                self.pairs = self.pairs.filter { pair in
                    if let other = now.first(where: { $0.key == pair.other.key }), other.removed == pair.other.removed, other.texts == pair.other.texts {
                        pair.other = other
                        return true
                    }
                    pair.close()
                    self.seen[pair.way] = nil
                    return false
                }
                for other in now where !self.pairs.contains(where: { $0.other.key == other.key }) {
                    guard let theirs = Strict.b64url(.text(other.key), 32, 32), let with = self.root(theirs) else { continue } // no key of a device: nobody can stand behind it
                    if let at = self.strangers.firstIndex(where: { $0.key == other.key }) { self.forget(self.strangers.remove(at: at)) }
                    let pair = Pair(self, other, with, key: theirs)
                    self.pairs.append(pair)
                    pair.knock()
                }
                self.lines.stand(self)
            }
        }

        /// A link to this device stands, or the last one ended.
        func linked(_ other: String, _ stands: Bool) { with(other) { $0.linked(stands) } }

        /// Someone opened something that needs this device.
        func need(_ other: String) { with(other) { if !$0.linked { $0.knock() } } }

        /// The app is in front of a person, or no longer.
        func looking(_ looks: Bool) {
            due.post {
                if self.looking == looks { return }
                self.looking = looks
                if looks { self.lines.check() }
                for pair in self.pairs { pair.looks(looks) }
            }
        }

        /// The network changed. The lines themselves are told once, by who owns them.
        func moved() { due.post { for pair in self.pairs { pair.knock() } } }

        /// Says a word to this device until it has it; nothing of it outlives the app. Throws for a word no device reads.
        func say(_ other: String, _ doc: String, _ word: Fields, got: (() -> Void)? = nil) throws {
            _ = try Messages.writeWord(word)
            with(other) { try? $0.words.say(doc, word, got: got) }
        }

        /// It is not said any more.
        func drop(_ other: String, _ doc: String) { with(other) { $0.words.drop(doc) } }

        /// Asks the small process of a PC that rests to start the app. `body` gets the topic to sign; `answer` hears "got", "closed" or nil.
        func wake(_ wakeKey: Bytes, _ body: @escaping (String) -> Fields, _ answer: @escaping (String?) -> Void) {
            due.post {
                guard !self.closed, let with = self.root(wakeKey) else { answer(nil); return }
                let waking = Waking(self, wakeKey, with, body, answer)
                self.wakings.append(waking)
                self.lines.stand(self)
                waking.send()
            }
        }

        func close() {
            due.post {
                self.closed = true
                for pair in self.pairs { pair.close() }
                for stranger in self.strangers { stranger.words.close() }
                for waking in self.wakings { waking.words.close() }
                self.pairs = []
                self.strangers = []
                self.wakings = []
                self.lines.leave(self)
            }
        }

        private func with(_ other: String, _ work: @escaping (Pair) -> Void) {
            due.post { if let pair = self.pairs.first(where: { $0.other.key == other }) { work(pair) } }
        }

        // MARK: for the pairs

        /// It listens at a relay now; may be asked from any thread.
        var standing: Bool {
            lock.lock()
            defer { lock.unlock() }
            return isStanding
        }

        func stands() -> Bool { lines.stands(self) }

        /// A body with its envelope; `ts` comes when it leaves.
        func message(_ body: Fields) -> Fields { Fields(("v", .whole(Messages.version)), ("m", .text(Words.doc())), ("f", .text(run))).with(body) }

        // MARK: what comes in

        var ways: [Lines.Way] { pairs.map { $0.way } + strangers.map { $0.way } + wakings.map { $0.way } + (door.map { [$0] } ?? []) }

        func stands(_ stands: Bool) {
            lock.lock()
            isStanding = stands
            lock.unlock()
            if stands { for pair in pairs { pair.stands() } }
        }

        func renewed(_ sure: Int) { for pair in pairs { pair.renewed(sure) } }
        func timed() { for pair in pairs { pair.timed() } }

        func heard(_ way: Lines.Way, _ json: Bytes) {
            if closed { return }
            let read = Messages.read(json, now: clock.seconds()), pair = pairs.first { $0.way == way }
            guard let message = read.message, let f = message["f"]?.text, let m = message["m"]?.text else {
                if read.refused == "time" && !way.open { clock.check() }
                if read.refused == "version" { pair?.otherVersion() }
                return
            }
            if f == run || before.contains(f) || again(way, m) { return }
            if let pair = pair { pair.message(message); return }
            let t = message["t"]?.text
            if way == door {
                if t == "meet", let theirs = message["key"]?.text { meet(theirs) }
            } else if let stranger = strangers.first(where: { $0.way == way }) {
                if t == "say" { stranger.words.piece(message) }
            } else if let waking = wakings.first(where: { $0.way == way }) {
                if t == "say" { waking.words.piece(message) } else if t == "got", message["doc"]?.text == waking.doc { waking.over("got") }
            }
        }

        private func again(_ way: Lines.Way, _ m: String) -> Bool {
            let now = due.time.elapsed()
            var came = seen.removeValue(forKey: way) ?? Came() // taken out, so that it is not copied
            defer { seen[way] = came }
            while came.gone < came.order.count, now - (came.at[came.order[came.gone]] ?? now) > Finder.seenFor {
                came.at[came.order[came.gone]] = nil
                came.gone += 1
            }
            if came.gone > Finder.mostSeen { came.order.removeFirst(came.gone); came.gone = 0 }
            if came.at[m] != nil { return true }
            if came.at.count >= Finder.mostSeen { return way.open } // full within ten minutes: a door is closed for now, a pair goes on
            came.at[m] = now
            came.order.append(m)
            return false
        }

        private func meet(_ theirs: String) {
            guard theirs != key, !pairs.contains(where: { $0.other.key == theirs }), !strangers.contains(where: { $0.key == theirs }),
                  strangers.count < Finder.mostStrangers, let app = app, !app.knows(theirs),
                  let bytes = Strict.b64url(.text(theirs), 32, 32), let with = root(bytes) else { return }
            let stranger = Stranger(self, theirs, bytes, with)
            strangers.append(stranger)
            due.after(Finder.strangerFor) { [weak self, weak stranger] in
                guard let self = self, let stranger = stranger, let at = self.strangers.firstIndex(where: { $0 === stranger }) else { return }
                self.forget(self.strangers.remove(at: at))
                self.lines.stand(self)
            }
            lines.stand(self)
        }

        private func forget(_ stranger: Stranger) {
            stranger.words.close()
            seen[stranger.way] = nil
        }
    }
}
